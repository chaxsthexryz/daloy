import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { approvals, bookings, conversations, knowledgeVersions, deliveries, encryptSecret, hashToken, joinWorkspace, payments, recordDecision, resources, runs, saveAiSettings, saveConnection, secrets, stepRuns, triggers, usageClaims, usageCounts, manilaDay, users, workflows, workflowVersions, type Db } from "@daloy/db";
import type { Step } from "@daloy/engine";
import { eq } from "drizzle-orm";
import nodemailer, { type SendMailOptions, type Transporter } from "nodemailer";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../../test/db";
import { createExecutor } from "./index";
import { BLOCKED_RANGES, blockListOf } from "./ssrf";

const SECRET = "tok_live_9f8e7d6c5b4a";
// A secret with a quote, backslash, newline and percent sign: it is escaped differently in JSON, URLs and form bodies.
const TRICKY = 'sk"q\\b\nn%25 x';
const TRICKY_FORMS = [TRICKY, JSON.stringify(TRICKY).slice(1, -1), encodeURIComponent(TRICKY), new URLSearchParams({ v: TRICKY }).toString().slice(2)];
const key = randomBytes(32);
let db: Db;
let pool: Pool;
let server: Server;
let port: number;
let userId: string;
const received: string[] = [];
const bodies: string[] = [];
const sent: string[] = [];
const NO_STEP_RUN = "00000000-0000-0000-0000-000000000000";

beforeAll(async () => {
  ({ db, pool } = await freshDatabase());
  const [user] = await db.insert(users).values({ email: "owner@test.local", passwordHash: "x" }).returning();
  userId = user!.id;
  await db.insert(secrets).values({ userId, name: "api_token", ...encryptSecret(key, userId, "api_token", SECRET) });
  await db.insert(secrets).values({ userId, name: "tricky", ...encryptSecret(key, userId, "tricky", TRICKY) });
  await db.insert(secrets).values({ userId, name: "host_part", ...encryptSecret(key, userId, "host_part", "acme-internal") });

  // Echoes the Authorization header back in the body and in a response header, as a careless API might.
  server = createServer((req, res) => {
    received.push(req.headers.authorization ?? "");
    let body = "";
    req.on("data", (c: Buffer) => (body += c.toString()));
    req.on("end", () => {
      bodies.push(body);
      // A careless API that echoes the raw request back as text.
      if (req.url!.startsWith("/echo-raw")) return res.writeHead(200, { "content-type": "text/plain" }).end(`${req.url}\n${req.headers.authorization}\n${body}`);
      res.writeHead(200, { "content-type": "application/json", "x-echo": req.headers.authorization ?? "" });
      res.end(JSON.stringify({ youSent: req.headers.authorization, [SECRET]: "as a key too" }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
}, 120_000);

afterAll(async () => {
  server?.closeAllConnections();
  server?.close();
  await pool?.end();
});

const executor = () =>
  createExecutor({
    db,
    secretsKey: key,
    mail: {
      installation: {
        // jsonTransport builds the message without sending it; keep it so tests can read the approval link.
        transport: {
          sendMail: async (msg: SendMailOptions) => {
            const info = await nodemailer.createTransport({ jsonTransport: true }).sendMail(msg);
            sent.push(String(info.message));
            return info;
          },
        } as unknown as Transporter,
        from: "d@example.com",
      },
      // This owner connected no Gmail account (senders.test.ts covers that path).
      gmail: () => {
        throw new Error("no Gmail in this test");
      },
      sharedMail: "open",
    },
    publicUrl: "https://daloy.example.com/",
    guard: {
      blockList: blockListOf(BLOCKED_RANGES.filter(([net]) => net !== "127.0.0.0")),
      ports: ["", String(port)],
      // Hosts under .nowhere do not resolve, so a lookup error carries the host name.
      resolve: async (host: string) => (host.endsWith(".nowhere") ? [] : [{ address: "127.0.0.1", family: 4 }]),
    },
  });
const run = (step: Step, trigger: unknown = {}) =>
  executor().execute({ runId: "r", stepRunId: NO_STEP_RUN, userId, step, attempt: 1, idempotencyKey: "r:s", ctx: { trigger, steps: {} } });

describe("step executor", () => {
  it("fills secrets into the request but never into the stored output", async () => {
    const out = await run({
      id: "call",
      type: "http",
      config: { method: "GET", url: `http://api.test:${port}/x?q={{trigger.q}}`, headers: { Authorization: "Bearer {{secrets.api_token}}" } },
    }, { q: "hi" });
    expect(received.at(-1)).toBe(`Bearer ${SECRET}`);
    const stored = JSON.stringify(out.output);
    expect(stored).not.toContain(SECRET);
    expect(stored).toContain("Bearer [secret]");
    expect(out.input).toEqual({ method: "GET", url: `http://api.test:${port}/x?q=hi`, headers: { Authorization: "Bearer [secret]" } });
  });

  it("builds a JSON body value by value, so quotes, newlines and injected keys stay inside one string", async () => {
    const message = 'He said "hi"\nC:\\files", "username": "admin';
    const body = '{"content": "Lead: {{trigger.message}}", "amount": "{{trigger.amount}}", "tags": ["{{trigger.missing}}"]}';
    await run({ id: "call", type: "http", config: { method: "POST", url: `http://api.test:${port}/hook`, headers: { "content-type": "application/json" }, body } }, { message, amount: 40 });
    expect(JSON.parse(bodies.at(-1)!)).toEqual({ content: `Lead: ${message}`, amount: 40, tags: [""] });
    // Not JSON as written (an unquoted placeholder): plain text, as before.
    await run({ id: "call", type: "http", config: { method: "POST", url: `http://api.test:${port}/hook`, headers: {}, body: "n={{trigger.amount}}" } }, { amount: 40 });
    expect(bodies.at(-1)).toBe("n=40");
  });

  it("redacts secrets from error messages", async () => {
    const step: Step = { id: "call", type: "http", config: { method: "GET", url: "http://{{secrets.host_part}}.nowhere/x", headers: {} } };
    const err = (await run(step).then(() => undefined, (e: unknown) => e)) as Error & { input: unknown };
    expect(err.message).toBe("[secret].nowhere did not resolve");
    expect(err.input).toMatchObject({ url: "http://[secret].nowhere/x" });
  });

  it("gives secrets to HTTP steps only: an email, AI prompt or condition resolves them to nothing", async () => {
    const step: Step = { id: "mail", type: "email", config: { to: "{{secrets.api_token}}", subject: "s", text: "t" } };
    const err = (await run(step).then(() => undefined, (e: unknown) => e)) as Error & { retryable: boolean; input: unknown };
    expect(err.message).toBe("email has no recipients");
    expect(err.input).toEqual({ to: "", subject: "s", text: "t" });
    const cond = await run({ id: "c", type: "condition", config: { condition: { left: "{{secrets.api_token}}", op: "eq", right: SECRET } } });
    expect(cond.branch).toBe("false");
  });

  describe("stored previews (QA regression, fec03cc)", () => {
    // A function: port is only known once beforeAll has run. Headers cannot hold a newline, so TRICKY goes in the body.
    const tricky = (): Step => ({
      id: "call",
      type: "http",
      config: {
        method: "POST",
        url: `http://api.test:${port}/echo-raw?k={{secrets.api_token}}`,
        headers: { Authorization: "Bearer {{secrets.api_token}}", "Content-Type": "application/json" },
        body: '{"a": "{{secrets.tricky}}", "nested": {"b": "x {{secrets.tricky}} y"}, "typed": {{secrets.tricky}}}',
      },
    });
    const leaks = (v: unknown) => TRICKY_FORMS.filter((f) => JSON.stringify(v).includes(f) || JSON.stringify(v).includes(JSON.stringify(f).slice(1, -1)));

    it("sends the real secret but stores only [secret], in every encoding, for live and mocked runs", async () => {
      const live = await run(tricky());
      const sent = JSON.parse(bodies.at(-1)!) as { a: string; nested: { b: string }; typed: string };
      expect(sent).toEqual({ a: TRICKY, nested: { b: `x ${TRICKY} y` }, typed: TRICKY });
      expect(received.at(-1)).toBe(`Bearer ${SECRET}`);
      expect(leaks(live.input)).toEqual([]);
      expect(JSON.stringify(live)).not.toContain(SECRET);
      expect(leaks(live.output)).toEqual([]);
      expect(live.input).toMatchObject({ headers: { Authorization: "Bearer [secret]" }, body: '{"a":"[secret]","nested":{"b":"x [secret] y"},"typed":"[secret]"}' });

      const mocked = await executor().execute({ runId: "r", stepRunId: NO_STEP_RUN, userId, step: tricky(), attempt: 1, idempotencyKey: "r:s", ctx: { trigger: {}, steps: {} }, mock: true });
      expect(leaks(mocked.input)).toEqual([]);
      expect(leaks(mocked.output)).toEqual([]);
    });

    it("refuses a request that sends a secret to a host chosen by trigger data", async () => {
      const calls = received.length;
      const step: Step = { id: "call", type: "http", config: { method: "GET", url: `http://api.test:${port}{{trigger.path}}`, headers: { Authorization: "Bearer {{secrets.api_token}}" } } };
      const err = (await run(step, { path: "@evil.test/x" }).then(() => undefined, (e: unknown) => e)) as Error & { retryable: boolean };
      expect(err.message).toMatch(/fixed address/);
      expect(err.retryable).toBe(false);
      expect(received.length).toBe(calls);
      // The same step with data only in the path is fine.
      await run(step, { path: "/ok" });
      expect(received.at(-1)).toBe(`Bearer ${SECRET}`);
    });

    it("refuses a body that says it is JSON but is not, before sending anything", async () => {
      const calls = received.length;
      const step: Step = { id: "call", type: "http", config: { method: "POST", url: `http://api.test:${port}/x`, headers: { "content-type": "application/json" }, body: '{"a": 1' } };
      const err = (await run(step).then(() => undefined, (e: unknown) => e)) as Error & { retryable: boolean };
      expect(err.message).toMatch(/not valid JSON/);
      expect(err.retryable).toBe(false);
      expect(received.length).toBe(calls);
    });
  });

  it("does not resolve a secret reference that arrives in trigger data", async () => {
    const out = await run({ id: "mail", type: "email", config: { to: "a@example.com", subject: "s", text: "{{trigger.note}}" } }, { note: "{{secrets.api_token}}" });
    expect(JSON.stringify(out)).not.toContain(SECRET);
  });

  it("sends email with resolved templates", async () => {
    const out = await run({ id: "mail", type: "email", config: { to: "{{trigger.email}}", subject: "Hi {{trigger.name}}", text: "t" } }, { email: "ana@example.com", name: "Ana" });
    expect(out.output).toEqual({ messageId: "<r.s.1@daloy>", to: ["ana@example.com"], from: "d@example.com" });
  });

  it("takes a condition branch and schedules a delay", async () => {
    const cond = await run({ id: "c", type: "condition", config: { condition: { left: "{{trigger.n}}", op: "gt", right: 3 } } }, { n: "5" });
    expect(cond.branch).toBe("true");
    expect(cond.input).toEqual({ left: "5", op: "gt", right: 3 });
    const before = Date.now();
    const delay = await run({ id: "d", type: "delay", config: { seconds: 60 } });
    expect(delay.waitUntil!.getTime() - before).toBeGreaterThanOrEqual(60_000);
    expect(delay.waitUntil!.getTime() - before).toBeLessThan(61_000);
  });

  describe("delay until a time", () => {
    const until = (offsetSeconds?: number) => ({ id: "d", type: "delay", config: { until: "{{trigger.at}}", ...(offsetSeconds === undefined ? {} : { offsetSeconds }) } }) as Step;
    const inAWeek = () => new Date(Date.now() + 7 * 86_400_000);
    const zoned = (d: Date) => d.toISOString().replace("Z", "+00:00");

    it("waits until the time from the run, moved by the offset", async () => {
      const at = inAWeek();
      const out = await run(until(-3600), { at: zoned(at) });
      expect(out.waitUntil!.getTime()).toBe(at.getTime() - 3_600_000);
      expect(out.output).toEqual({ resumeAt: new Date(at.getTime() - 3_600_000).toISOString() });
      expect(out.input).toEqual({ until: zoned(at), offsetSeconds: -3600 });
      expect(out.branch).toBeUndefined();
    });

    it("takes the late branch at once when that time has passed", async () => {
      const at = new Date(Date.now() + 1_800_000);
      const out = await run(until(-3600), { at: zoned(at) });
      expect(out).toMatchObject({ branch: "late", output: { resumeAt: new Date(at.getTime() - 3_600_000).toISOString(), late: true } });
      expect(out.waitUntil).toBeUndefined();
    });

    it("fails for good when the time has no offset or is not a time", async () => {
      for (const at of ["2030-01-20T14:00", "next week", ""]) {
        const err = (await run(until(), { at }).then(() => undefined, (e: unknown) => e)) as Error & { retryable: boolean };
        expect(err.message, at).toBe(`"until" needs a date and time with an offset, like 2030-01-20T14:00:00+08:00, but got ${JSON.stringify(at)}`);
        expect(err.retryable).toBe(false);
      }
    });
  });

  describe("booking step", () => {
    const at = { name: "at", label: "At", type: "datetime" as const, required: true, timezone: "Asia/Manila", slotMinutes: 60 };
    const trigger = { type: "form" as const, config: { fields: [at, { name: "who", label: "Who", type: "resource" as const, required: true }] } };
    const book: Step = { id: "book", type: "booking", config: { action: "create", resource: "{{trigger.who}}", start: "{{trigger.at}}", minutes: 60 } };
    const year = new Date().getUTCFullYear() + 2;
    async function setup(test = false) {
      const [wf] = await db.insert(workflows).values({ userId, name: "Spa", slug: `spa-${randomUUID().slice(0, 8)}` }).returning();
      const [v] = await db.insert(workflowVersions).values({ workflowId: wf!.id, version: 1, definition: {} }).returning();
      const [r] = await db.insert(runs).values({ workflowVersionId: v!.id, test }).returning();
      const [res] = await db.insert(resources).values({ userId, name: `Ana ${randomUUID().slice(0, 4)}` }).returning();
      const exec = (payload: object, extra: { choice?: { booking: "taken" | "not_found" }; mock?: boolean } = {}) =>
        executor().execute({ runId: r!.id, stepRunId: NO_STEP_RUN, userId, step: book, attempt: 1, idempotencyKey: `${r!.id}:book`, ctx: { trigger: payload, steps: {} }, booking: { test, workflowId: wf!.id, trigger }, ...extra });
      return { runId: r!.id, resource: { id: res!.id, name: res!.name }, exec };
    }

    it("books the resource from a resource field and shows its id in the input", async () => {
      const s = await setup();
      const out = await s.exec({ who: s.resource, at: `${year}-01-20T14:00:00+08:00` });
      expect(out).toMatchObject({ branch: "done", output: { resource: s.resource, start: `${year}-01-20T14:00:00+08:00`, version: 1 } });
      expect(out.input).toEqual({ action: "create", resource: s.resource.id, start: `${year}-01-20T14:00:00+08:00`, minutes: 60 });
    });

    it("checks the start against the field's slot and future rules again when booking", async () => {
      const s = await setup();
      for (const [value, problem] of [
        [`${year}-01-20T14:30:00+08:00`, "must start on a 60-minute slot, counted from midnight in Asia/Manila"],
        ["2020-01-20T14:00:00+08:00", "must be in the future"],
        ["soon", "must be a date and time like 2027-01-20T14:00"],
      ]) {
        const err = (await s.exec({ who: s.resource, at: value }).then(() => undefined, (e: unknown) => e)) as Error & { retryable: boolean };
        expect(err.message, value).toBe(`"start" ${problem}, but got ${JSON.stringify(value)}`);
        expect(err.retryable).toBe(false);
      }
      expect(await db.select().from(bookings).where(eq(bookings.resourceId, s.resource.id))).toEqual([]);
    });

    it("answers not_found for a resource that is not an id of this workspace", async () => {
      const s = await setup();
      expect((await s.exec({ who: "Ana", at: `${year}-01-20T14:00` })).branch).toBe("not_found");
      expect((await s.exec({ who: { id: randomUUID(), name: "Ana" }, at: `${year}-01-20T15:00` }, {})).branch).toBe("not_found");
    });

    it("makes a test booking in a mocked run, and a chosen outcome books nothing", async () => {
      const s = await setup(true);
      const chosen = await s.exec({ who: s.resource, at: `${year}-01-20T14:00` }, { choice: { booking: "taken" }, mock: true });
      expect(chosen).toMatchObject({ branch: "taken", output: { mocked: true } });
      expect(await db.select().from(bookings).where(eq(bookings.resourceId, s.resource.id))).toEqual([]);
      const made = await s.exec({ who: s.resource, at: `${year}-01-20T14:00` }, { mock: true });
      expect(String((made.output as { reference: string }).reference)).toMatch(/^TEST-/);
      expect((await db.select().from(bookings).where(eq(bookings.resourceId, s.resource.id)))[0]).toMatchObject({ test: true });
    });

    it("books a multi-night stay using published knowledge check-in/out times, links conversation, and schedules pre-arrival delay at check-in minus 2 days in Asia/Manila", async () => {
      // Create a fresh workspace so published knowledge versions are isolated from other tests.
      const [ws] = await db.insert(users).values({ email: `stay-${randomUUID().slice(0, 8)}@test.local`, passwordHash: "x" }).returning();
      const [wf] = await db.insert(workflows).values({ userId: ws!.id, name: "Resort", slug: `resort-${randomUUID().slice(0, 8)}` }).returning();
      const [v] = await db.insert(workflowVersions).values({ workflowId: wf!.id, version: 1, definition: {} }).returning();
      const [room] = await db.insert(resources).values({ userId: ws!.id, name: "Beach Villa 1", label: "Beach Villa" }).returning();
      const [convo] = await db
        .insert(conversations)
        .values({ userId: ws!.id, channel: "messenger", externalId: "psid-stay-1", fields: { name: "Mina", phone: "+639171234567" } })
        .returning();
      await db.insert(knowledgeVersions).values({
        userId: ws!.id,
        version: 1,
        entries: [{ id: randomUUID(), kind: "arrival", title: "Hours", body: "Check-in 3pm, check-out 11am", fields: { checkInTime: "15:00", checkOutTime: "11:00" } }],
      });

      const stayStep: Step = {
        id: "book",
        type: "booking",
        config: { action: "create", mode: "stay", resource: "{{trigger.room_id}}", checkIn: "{{trigger.check_in}}", nights: "{{trigger.nights}}", timezone: "Asia/Manila", conversation: "{{trigger.conversation_id}}" },
      };
      const makeRun = async () => (await db.insert(runs).values({ workflowVersionId: v!.id, test: false }).returning())[0]!.id;
      const run1 = await makeRun();
      const booked = await executor().execute({
        runId: run1,
        stepRunId: NO_STEP_RUN,
        userId: ws!.id,
        step: stayStep,
        attempt: 1,
        idempotencyKey: `${run1}:book`,
        ctx: { trigger: { room_id: room!.id, check_in: `${year}-05-10`, nights: 3, conversation_id: convo!.id }, steps: {} },
        booking: { test: false, workflowId: wf!.id, trigger: { type: "manual", config: {} } },
      });

      expect(booked).toMatchObject({
        branch: "done",
        output: {
          start: `${year}-05-10T15:00:00+08:00`,
          end: `${year}-05-13T11:00:00+08:00`,
          nights: 3,
          checkIn: `${year}-05-10`,
          checkOut: `${year}-05-13`,
          timezone: "Asia/Manila",
          conversationId: convo!.id,
          guest: { channel: "messenger", externalId: "psid-stay-1", name: "Mina", phone: "+639171234567" },
          resource: { id: room!.id, name: "Beach Villa 1", label: "Beach Villa" },
        },
      });

      // Downstream pre-arrival delay: check-in minus 2 days (-172800s) in Asia/Manila -> May 8 15:00+08:00 (May 8 07:00Z).
      const delayStep: Step = { id: "pre_arrival", type: "delay", config: { until: "{{steps.book.output.start}}", offsetSeconds: -172_800 } };
      const pre = await executor().execute({
        runId: run1,
        stepRunId: NO_STEP_RUN,
        userId: ws!.id,
        step: delayStep,
        attempt: 1,
        idempotencyKey: `${run1}:pre_arrival`,
        ctx: { trigger: {}, steps: { book: { output: booked.output } } },
      });
      expect(pre.waitUntil!.toISOString()).toBe(`${year}-05-08T07:00:00.000Z`);
      expect(pre.output).toEqual({ resumeAt: `${year}-05-08T07:00:00.000Z` });

      // Overlapping stay on May 12-14 is refused as taken.
      const run2 = await makeRun();
      const clash = await executor().execute({
        runId: run2,
        stepRunId: NO_STEP_RUN,
        userId: ws!.id,
        step: stayStep,
        attempt: 1,
        idempotencyKey: `${run2}:book`,
        ctx: { trigger: { room_id: room!.id, check_in: `${year}-05-12`, nights: 2 }, steps: {} },
        booking: { test: false, workflowId: wf!.id, trigger: { type: "manual", config: {} } },
      });
      expect(clash.branch).toBe("taken");

      // Stay reschedule keeps 3 nights and 15:00 / 11:00 wall times.
      const moveStep: Step = { id: "move", type: "booking", config: { action: "reschedule", mode: "stay", booking: "{{trigger.ref}}", checkIn: "{{trigger.check_in}}" } };
      const run3 = await makeRun();
      const moved = await executor().execute({
        runId: run3,
        stepRunId: NO_STEP_RUN,
        userId: ws!.id,
        step: moveStep,
        attempt: 1,
        idempotencyKey: `${run3}:move`,
        ctx: { trigger: { ref: (booked.output as { reference: string }).reference, check_in: `${year}-05-20` }, steps: {} },
        booking: { test: false, workflowId: wf!.id, trigger: { type: "manual", config: {} } },
      });
      expect(moved).toMatchObject({
        branch: "done",
        output: {
          start: `${year}-05-20T15:00:00+08:00`,
          end: `${year}-05-23T11:00:00+08:00`,
          nights: 3,
          checkIn: `${year}-05-20`,
          checkOut: `${year}-05-23`,
          version: 2,
        },
      });
    });
  });

  describe("mock mode (builder test runs)", () => {
    const mocked = (step: Step, trigger: unknown = {}) =>
      executor().execute({ runId: "r", stepRunId: NO_STEP_RUN, userId, step, attempt: 1, idempotencyKey: "r:s", ctx: { trigger, steps: {} }, mock: true });

    it("answers http without a request and still redacts secrets", async () => {
      const calls = received.length;
      const out = await mocked({ id: "call", type: "http", config: { method: "POST", url: `http://api.test:${port}/{{secrets.api_token}}`, headers: {} } });
      expect(received.length).toBe(calls);
      expect(out.output).toMatchObject({ mocked: true, status: 200, body: null, request: { method: "POST", url: `http://api.test:${port}/[secret]` } });
    });

    it("resolves email templates without sending", async () => {
      const out = await mocked({ id: "mail", type: "email", config: { to: "{{trigger.email}}", subject: "Hi {{trigger.name}}", text: "t" } }, { email: "ana@example.com", name: "Ana" });
      expect(out.output).toEqual({ mocked: true, to: "ana@example.com", subject: "Hi Ana" });
    });

    it("answers an ai step with the fixed output and no model call", async () => {
      const step: Step = { id: "c", type: "ai", config: { task: "classify", input: "{{trigger.m}}", labels: { billing: "b", support: "s" } } };
      const out = await mocked(step, { m: "where is my invoice" });
      expect(out.output).toEqual({ label: "billing" });
      expect(out.input).toEqual({ task: "classify", input: "where is my invoice", labels: { billing: "b", support: "s" } });
      expect(out.inputTokens).toBeUndefined();
    });

    it("approves an approval step without sending an email", async () => {
      const before = sent.length;
      const out = await mocked({ id: "ok", type: "approval", config: { to: "boss@example.com", subject: "s", message: "m", timeoutSeconds: 60 } });
      expect(out).toMatchObject({ branch: "approved", output: { mocked: true, decision: "approved" } });
      expect(out.waitUntil).toBeUndefined();
      expect(sent.length).toBe(before);
    });

    it("fails only the first attempt of a step set to an unknown outcome, sending nothing", async () => {
      const calls = received.length;
      const step: Step = { id: "call", type: "http", config: { method: "POST", url: `http://api.test:${port}/orders`, headers: {} } };
      const attempt = (n: number) => executor().execute({ runId: "r", stepRunId: NO_STEP_RUN, userId, step, attempt: n, idempotencyKey: "r:call", ctx: { trigger: {}, steps: {} }, mock: true, choice: { fail: "unknown" } });
      await expect(attempt(1)).rejects.toMatchObject({ outcome: "unknown", retryable: false });
      expect((await attempt(2)).output).toMatchObject({ mocked: true });
      expect(received.length).toBe(calls);
    });

    it("caps a delay at one second", async () => {
      const before = Date.now();
      const delay = await mocked({ id: "d", type: "delay", config: { seconds: 3600 } });
      expect(delay.waitUntil!.getTime() - before).toBeLessThan(2_000);
    });

    it("reports the real wake-up time while waiting one second", async () => {
      const before = Date.now();
      const delay = await mocked({ id: "d", type: "delay", config: { seconds: 3600 } });
      const resumeAt = new Date((delay.output as { resumeAt: string }).resumeAt).getTime();
      expect(resumeAt - before).toBeGreaterThanOrEqual(3_600_000);
      expect(delay.output).toMatchObject({ mocked: true });
      const at = new Date(Date.now() + 7 * 86_400_000).toISOString();
      const until = await mocked({ id: "d", type: "delay", config: { until: "{{trigger.at}}" } }, { at });
      expect(until.output).toEqual({ resumeAt: at, mocked: true });
      expect(until.waitUntil!.getTime() - Date.now()).toBeLessThan(2_000);
    });
  });

  it("emails a single-use approval link, stores only its hash, and waits until the timeout", async () => {
    const [wf] = await db.insert(workflows).values({ userId, name: "Refunds", slug: "refunds" }).returning();
    const [v] = await db.insert(workflowVersions).values({ workflowId: wf!.id, version: 1, definition: {} }).returning();
    const [r] = await db.insert(runs).values({ workflowVersionId: v!.id, state: "running" }).returning();
    const [sr] = await db.insert(stepRuns).values({ runId: r!.id, stepId: "ask", attempt: 1, state: "running" }).returning();
    const step: Step = { id: "ask", type: "approval", config: { to: "{{trigger.manager}}", subject: "Refund {{trigger.amount}}?", message: "Refund {{trigger.amount}} EUR to Ana?", timeoutSeconds: 3600 } };

    const before = Date.now();
    const out = await executor().execute({ runId: r!.id, stepRunId: sr!.id, userId, step, attempt: 1, idempotencyKey: `${r!.id}:ask`, ctx: { trigger: { manager: "boss@example.com", amount: 40 }, steps: {} } });

    expect(out.waitUntil!.getTime() - before).toBeGreaterThanOrEqual(3_600_000);
    expect(out.input).toEqual({ to: "boss@example.com", subject: "Refund 40?", message: "Refund 40 EUR to Ana?", timeoutSeconds: 3600 });
    const mail = JSON.parse(sent.at(-1)!) as { subject: string; text: string };
    expect(mail.subject).toBe("Refund 40?");
    const token = /https:\/\/daloy\.example\.com\/approvals\/([A-Za-z0-9_-]{43})/.exec(mail.text)?.[1];
    expect(token).toBeDefined();
    const [row] = await db.select().from(approvals).where(eq(approvals.stepRunId, sr!.id));
    expect(row!.tokenHash).toBe(hashToken(token!));
    expect(JSON.stringify(out)).not.toContain(token);
  });

  async function waitingApprovalStep() {
    const [wf] = await db.insert(workflows).values({ userId, name: "Purchases", slug: `purchases-${randomUUID()}` }).returning();
    const [v] = await db.insert(workflowVersions).values({ workflowId: wf!.id, version: 1, definition: {} }).returning();
    const [r] = await db.insert(runs).values({ workflowVersionId: v!.id, state: "running" }).returning();
    const [sr] = await db.insert(stepRuns).values({ runId: r!.id, stepId: "ask", attempt: 1, state: "running" }).returning();
    return { runId: r!.id, stepRunId: sr!.id };
  }

  it("counts every recipient of an approval email, so one unit left refuses two recipients", async () => {
    const [u] = await db.insert(users).values({ email: "capped@test.local", passwordHash: "x", plan: "pilot" }).returning();
    await db.insert(usageCounts).values({ userId: u!.id, kind: "email", period: manilaDay(), used: 99 });
    const { runId, stepRunId } = await waitingApprovalStep();
    const step: Step = { id: "ask", type: "approval", config: { to: "a@example.com, b@example.com", subject: "Buy?", message: "A printer", timeoutSeconds: 3600 } };
    const mails = sent.length;
    const err = await executor().execute({ runId, stepRunId, userId: u!.id, step, attempt: 1, idempotencyKey: `${runId}:ask:1`, ctx: { trigger: {}, steps: {} } }).catch((e: unknown) => e);
    expect(err).toMatchObject({ message: expect.stringMatching(/limit of 100 email recipients/) });
    expect(sent).toHaveLength(mails);
    expect(await db.select().from(approvals).where(eq(approvals.stepRunId, stepRunId))).toHaveLength(0);
  });

  it("sends a named approval to the approver's sign-in email and stores who may decide (decision 0022)", async () => {
    const [maria] = await db.insert(users).values({ email: "maria@test.local", passwordHash: "x" }).returning();
    await joinWorkspace(db, maria!.id, userId, "approver");
    const { runId, stepRunId } = await waitingApprovalStep();
    const step: Step = { id: "ask", type: "approval", config: { approver: "maria@test.local", subject: "Buy?", message: "A printer", timeoutSeconds: 3600 } };
    const out = await executor().execute({ runId, stepRunId, userId, step, attempt: 1, idempotencyKey: `${runId}:ask:1`, ctx: { trigger: {}, steps: {} } });
    expect(out.input).toMatchObject({ approver: "maria@test.local" });
    const mail = JSON.parse(sent.at(-1)!) as { to: { address: string }[]; text: string };
    expect(mail.to.map((t) => t.address)).toEqual(["maria@test.local"]);
    expect(mail.text).toContain("sign in as maria@test.local");
    const [row] = await db.select().from(approvals).where(eq(approvals.stepRunId, stepRunId));
    expect(row!.approverId).toBe(maria!.id);
  });

  it("fails a named approval, without retrying, when the approver is not a member who may approve", async () => {
    const [op] = await db.insert(users).values({ email: "operator@test.local", passwordHash: "x" }).returning();
    await joinWorkspace(db, op!.id, userId, "operator");
    for (const approver of ["operator@test.local", "nobody@test.local"]) {
      const { runId, stepRunId } = await waitingApprovalStep();
      const step: Step = { id: "ask", type: "approval", config: { approver, subject: "Buy?", message: "A printer", timeoutSeconds: 3600 } };
      const err = await executor()
        .execute({ runId, stepRunId, userId, step, attempt: 1, idempotencyKey: `${runId}:ask:1`, ctx: { trigger: {}, steps: {} } })
        .catch((e: unknown) => e);
      expect(err).toMatchObject({ retryable: false, message: expect.stringContaining("not a member of this workspace who can approve") });
      expect(await db.select().from(approvals).where(eq(approvals.stepRunId, stepRunId))).toHaveLength(0);
    }
  });

  it("keeps a decision made before a crash: the re-run attempt takes its branch and sends no new link", async () => {
    const { runId, stepRunId } = await waitingApprovalStep();
    const step: Step = { id: "ask", type: "approval", config: { to: "boss@example.com", subject: "Refund?", message: "m", timeoutSeconds: 3600 } };
    const attempt = () => executor().execute({ runId, stepRunId, userId, step, attempt: 1, idempotencyKey: `${runId}:ask:1`, ctx: { trigger: {}, steps: {} } });
    await attempt();
    const token = /approvals\/([A-Za-z0-9_-]{43})/.exec((JSON.parse(sent.at(-1)!) as { text: string }).text)![1]!;
    // The worker died before parking the run, and the approver answered meanwhile.
    expect(await recordDecision(db, token, "rejected")).toBe(runId);

    const before = sent.length;
    const out = await attempt();
    expect(out).toMatchObject({ branch: "rejected", output: { decision: "rejected" } });
    expect(out.waitUntil).toBeUndefined();
    expect(sent.length).toBe(before);
    const rows = await db.select().from(approvals).where(eq(approvals.stepRunId, stepRunId));
    expect(rows.map((r) => r.decision)).toEqual(["rejected"]);
  });
});

it("runs an AI step with the model its owner picked in the console", async () => {
  const models: string[] = [];
  const llm = createServer((req, res) => {
    let raw = "";
    req.on("data", (c: Buffer) => (raw += c.toString()));
    req.on("end", () => {
      models.push((JSON.parse(raw) as { model: string }).model);
      res.end(JSON.stringify({ message: { content: '{"label":"billing"}' }, prompt_eval_count: 9, eval_count: 2 }));
    });
  });
  await new Promise<void>((r) => llm.listen(0, "127.0.0.1", r));
  vi.stubEnv("LLM_BASE_URL", `http://127.0.0.1:${(llm.address() as AddressInfo).port}`);
  // Only Business plans and up keep their own pick; others run the shared model (decision 0156).
  await db.update(users).set({ plan: "business" }).where(eq(users.id, userId));
  try {
    await saveAiSettings(db, key, userId, { preset: "local", model: "owner-model" });
    const result = await run({ id: "c", type: "ai", config: { task: "classify", input: "{{trigger.m}}", labels: { billing: "Invoices", other: "Else" } } } as Step, { m: "refund please" });
    expect(models).toEqual(["owner-model"]);
    expect(result.output).toEqual({ label: "billing" });
  } finally {
    await db.update(users).set({ plan: null }).where(eq(users.id, userId));
    vi.unstubAllEnvs();
    llm.close();
  }
});

describe("paymongo_link step", () => {
  const calls: { auth: string; idem: string; body: { data: { attributes: { line_items: { amount: number }[]; metadata: Record<string, string> } } } }[] = [];
  let fake: Server;
  let status = 200;
  let sessions = 0;
  const step = (amount: string): Step => ({ id: "pay", type: "paymongo_link", config: { amount, description: "Deposit", reference: "INV-1" } });
  beforeAll(async () => {
    fake = createServer((req, res) => {
      let raw = "";
      req.on("data", (c: Buffer) => (raw += c.toString()));
      req.on("end", () => {
        calls.push({ auth: req.headers.authorization ?? "", idem: String(req.headers["idempotency-key"]), body: JSON.parse(raw) });
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(status === 200 ? { data: { id: `cs_${++sessions}`, attributes: { checkout_url: `https://pay.test/cs_${sessions}`, livemode: false } } } : { errors: [{ detail: "no" }] }));
      });
    });
    await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
    vi.stubEnv("PAYMONGO_API_URL", `http://127.0.0.1:${(fake.address() as AddressInfo).port}`);
  });
  afterAll(() => {
    vi.unstubAllEnvs();
    fake.close();
  });
  async function setup(connect = true) {
    const [u] = await db.insert(users).values({ email: `pay-${randomUUID()}@test.local`, passwordHash: "x" }).returning();
    if (connect) await saveConnection(db, key, u!.id, "paymongo", { account: "Test", credential: JSON.stringify({ secretKey: "sk_test_abc", webhookSecret: "whsk_x" }) });
    const [wf] = await db.insert(workflows).values({ userId: u!.id, name: "Pay", slug: `pay-${randomUUID().slice(0, 8)}` }).returning();
    const [v] = await db.insert(workflowVersions).values({ workflowId: wf!.id, version: 1, definition: {} }).returning();
    const [r] = await db.insert(runs).values({ workflowVersionId: v!.id }).returning();
    const exec = (amount: string) =>
      createExecutor({ db, secretsKey: key, mail: {} as never }).execute({ runId: r!.id, stepRunId: NO_STEP_RUN, userId: u!.id, step: step(amount), attempt: 1, idempotencyKey: `${r!.id}:pay`, ctx: { trigger: {}, steps: {} }, workflowId: wf!.id });
    return { runId: r!.id, userId: u!.id, exec };
  }

  it("creates one checkout session with the step key and Basic auth, and stores one payment", async () => {
    calls.length = 0;
    const s = await setup();
    const out = await s.exec("150.50");
    expect(calls).toHaveLength(1);
    expect(calls[0]!.idem).toBe(`${s.runId}:pay`);
    expect(calls[0]!.auth).toBe(`Basic ${Buffer.from("sk_test_abc:").toString("base64")}`);
    expect(calls[0]!.body.data.attributes.line_items[0]!.amount).toBe(15050);
    expect(calls[0]!.body.data.attributes.metadata).toEqual({ daloy_run: s.runId, daloy_step: "pay", reference: "INV-1" });
    expect(out.output).toMatchObject({ url: expect.stringContaining("https://pay.test/cs_"), reference: "INV-1", amount: 15050, amountPesos: "150.50", status: "pending" });
    expect(await db.select().from(payments).where(eq(payments.runId, s.runId))).toHaveLength(1);
    expect(await db.select().from(usageClaims).where(eq(usageClaims.key, `${s.runId}:pay`))).toMatchObject([{ kind: "http" }]);
  });

  it("makes no second PayMongo call when the step runs again", async () => {
    calls.length = 0;
    const s = await setup();
    const first = await s.exec("150");
    const again = await s.exec("150");
    expect(calls).toHaveLength(1);
    expect(again.output).toEqual(first.output);
  });

  it("rejects an amount with a comma without calling PayMongo", async () => {
    calls.length = 0;
    const s = await setup();
    await expect(s.exec("1,500")).rejects.toMatchObject({ retryable: false, message: expect.stringContaining("1,500") });
    expect(calls).toHaveLength(0);
  });

  it("says to connect PayMongo first when there is no connection", async () => {
    calls.length = 0;
    const s = await setup(false);
    await expect(s.exec("150")).rejects.toMatchObject({ retryable: false, message: "Connect PayMongo first." });
    expect(calls).toHaveLength(0);
  });

  it("refuses a saved live key while PAYMONGO_LIVE is off, before any request", async () => {
    calls.length = 0;
    const s = await setup(false);
    await saveConnection(db, key, s.userId, "paymongo", { account: "Live", credential: JSON.stringify({ secretKey: "sk_live_abc", webhookSecret: "whsk_x" }) });
    const was = process.env.PAYMONGO_LIVE;
    delete process.env.PAYMONGO_LIVE;
    try {
      await expect(s.exec("150")).rejects.toMatchObject({ retryable: false, message: expect.stringMatching(/live PayMongo is switched off/i) });
      expect(calls).toHaveLength(0);
      expect(await db.select().from(usageClaims).where(eq(usageClaims.key, `${s.runId}:pay`))).toHaveLength(0);
    } finally {
      if (was !== undefined) process.env.PAYMONGO_LIVE = was;
    }
  });

  it("does not retry a refused request", async () => {
    const s = await setup();
    status = 400;
    try {
      await expect(s.exec("150")).rejects.toMatchObject({ retryable: false, outcome: "rejected" });
    } finally {
      status = 200;
    }
  });
});

describe("payment_status step", () => {
  async function setup() {
    const [u] = await db.insert(users).values({ email: `ps-${randomUUID()}@test.local`, passwordHash: "x" }).returning();
    const [wf] = await db.insert(workflows).values({ userId: u!.id, name: "Pay", slug: `ps-${randomUUID().slice(0, 8)}` }).returning();
    const [v] = await db.insert(workflowVersions).values({ workflowId: wf!.id, version: 1, definition: {} }).returning();
    const [r] = await db.insert(runs).values({ workflowVersionId: v!.id }).returning();
    const exec = (link: string, mock = false) =>
      createExecutor({ db, secretsKey: key, mail: {} as never }).execute({ runId: r!.id, stepRunId: NO_STEP_RUN, userId: u!.id, step: { id: "check", type: "payment_status", config: { link } }, attempt: 1, idempotencyKey: `${r!.id}:check`, ctx: { trigger: {}, steps: {} }, workflowId: wf!.id, mock });
    return { runId: r!.id, userId: u!.id, workflowId: wf!.id, exec };
  }

  it("reports the stored payment's current status, pending then paid, without calling PayMongo", async () => {
    const s = await setup();
    await db.insert(payments).values({ userId: s.userId, workflowId: s.workflowId, runId: s.runId, stepId: "pay", reference: "INV-9", amountCentavos: 5000, livemode: false, providerSessionId: `cs_${randomUUID()}`, url: "https://pay.test/x" });
    expect((await s.exec("pay")).output).toMatchObject({ status: "pending", paid: false, reference: "INV-9" });
    await db.update(payments).set({ status: "paid" }).where(eq(payments.runId, s.runId));
    expect((await s.exec("pay")).output).toMatchObject({ status: "paid", paid: true });
  });

  it("fails without retry when the run made no link, and answers pending in a test run", async () => {
    const s = await setup();
    await expect(s.exec("pay")).rejects.toMatchObject({ retryable: false });
    expect((await s.exec("pay", true)).output).toMatchObject({ mocked: true, status: "pending" });
  });
});

describe("drive step", () => {
  const ref = (name: string) => ({ id: randomUUID(), name, type: "png", size: 4 });
  async function setup() {
    const [u] = await db.insert(users).values({ email: `drive-${randomUUID()}@test.local`, passwordHash: "x" }).returning();
    const [wf] = await db.insert(workflows).values({ userId: u!.id, name: "Intake", slug: `w${randomUUID().slice(0, 8)}` }).returning();
    const [v] = await db.insert(workflowVersions).values({ workflowId: wf!.id, version: 1, definition: {}, published: true }).returning();
    const [r] = await db.insert(runs).values({ workflowVersionId: v!.id }).returning();
    const exec = (trigger: Record<string, unknown>, fileFields: string[] | undefined, mock = false) =>
      createExecutor({ db, secretsKey: key, mail: {} as never }).execute({ runId: r!.id, stepRunId: NO_STEP_RUN, userId: u!.id, step: { id: "save", type: "drive", config: {} }, attempt: 1, idempotencyKey: `${r!.id}:save`, ctx: { trigger, steps: {} }, workflowId: wf!.id, mock, fileFields });
    return { runId: r!.id, exec };
  }

  it("queues one Drive delivery with the files of every file field, and the same one when the step runs again", async () => {
    const s = await setup();
    const [a, b, c] = [ref("front.png"), ref("side.png"), ref("scan.png")];
    const trigger = { reference: "REQ-5", name: "Ana", photos: [a, b], scan: [c] };
    const out = (await s.exec(trigger, ["photos", "scan"])).output as { deliveryId: string; files: number };
    expect(out).toMatchObject({ reference: "REQ-5", state: "queued", files: 3 });
    const rows = await db.select().from(deliveries).where(eq(deliveries.runId, s.runId));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ provider: "google_drive", reference: "REQ-5", payload: { files: [a, b, c] } });
    expect(((await s.exec(trigger, ["photos", "scan"])).output as { deliveryId: string }).deliveryId).toBe(out.deliveryId);
  });

  it("ignores values of fields that are not file fields, and queues nothing when there are no files", async () => {
    const s = await setup();
    expect((await s.exec({ reference: "REQ-6", other: [ref("x.png")] }, ["photos"])).output).toEqual({ files: 0 });
    expect((await s.exec({ reference: "REQ-6" }, undefined)).output).toEqual({ files: 0 });
    expect(await db.select().from(deliveries).where(eq(deliveries.runId, s.runId))).toHaveLength(0);
  });

  it("only counts the files in a test run", async () => {
    const s = await setup();
    expect((await s.exec({ photos: [ref("a.png"), ref("b.png")] }, ["photos"], true)).output).toEqual({ mocked: true, files: 2 });
    expect(await db.select().from(deliveries).where(eq(deliveries.runId, s.runId))).toHaveLength(0);
  });
});

// C4 (decision 0119): stay_quote prices from the published knowledge version only.
describe("stay_quote step", () => {
  it("quotes from the published version by title, and fails clearly without one", async () => {
    const [u] = await db.insert(users).values({ email: `quote-${randomUUID()}@test.local`, passwordHash: "x" }).returning();
    const step = (room: string): Step => ({ id: "quote", type: "stay_quote", config: { room, checkIn: "{{trigger.check_in}}", nights: "2", guests: "2" } });
    const exec = (room: string) => executor().execute({ runId: randomUUID(), stepRunId: NO_STEP_RUN, userId: u!.id, step: step(room), attempt: 1, idempotencyKey: `q:${room}`, ctx: { trigger: { check_in: "2026-12-14" }, steps: {} }, workflowId: randomUUID() });
    await expect(exec("Garden room")).rejects.toThrow(/Publish the knowledge sheet/);
    const garden = { id: "a6b0c7f2-0000-4000-8000-000000000001", kind: "room" as const, title: "Garden room", body: "", fields: { price: 3500, unit: "night" as const, deposit: { mode: "percent" as const, value: 30 }, rules: [{ name: "Peak season", price: 4800, from: "12-15", to: "01-10" }] } };
    await db.insert(knowledgeVersions).values({ userId: u!.id, version: 1, entries: [garden] });
    const out = await exec("garden ROOM");
    expect(out.output).toMatchObject({ entryId: garden.id, subtotal: 8300, total: 8300, deposit: 2490, knowledgeVersion: 1 });
    await expect(exec("Penthouse")).rejects.toThrow(/No entry "Penthouse"/);
  });
});

describe("G1 call_workflow step & internal booking dispatch", () => {
  async function publishWorkflow(uId: string, slug: string, definition: Record<string, unknown>, triggerType: string) {
    const [wf] = await db.insert(workflows).values({ userId: uId, name: slug, slug }).returning();
    const [v] = await db.insert(workflowVersions).values({ workflowId: wf!.id, version: 1, definition, published: true }).returning();
    await db.insert(triggers).values({ workflowId: wf!.id, type: triggerType, config: {} });
    return { wf: wf!, version: v! };
  }

  it("simulates call_workflow in mock mode and starts + enqueues one keyed child run in live mode", async () => {
    const [u] = await db.insert(users).values({ email: `sub-${randomUUID()}@test.local`, passwordHash: "x" }).returning();
    const childDef = {
      trigger: { type: "sub_workflow", config: { fields: [{ name: "guest", label: "Guest", type: "text", required: true }] } },
      steps: [{ id: "end", type: "delay", config: { seconds: 1 } }],
      edges: [],
    };
    const child = await publishWorkflow(u!.id, `notify-${randomUUID().slice(0, 6)}`, childDef, "sub_workflow");
    const [parentWf] = await db.insert(workflows).values({ userId: u!.id, name: "Parent", slug: `p-${randomUUID().slice(0, 6)}` }).returning();
    const [parentV] = await db.insert(workflowVersions).values({ workflowId: parentWf!.id, version: 1, definition: {}, published: true }).returning();
    const [parentRun] = await db.insert(runs).values({ workflowVersionId: parentV!.id }).returning();

    const enqueued: string[] = [];
    const ex = createExecutor({ db, secretsKey: key, mail: {} as never, enqueue: async (id) => { enqueued.push(id); } });
    const step: Step = { id: "call", type: "call_workflow", config: { workflowSlug: child.wf.slug, payload: { guest: "{{trigger.who}}" } } };

    const mocked = await ex.execute({
      runId: parentRun!.id,
      stepRunId: NO_STEP_RUN,
      userId: u!.id,
      workflowId: parentWf!.id,
      step,
      attempt: 1,
      idempotencyKey: `${parentRun!.id}:call`,
      ctx: { trigger: { who: "Ana" }, steps: {} },
      mock: true,
    });
    expect(mocked.output).toEqual({ mocked: true, simulated: true, workflowSlug: child.wf.slug, payload: { guest: "Ana" } });
    expect(enqueued).toHaveLength(0);

    const live = await ex.execute({
      runId: parentRun!.id,
      stepRunId: NO_STEP_RUN,
      userId: u!.id,
      workflowId: parentWf!.id,
      step,
      attempt: 1,
      idempotencyKey: `${parentRun!.id}:call`,
      ctx: { trigger: { who: "Ana" }, steps: {} },
    });
    const out = live.output as { runId: string; workflowId: string; workflowSlug: string; duplicate: boolean };
    expect(out).toMatchObject({ workflowId: child.wf.id, workflowSlug: child.wf.slug, duplicate: false });
    expect(enqueued).toEqual([out.runId]);

    const [childRun] = await db.select().from(runs).where(eq(runs.id, out.runId));
    expect(childRun?.triggerPayload).toEqual({ guest: "Ana", _callChain: [parentWf!.id, child.wf.id] });

    // Retry of the same step deduplicates without enqueuing twice.
    const retry = await ex.execute({
      runId: parentRun!.id,
      stepRunId: NO_STEP_RUN,
      userId: u!.id,
      workflowId: parentWf!.id,
      step,
      attempt: 2,
      idempotencyKey: `${parentRun!.id}:call`,
      ctx: { trigger: { who: "Ana" }, steps: {} },
    });
    expect((retry.output as { duplicate: boolean; runId: string }).duplicate).toBe(true);
    expect(enqueued).toHaveLength(1);
  });

  it("refuses loops and depth > 3 without retry in call_workflow", async () => {
    const [u] = await db.insert(users).values({ email: `loop-${randomUUID()}@test.local`, passwordHash: "x" }).returning();
    const childDef = {
      trigger: { type: "sub_workflow", config: {} },
      steps: [{ id: "end", type: "delay", config: { seconds: 1 } }],
      edges: [],
    };
    const child = await publishWorkflow(u!.id, `child-${randomUUID().slice(0, 6)}`, childDef, "sub_workflow");
    const [childV] = await db.select().from(workflowVersions).where(eq(workflowVersions.workflowId, child.wf.id));
    const [loopRun] = await db.insert(runs).values({ workflowVersionId: childV!.id, triggerPayload: { _callChain: [child.wf.id] } }).returning();
    const [deepRun] = await db.insert(runs).values({ workflowVersionId: childV!.id, triggerPayload: { _callChain: [randomUUID(), randomUUID(), randomUUID()] } }).returning();
    const ex = createExecutor({ db, secretsKey: key, mail: {} as never });

    await expect(
      ex.execute({
        runId: loopRun!.id,
        stepRunId: NO_STEP_RUN,
        userId: u!.id,
        workflowId: child.wf.id,
        step: { id: "call", type: "call_workflow", config: { workflowSlug: child.wf.slug, payload: {} } },
        attempt: 1,
        idempotencyKey: "k1",
        ctx: { trigger: {}, steps: {} },
      }),
    ).rejects.toMatchObject({ retryable: false, message: expect.stringMatching(/loop/) });

    await expect(
      ex.execute({
        runId: deepRun!.id,
        stepRunId: NO_STEP_RUN,
        userId: u!.id,
        workflowId: randomUUID(),
        step: { id: "call", type: "call_workflow", config: { workflowSlug: child.wf.slug, payload: {} } },
        attempt: 1,
        idempotencyKey: "k2",
        ctx: { trigger: {}, steps: {} },
      }),
    ).rejects.toMatchObject({ retryable: false, message: expect.stringMatching(/depth limit/) });
  });

  it("dispatches booking_event when a live booking step succeeds, and skips test runs", async () => {
    const [u] = await db.insert(users).values({ email: `bevt-${randomUUID()}@test.local`, passwordHash: "x" }).returning();
    const [res] = await db.insert(resources).values({ userId: u!.id, name: "Cabana" }).returning();
    const subDef = {
      trigger: { type: "booking_event", config: { events: ["created"] } },
      steps: [{ id: "end", type: "delay", config: { seconds: 1 } }],
      edges: [],
    };
    const sub = await publishWorkflow(u!.id, `on-book-${randomUUID().slice(0, 6)}`, subDef, "booking_event");
    const [booker] = await db.insert(workflows).values({ userId: u!.id, name: "Booker", slug: `b-${randomUUID().slice(0, 6)}` }).returning();
    const [bv] = await db.insert(workflowVersions).values({ workflowId: booker!.id, version: 1, definition: {}, published: true }).returning();
    const [testRun] = await db.insert(runs).values({ workflowVersionId: bv!.id, test: true }).returning();
    const [liveRun] = await db.insert(runs).values({ workflowVersionId: bv!.id, test: false }).returning();

    const enqueued: string[] = [];
    const ex = createExecutor({ db, secretsKey: key, mail: {} as never, enqueue: async (id) => { enqueued.push(id); } });
    const trigger = { type: "form" as const, config: { fields: [{ name: "when", label: "When", type: "datetime" as const, required: true, timezone: "Asia/Manila", slotMinutes: 60 }] } };
    const step: Step = { id: "book", type: "booking", config: { action: "create", resource: res!.id, start: "{{trigger.when}}", minutes: 60 } };
    const startAt = "2028-06-15T10:00";

    // Test run must NOT trigger booking_event automations.
    const tOut = await ex.execute({
      runId: testRun!.id,
      stepRunId: NO_STEP_RUN,
      userId: u!.id,
      workflowId: booker!.id,
      step,
      attempt: 1,
      idempotencyKey: `${testRun!.id}:book`,
      ctx: { trigger: { when: startAt }, steps: {} },
      booking: { test: true, workflowId: booker!.id, trigger },
    });
    expect(tOut.branch).toBe("done");
    expect(enqueued).toHaveLength(0);

    // Live run triggers booking_event and enqueues the subscribed workflow.
    const lOut = await ex.execute({
      runId: liveRun!.id,
      stepRunId: NO_STEP_RUN,
      userId: u!.id,
      workflowId: booker!.id,
      step,
      attempt: 1,
      idempotencyKey: `${liveRun!.id}:book`,
      ctx: { trigger: { when: startAt }, steps: {} },
      booking: { test: false, workflowId: booker!.id, trigger },
    });
    expect(lOut.branch).toBe("done");
    expect(enqueued).toHaveLength(1);
    const subRuns = await db.select().from(runs).where(eq(runs.workflowVersionId, sub.version.id));
    expect(subRuns).toHaveLength(1);
    expect(subRuns[0]!.triggerPayload).toMatchObject({ event: "created", resourceId: res!.id, resourceName: "Cabana", mode: "slot", status: "active" });
  });

  it("queues aligned single-row sheets payload without prefix when header is defined", async () => {
    const [u] = await db.insert(users).values({ email: `sh-${randomUUID()}@test.local`, passwordHash: "x" }).returning();
    const [wf] = await db.insert(workflows).values({ userId: u!.id, name: "Receipts", slug: `r-${randomUUID().slice(0, 6)}` }).returning();
    const [v] = await db.insert(workflowVersions).values({ workflowId: wf!.id, version: 1, definition: {}, published: true }).returning();
    const [r] = await db.insert(runs).values({ workflowVersionId: v!.id }).returning();
    const ex = createExecutor({ db, secretsKey: key, mail: {} as never });
    const out = await ex.execute({
      runId: r!.id,
      stepRunId: NO_STEP_RUN,
      userId: u!.id,
      workflowId: wf!.id,
      step: {
        id: "log",
        type: "sheets",
        config: { tab: "GCash Receipts", header: ["Date", "Sender", "Amount"], columns: ["2026-11-30", "Maria", "900.00"] },
      },
      attempt: 1,
      idempotencyKey: `${r!.id}:log`,
      ctx: { trigger: {}, steps: {} },
    });
    const [queued] = await db.select().from(deliveries).where(eq(deliveries.id, (out.output as { deliveryId: string }).deliveryId));
    expect(queued?.payload).toEqual({
      tab: "GCash Receipts",
      header: ["Date", "Sender", "Amount"],
      row: ["2026-11-30", "Maria", "900.00"],
    });
  });
});
