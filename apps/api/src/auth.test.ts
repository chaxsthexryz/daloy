import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { eq } from "drizzle-orm";
import { providerUrls, users, type Db } from "@daloy/db";
import type { INestApplication } from "@nestjs/common";
import type { Pool } from "pg";
import { PgBoss } from "pg-boss";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "../../../test/db";
import { createApp } from "./app";

async function startFakeGoogle() {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (req.method === "POST" && url.pathname === "/token") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ access_token: "fake-access-token" }));
      return;
    }
    if (req.method === "GET" && url.pathname === "/userinfo") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ sub: "google-sub-1", email: "maria.google@test.local", email_verified: true, name: "Maria Santos" }));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
  return { base, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

describe("Google login endpoints", () => {
  let appUnconfigured: INestApplication;
  let appGoogle: INestApplication;
  let boss: PgBoss;
  let db: Db;
  let pool: Pool;
  let fakeGoogle: Awaited<ReturnType<typeof startFakeGoogle>>;

  beforeAll(async () => {
    let url: string;
    ({ url, db, pool } = await freshDatabase());
    boss = new PgBoss(url);
    await boss.start();
    fakeGoogle = await startFakeGoogle();
    appUnconfigured = await createApp({
      db,
      boss,
      secretsKey: randomBytes(32),
      secureCookies: false,
      publicUrl: "https://daloy.example.com",
      providers: providerUrls({ ...process.env, GOOGLE_OAUTH_CLIENT_ID: "", GOOGLE_OAUTH_CLIENT_SECRET: "" }),
    });
    await appUnconfigured.init();

    appGoogle = await createApp({
      db,
      boss,
      secretsKey: randomBytes(32),
      secureCookies: false,
      publicUrl: "http://localhost:3000",
      providers: {
        ...providerUrls(process.env),
        googleOAuth: {
          clientId: "test-client",
          clientSecret: "test-secret",
          authorize: `${fakeGoogle.base}/auth`,
          token: `${fakeGoogle.base}/token`,
          revoke: `${fakeGoogle.base}/revoke`,
          userinfo: `${fakeGoogle.base}/userinfo`,
        },
      },
    });
    await appGoogle.init();
  }, 120_000);

  afterAll(async () => {
    await appUnconfigured?.close();
    await appGoogle?.close();
    await fakeGoogle?.close();
    await boss?.stop({ graceful: false });
    await pool?.end();
  });

  it("reports google: false and redirects cleanly when unconfigured", async () => {
    const srv = appUnconfigured.getHttpServer();
    await request(srv).get("/auth/providers").expect(200).expect({ google: false });
    const start = await request(srv).get("/auth/google/start").expect(302);
    expect(start.headers.location).toBe("/#/signin?auth_error=google_not_configured");
    const cb = await request(srv).get("/auth/google/callback").expect(302);
    expect(cb.headers.location).toBe("/#/signin?auth_error=google_not_configured");
  });

  it("rejects callback without a matching state cookie", async () => {
    const srv = appGoogle.getHttpServer();
    await request(srv).get("/auth/providers").expect(200).expect({ google: true });
    const res = await request(srv).get("/auth/google/callback?code=abc&state=bad").expect(302);
    expect(res.headers.location).toBe("/#/signin?auth_error=google_expired");
  });

  it("registers a new Google user into onboarding and signs an existing one into home", async () => {
    const srv = appGoogle.getHttpServer();
    const agent = request.agent(srv);
    const start = await agent.get("/auth/google/start").expect(302);
    const loc = new URL(start.headers.location as string);
    expect(loc.origin).toBe(fakeGoogle.base);
    expect(loc.searchParams.get("scope")).toBe("openid email profile");
    const state = loc.searchParams.get("state")!;

    const firstCb = await agent.get(`/auth/google/callback?code=ok-code&state=${encodeURIComponent(state)}`).expect(302);
    expect(firstCb.headers.location).toBe("/#/onboarding");
    const me = await agent.get("/auth/me").expect(200);
    expect(me.body.email).toBe("maria.google@test.local");
    expect(me.body.displayName).toBe("Maria Santos");
    const [row] = await db.select().from(users).where(eq(users.email, "maria.google@test.local"));
    expect(row?.email).toBe("maria.google@test.local");

    // Existing account redirects to #/ on subsequent Google sign-in
    const agent2 = request.agent(srv);
    const start2 = await agent2.get("/auth/google/start").expect(302);
    const state2 = new URL(start2.headers.location as string).searchParams.get("state")!;
    const secondCb = await agent2.get(`/auth/google/callback?code=ok-code&state=${encodeURIComponent(state2)}`).expect(302);
    expect(secondCb.headers.location).toBe("/#/");
  });
});
