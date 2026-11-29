import { eq } from "drizzle-orm";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "../../../test/db";
import { cycleStart, mailboxCap, manilaDay, nextCycleStart, claimUsage, planOf, PLANS, QuotaError, refundUsage, UPLOADS_WITHOUT_PLAN, usageSummary } from "./usage";
import { usageClaims, usageCounts, users, workflows, workflowVersions } from "./schema";
import type { Db } from "./index";

describe("cycleStart", () => {
  it("is the monthly anniversary on or before today", () => {
    expect(cycleStart("2026-11-17", "2026-11-17")).toBe("2026-11-17");
    expect(cycleStart("2026-11-17", "2026-12-16")).toBe("2026-11-17");
    expect(cycleStart("2026-11-17", "2026-12-17")).toBe("2026-12-17");
    expect(cycleStart("2026-11-17", "2027-03-01")).toBe("2027-02-17");
    expect(nextCycleStart("2026-11-17", "2026-12-16")).toBe("2026-12-17");
    expect(nextCycleStart("2026-12-17", "2026-12-17")).toBe("2027-01-17");
  });

  it("resets on the last day of shorter months when the start is on the 31st", () => {
    expect(cycleStart("2026-01-31", "2026-02-27")).toBe("2026-01-31");
    expect(cycleStart("2026-01-31", "2026-02-28")).toBe("2026-02-28");
    expect(cycleStart("2026-01-31", "2026-03-30")).toBe("2026-02-28");
    expect(cycleStart("2026-01-31", "2026-03-31")).toBe("2026-03-31");
    expect(cycleStart("2026-01-31", "2026-05-01")).toBe("2026-04-30");
    expect(nextCycleStart("2026-01-31", "2026-01-31")).toBe("2026-02-28");
  });

  it("knows leap years", () => {
    expect(cycleStart("2027-12-31", "2028-02-29")).toBe("2028-02-29");
    expect(nextCycleStart("2027-12-31", "2028-01-31")).toBe("2028-02-29");
    expect(nextCycleStart("2028-01-31", "2028-02-29")).toBe("2028-03-31");
  });

  it("treats a start in the future as the cycle that begins then", () => {
    expect(cycleStart("2026-12-01", "2026-11-17")).toBe("2026-12-01");
    expect(nextCycleStart("2026-12-01", "2026-11-17")).toBe("2027-01-01");
  });

  it("crosses a year", () => {
    expect(cycleStart("2026-12-15", "2027-01-14")).toBe("2026-12-15");
    expect(cycleStart("2026-12-15", "2027-01-15")).toBe("2027-01-15");
  });
});

describe("manilaDay", () => {
  it("is the calendar date in Manila, eight hours ahead of UTC", () => {
    expect(manilaDay(new Date("2026-12-16T15:59:59Z"))).toBe("2026-12-16");
    expect(manilaDay(new Date("2026-12-16T16:00:00Z"))).toBe("2026-12-17");
  });
});

describe("usage", () => {
  let db: Db;
  let pool: Pool;
  let seq = 0;
  const noon = new Date("2026-11-17T04:00:00Z");
  const newUser = async (plan: keyof typeof PLANS | null = "pilot", planStartedOn: string | null = null) =>
    (await db.insert(users).values({ email: `u${++seq}@test.local`, passwordHash: "x", plan, planStartedOn }).returning())[0]!.id;
  const used = async (userId: string, kind: string) => (await db.select().from(usageCounts).where(eq(usageCounts.userId, userId))).filter((r) => r.kind === kind).map((r) => `${r.period}:${r.used}`);

  beforeAll(async () => {
    ({ db, pool } = await freshDatabase());
  }, 120_000);
  afterAll(async () => {
    await pool?.end();
  });

  it("holds the limit exactly and says so in plain words", async () => {
    const u = await newUser();
    await claimUsage(db, u, "email", { n: 100, now: noon });
    const err = await claimUsage(db, u, "email", { now: noon }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(QuotaError);
    expect(err).toMatchObject({ retryable: false, outcome: "not_sent", kind: "email" });
    expect((err as Error).message).toContain("today's limit of 100 email recipients");
    expect(await used(u, "email")).toEqual(["2026-11-17:100"]);
    // One claim bigger than the limit never counts, even on a fresh day.
    await expect(claimUsage(db, u, "email", { n: 101, now: new Date("2026-11-18T04:00:00Z") })).rejects.toBeInstanceOf(QuotaError);
    expect(await used(u, "email")).toEqual(["2026-11-17:100"]);
  });

  it("lets exactly one of two concurrent claims take the last unit", async () => {
    const u = await newUser();
    await claimUsage(db, u, "http", { n: 199, now: noon });
    const results = await Promise.allSettled([claimUsage(db, u, "http", { now: noon }), claimUsage(db, u, "http", { now: noon })]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await used(u, "http")).toEqual(["2026-11-17:200"]);
  });

  it("counts a key once and does not throw for a retried step at the limit", async () => {
    const u = await newUser();
    await claimUsage(db, u, "email", { n: 100, key: "run1:step", now: noon });
    await claimUsage(db, u, "email", { n: 100, key: "run1:step", now: noon });
    expect(await used(u, "email")).toEqual(["2026-11-17:100"]);
  });

  it("leaves no key behind when the claim is refused", async () => {
    const u = await newUser();
    await claimUsage(db, u, "email", { n: 100, now: noon });
    await expect(claimUsage(db, u, "email", { key: "k", now: noon })).rejects.toBeInstanceOf(QuotaError);
    expect(await db.select().from(usageClaims).where(eq(usageClaims.userId, u))).toEqual([]);
    await db.update(users).set({ plan: "business" }).where(eq(users.id, u));
    await claimUsage(db, u, "email", { key: "k", now: noon });
    expect(await used(u, "email")).toEqual(["2026-11-17:101"]);
  });

  it("counts without a limit when there is no plan", async () => {
    const u = await newUser(null);
    await claimUsage(db, u, "email", { n: 5000, now: noon });
    await claimUsage(db, u, "ai", { n: 5000, now: noon });
    expect(await used(u, "email")).toEqual(["2026-11-17:5000"]);
    expect(await planOf(db, u)).toEqual({ plan: null, startedOn: null });
  });

  it("limits uploads per Manila day by plan", async () => {
    expect([PLANS.pilot.upload, PLANS.business.upload, PLANS.business_plus.upload, PLANS.concierge.upload]).toEqual([100, 500, 2000, 1000]);
    const u = await newUser();
    await claimUsage(db, u, "upload", { n: 100, now: noon });
    const err = await claimUsage(db, u, "upload", { now: noon }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(QuotaError);
    expect(err).toMatchObject({ kind: "upload", outcome: "not_sent" });
    expect((err as Error).message).toContain("today's limit of 100 files");
    expect(await used(u, "upload")).toEqual(["2026-11-17:100"]);
    await claimUsage(db, u, "upload", { now: new Date("2026-11-17T16:00:00Z") });
    expect(await used(u, "upload")).toEqual(["2026-11-17:100", "2026-11-18:1"]);
  });

  it("limits a workspace with no plan to 20 uploads a day and nothing else", async () => {
    expect(UPLOADS_WITHOUT_PLAN).toBe(20);
    const u = await newUser(null);
    await claimUsage(db, u, "upload", { n: 20, now: noon });
    await expect(claimUsage(db, u, "upload", { now: noon })).rejects.toBeInstanceOf(QuotaError);
    await expect(claimUsage(db, await newUser(null), "upload", { n: 21, now: noon })).rejects.toBeInstanceOf(QuotaError);
    await claimUsage(db, u, "http", { n: 5000, now: noon });
    expect(await usageSummary(db, u, noon)).toMatchObject({ upload: { used: 20, limit: 20 }, http: { used: 5000, limit: null } });
  });

  it("starts a fresh counter each Manila day and each monthly cycle", async () => {
    const u = await newUser("pilot", "2026-10-20");
    await claimUsage(db, u, "email", { n: 100, now: noon });
    await claimUsage(db, u, "email", { n: 100, now: new Date("2026-11-17T16:00:00Z") });
    expect(await used(u, "email")).toEqual(["2026-11-17:100", "2026-11-18:100"]);
    await claimUsage(db, u, "ai", { n: 100, now: new Date("2026-11-19T04:00:00Z") });
    await expect(claimUsage(db, u, "ai", { now: new Date("2026-11-19T04:00:00Z") })).rejects.toThrow(/They come back on 20 November/);
    await claimUsage(db, u, "ai", { now: new Date("2026-11-20T04:00:00Z") });
    expect(await used(u, "ai")).toEqual(["2026-10-20:100", "2026-11-20:1"]);
  });

  it("uses the first of the Manila month for AI when no start date is set", async () => {
    const u = await newUser("pilot", null);
    await claimUsage(db, u, "ai", { now: noon });
    expect(await used(u, "ai")).toEqual(["2026-11-01:1"]);
  });

  it("summarises limits, resets and live automations", async () => {
    const u = await newUser("business", "2026-10-20");
    await claimUsage(db, u, "ai", { n: 7, now: noon });
    await claimUsage(db, u, "email", { n: 3, now: noon });
    const [a] = await db.insert(workflows).values({ userId: u, name: "A", slug: "a" }).returning();
    const [b] = await db.insert(workflows).values({ userId: u, name: "B", slug: "b" }).returning();
    await db.insert(workflowVersions).values([
      { workflowId: a!.id, version: 1, definition: {}, published: true },
      { workflowId: a!.id, version: 2, definition: {}, published: true },
      { workflowId: b!.id, version: 1, definition: {}, published: false },
    ]);
    expect(await usageSummary(db, u, noon)).toEqual({
      plan: "business",
      label: "Business",
      limits: PLANS.business,
      ai: { used: 7, limit: 500, resetsOn: "2026-11-20" },
      sms: { used: 0, limit: 300, resetsOn: "2026-11-20" },
      email: { used: 3, limit: 300, resetsOn: "2026-11-18" },
      http: { used: 0, limit: 1000, resetsOn: "2026-11-18" },
      upload: { used: 0, limit: 500, resetsOn: "2026-11-18" },
      automations: { live: 1, limit: 5 },
      minScheduleMinutes: 15,
    });
    const none = await newUser(null);
    expect(await usageSummary(db, none, noon)).toMatchObject({ plan: null, label: null, limits: null, ai: { used: 0, limit: null }, sms: { used: 0, limit: null }, automations: { live: 0, limit: null }, minScheduleMinutes: null });

    const concierge = await newUser("concierge", "2026-10-20");
    await claimUsage(db, concierge, "ai", { n: 2500, now: noon });
    expect(await usageSummary(db, concierge, noon)).toMatchObject({
      plan: "concierge",
      label: "Concierge",
      limits: PLANS.concierge,
      ai: { used: 2500, limit: 3000, resetsOn: "2026-11-20" },
      sms: { used: 0, limit: 500 },
      automations: { live: 0, limit: 10 },
      minScheduleMinutes: 15,
    });

    const ownerUser = await newUser("owner", "2026-10-20");
    await claimUsage(db, ownerUser, "ai", { n: 10_000, now: noon });
    await claimUsage(db, ownerUser, "sms", { n: 10_000, now: noon });
    await claimUsage(db, ownerUser, "upload", { n: 10_000, now: noon });
    expect(await usageSummary(db, ownerUser, noon)).toMatchObject({
      plan: "owner",
      label: "Owner",
      limits: PLANS.owner,
      ai: { used: 10_000, limit: null, resetsOn: "2026-11-20" },
      sms: { used: 10_000, limit: null, resetsOn: "2026-11-20" },
      email: { used: 0, limit: null },
      http: { used: 0, limit: null },
      upload: { used: 10_000, limit: null },
      automations: { live: 0, limit: null },
      minScheduleMinutes: null,
    });
  });

  it("enforces monthly sms limits per plan and allows unlimited sms when plan is null", async () => {
    expect(PLANS.preview.sms).toBe(0);
    expect(PLANS.pilot.sms).toBe(50);
    expect(PLANS.business.sms).toBe(300);
    expect(PLANS.business_plus.sms).toBe(1500);

    const prev = await newUser("preview", "2026-11-17");
    const errPrev = await claimUsage(db, prev, "sms", { now: noon }).catch((e: unknown) => e);
    expect(errPrev).toBeInstanceOf(QuotaError);
    expect(errPrev).toMatchObject({ retryable: false, outcome: "not_sent", kind: "sms" });
    expect(await used(prev, "sms")).toEqual([]);

    const pilot = await newUser("pilot", "2026-10-20");
    await claimUsage(db, pilot, "sms", { n: 50, key: "sms:batch", now: noon });
    // Retry with same key does not double-charge.
    await claimUsage(db, pilot, "sms", { n: 50, key: "sms:batch", now: noon });
    expect(await used(pilot, "sms")).toEqual(["2026-10-20:50"]);
    await expect(claimUsage(db, pilot, "sms", { now: noon })).rejects.toBeInstanceOf(QuotaError);
    // Resets on next monthly cycle anchor.
    await claimUsage(db, pilot, "sms", { now: new Date("2026-11-20T04:00:00Z") });
    expect(await used(pilot, "sms")).toEqual(["2026-10-20:50", "2026-11-20:1"]);

    const unplanned = await newUser(null);
    await claimUsage(db, unplanned, "sms", { n: 5, now: noon });
    expect(await used(unplanned, "sms")).toEqual(["2026-11-01:5"]);
  });

  it("refuses a reused claim key after a workspace is moved to preview (sms limit 0) and supports refundUsage", async () => {
    const u = await newUser("pilot", "2026-11-01");
    await claimUsage(db, u, "sms", { n: 1, key: "delivery:1", now: noon });
    expect(await used(u, "sms")).toEqual(["2026-11-01:1"]);

    // Downgrade workspace to preview (sms limit 0): reusing the old key must throw QuotaError.
    await db.update(users).set({ plan: "preview" }).where(eq(users.id, u));
    await expect(claimUsage(db, u, "sms", { n: 1, key: "delivery:1", now: noon })).rejects.toBeInstanceOf(QuotaError);

    // Move back to pilot and refund the key: counter drops to 0 and the key can be claimed again.
    await db.update(users).set({ plan: "pilot" }).where(eq(users.id, u));
    await refundUsage(db, u, "sms", { n: 1, key: "delivery:1", now: noon });
    expect(await used(u, "sms")).toEqual(["2026-11-01:0"]);
    // A second refund with the same key is a no-op.
    await refundUsage(db, u, "sms", { n: 1, key: "delivery:1", now: noon });
    expect(await used(u, "sms")).toEqual(["2026-11-01:0"]);
    // Re-claiming the key now increments again.
    await claimUsage(db, u, "sms", { n: 1, key: "delivery:1", now: noon });
    expect(await used(u, "sms")).toEqual(["2026-11-01:1"]);
  });
});

describe("mailbox cap (N11b)", () => {
  let db: Db;
  let pool: Pool;
  let seq = 0;
  const noon = new Date("2026-11-17T04:00:00Z");
  const newUser = async (plan: keyof typeof PLANS | null) => (await db.insert(users).values({ email: `m${++seq}@test.local`, passwordHash: "x", plan }).returning())[0]!.id;
  const used = async (userId: string, kind: string) => (await db.select().from(usageCounts).where(eq(usageCounts.userId, userId))).filter((r) => r.kind === kind).map((r) => `${r.period}:${r.used}`);

  beforeAll(async () => {
    ({ db, pool } = await freshDatabase());
  }, 120_000);
  afterAll(async () => {
    await pool?.end();
  });

  it("is the same for every plan and for a workspace with no plan, and defaults to 400", async () => {
    expect(mailboxCap({})).toBe(400);
    expect(mailboxCap({ MAILBOX_DAILY_CAP: "50" })).toBe(50);
    expect(mailboxCap({ MAILBOX_DAILY_CAP: "nonsense" })).toBe(400);
    for (const plan of ["pilot", "business_plus", null] as const) {
      const u = await newUser(plan);
      await claimUsage(db, u, "mailbox", { n: 400, now: noon });
      await expect(claimUsage(db, u, "mailbox", { now: noon })).rejects.toBeInstanceOf(QuotaError);
    }
  });

  it("sends the run to review with a plain reason, never silently", async () => {
    const u = await newUser("business");
    await claimUsage(db, u, "mailbox", { n: 399, now: noon });
    await claimUsage(db, u, "mailbox", { now: noon });
    const err = await claimUsage(db, u, "mailbox", { now: noon }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(QuotaError);
    expect(err).toMatchObject({ retryable: false, outcome: "not_sent", review: true, kind: "mailbox" });
    expect((err as Error).message).toBe("This office reached today's limit of 400 recipients through its Gmail or Outlook. Nothing was sent. Choose Send again after it resets (tomorrow, Manila time), or Stop.");
    expect(await used(u, "mailbox")).toEqual(["2026-11-17:400"]);
  });

  it("does not use up the plan's email counter, and the plan's email limit does not use the mailbox counter", async () => {
    const u = await newUser("pilot");
    await claimUsage(db, u, "mailbox", { n: 10, now: noon });
    expect(await used(u, "email")).toEqual([]);
    await claimUsage(db, u, "email", { n: 100, now: noon });
    expect(await used(u, "mailbox")).toEqual(["2026-11-17:10"]);
  });

  it("counts a step key once, so a retried send is not counted twice", async () => {
    const u = await newUser("business");
    await claimUsage(db, u, "mailbox", { n: 400, key: "run:step", now: noon });
    await claimUsage(db, u, "mailbox", { n: 400, key: "run:step", now: noon });
    expect(await used(u, "mailbox")).toEqual(["2026-11-17:400"]);
  });

  it("starts again on the next Manila day", async () => {
    const u = await newUser("business");
    await claimUsage(db, u, "mailbox", { n: 400, now: noon });
    // 16:00 UTC is midnight in Manila.
    await expect(claimUsage(db, u, "mailbox", { now: new Date("2026-11-17T15:59:00Z") })).rejects.toBeInstanceOf(QuotaError);
    await claimUsage(db, u, "mailbox", { now: new Date("2026-11-17T16:00:00Z") });
    expect(await used(u, "mailbox")).toEqual(["2026-11-17:400", "2026-11-18:1"]);
  });
});
