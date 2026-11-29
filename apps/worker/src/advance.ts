import { randomUUID } from "node:crypto";
import { approvals, claimTimeout, PAST_WINDOW, publishRunFinished, runSuperseded, runs, stepRuns, workflows, workflowVersions, type Db } from "@daloy/db";
import {
  assertTransition,
  decideRetry,
  DEFAULT_RETRY_POLICY,
  definitionSchema,
  entryStep,
  idempotencyKey,
  isIdempotent,
  nextStep,
  StepError,
  triggerFileFields,
  type ExpressionContext,
  type RetryPolicy,
  type RunState,
  type TestChoice,
  type Step,
  type Trigger,
  type StepState,
} from "@daloy/engine";
import { and, asc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";

/**
 * The file fields of a form that a drive step saves or an AI step may read. The definition check already rejects other
 * names in an AI step; this keeps a stale definition from reading a field that is not a file field.
 */
const AUTO_ATTACH_TRIGGERS = new Set(["telegram_message", "whatsapp_message", "meta_dm", "drive_file"]);

const fileFieldsFor = (step: Step, trigger: Trigger) => {
  if (step.type !== "drive" && step.type !== "ai") return undefined;
  const names = triggerFileFields(trigger);
  if (names.length === 0) return undefined;
  if (step.type === "drive") return names;
  if (step.config.files && step.config.files.length > 0) return names.filter((n) => step.config.files!.includes(n));
  // Single-channel messaging and Drive triggers imply consent to read their incoming file on extract/summarize steps.
  if (AUTO_ATTACH_TRIGGERS.has(trigger.type) && (step.config.task === "extract" || step.config.task === "summarize")) {
    return names;
  }
  return [];
};

/** waitUntil parks the step and the run in "waiting" until that time (delay, and the approval timeout). */
/** input is the resolved config the attempt ran with, already redacted. On failure it travels on StepError.input. */
export type StepResult = { input?: unknown; output?: unknown; branch?: string; inputTokens?: number; outputTokens?: number; waitUntil?: Date };

/**
 * Runs one step attempt. userId is the workflow owner, whose secrets the step may use. mock is set for builder test runs
 * without live calls. claimSend is given for a send that is not safe to repeat: the step calls it right before the
 * request and calls the function it resolves to once the request is on its way (decision 0030).
 */
export interface StepExecutor {
  // booking: what a booking step needs about its run: the test scope, the workflow and the trigger whose datetime field
  // sets the rules for start (decision 0032).
  execute(input: { runId: string; stepRunId: string; userId: string; workflowId?: string; step: Step; attempt: number; idempotencyKey: string; ctx: ExpressionContext; mock?: boolean; test?: boolean; aiLive?: boolean; choice?: TestChoice; claimSend?: () => Promise<() => void>; booking?: { test: boolean; workflowId: string; trigger: Trigger }; fileFields?: string[] }): Promise<StepResult>;
}

export type AdvanceDeps = {
  db: Db;
  executor: StepExecutor;
  owner: string;
  leaseMs: number;
  retryPolicy?: RetryPolicy;
  enqueue: (runId: string, startAfter?: Date) => Promise<void>;
};

type Run = typeof runs.$inferSelect;
type Writer = Pick<Db, "update">;

const leaseUntil = (ms: number) => sql`now() + make_interval(secs => ${ms / 1000})`;

// Each state change is a single guarded UPDATE: it only applies if the row is still in `from`.
async function moveRun(w: Writer, id: string, from: RunState, to: RunState, extra: Partial<Run> = {}) {
  assertTransition("run", from, to);
  const moved = await w.update(runs).set({ ...extra, state: to }).where(and(eq(runs.id, id), eq(runs.state, from))).returning({ id: runs.id });
  if (moved.length !== 1) throw new Error(`run ${id} was not ${from}`);
}

// claimId fences an attempt's result: a worker that lost the run to another one cannot write over it (decision 0030).
async function moveStep(w: Writer, id: string, from: StepState, to: StepState, extra: Partial<typeof stepRuns.$inferSelect> = {}, claimId?: string) {
  assertTransition("step", from, to);
  const moved = await w
    .update(stepRuns)
    .set({ ...extra, state: to })
    .where(and(eq(stepRuns.id, id), eq(stepRuns.state, from), claimId ? eq(stepRuns.claimId, claimId) : undefined))
    .returning({ id: stepRuns.id });
  if (moved.length !== 1) throw new Error(`step run ${id} was not ${from}${claimId ? " under this worker's claim" : ""}`);
}

/**
 * Why a run stopped: staff, MCP or another run changed its booking after this run's version (decision 0032), or the guest
 * sent a newer message, which a newer run answers (decision 0115).
 */
const superseded = (stepId: string, why: "booking" | "conversation" | false) =>
  why === "conversation" ? `The customer sent a newer message, so this run stopped before step ${stepId} and the newer run answers.` : `The booking was rescheduled or cancelled, so this run stopped before step ${stepId}.`;

/** A send that must not be repeated without a person deciding: an email, an HTTP call that is not idempotent, or a browser step that clicks or types. */
const unsafeToRepeat = (step: Step) =>
  step.type === "email" ||
  step.type === "lalamove" ||
  (step.type === "http" && !isIdempotent(step.config)) ||
  (step.type === "browser" && step.config.actions.some((a) => a.action === "click" || a.action === "fill"));

/**
 * Does the next piece of work for one run (one step attempt, or finishing the run), then enqueues the run again.
 * The lease makes sure only one worker advances a run at a time.
 */
export async function advance(deps: AdvanceDeps, runId: string): Promise<void> {
  const { db, owner, leaseMs } = deps;
  const [run] = await db
    .update(runs)
    .set({ leaseOwner: owner, leaseExpiresAt: leaseUntil(leaseMs) })
    .where(and(eq(runs.id, runId), inArray(runs.state, ["pending", "running", "waiting"]), or(isNull(runs.leaseExpiresAt), lt(runs.leaseExpiresAt, sql`now()`))))
    .returning();
  // Another worker holds the lease, or the run has finished.
  if (!run) return;

  const heartbeat = setInterval(() => {
    db.update(runs)
      .set({ leaseExpiresAt: leaseUntil(leaseMs) })
      .where(and(eq(runs.id, runId), eq(runs.leaseOwner, owner)))
      .catch((err: unknown) => console.error("lease heartbeat failed", runId, err));
  }, leaseMs / 3);
  try {
    await runNext(deps, run);
  } finally {
    clearInterval(heartbeat);
    await db.update(runs).set({ leaseOwner: null, leaseExpiresAt: null }).where(and(eq(runs.id, runId), eq(runs.leaseOwner, owner)));
  }
}

async function runNext(deps: AdvanceDeps, run: Run): Promise<void> {
  const { db } = deps;
  // Not before the backoff delay or the wake-up time of a waiting step is over. Nothing is scheduled here: the retry or
  // delay already has a job for that time, and the sweep covers a lost one. A job scheduled here for an approval's
  // timeout would block the earlier wake-up an approver's answer needs, since the queue holds one job per run.
  if (run.nextAttemptAt && run.nextAttemptAt > new Date()) return;

  const [version] = await db
    .select({ definition: workflowVersions.definition, userId: workflows.userId, workflowId: workflows.id })
    .from(workflowVersions)
    .innerJoin(workflows, eq(workflows.id, workflowVersions.workflowId))
    .where(eq(workflowVersions.id, run.workflowVersionId));
  const def = definitionSchema.parse(version!.definition);
  // An operator's Cancel moved the run while this worker was waking or starting it (N11b): their guarded update won, so this attempt ends quietly.
  const cancelledUnderUs = async (err: unknown) => {
    const [now] = await db.select({ state: runs.state }).from(runs).where(eq(runs.id, run.id));
    if (now?.state !== "cancelled") throw err;
  };
  if (run.state === "pending") {
    try {
      await moveRun(db, run.id, "pending", "running");
    } catch (err) {
      return cancelledUnderUs(err);
    }
  }

  const history = await db.select().from(stepRuns).where(eq(stepRuns.runId, run.id)).orderBy(asc(stepRuns.createdAt), asc(stepRuns.attempt));
  const last = history.at(-1);

  if (run.state === "waiting") {
    // The wake-up time has passed (checked above), or an approver answered, so the waiting step is done and the run carries on.
    const waiting = def.steps.find((s) => s.id === last!.stepId)!;
    const resumed = await db.transaction(async (tx) => {
      // Lock the run row first (runs -> step_runs -> approvals), matching cancelRun and the waiting transition below,
      // so a concurrent cancelRun and delay wake-up cannot deadlock (Postgres 40P01).
      await tx.select({ id: runs.id }).from(runs).where(eq(runs.id, run.id)).for("update");
      const extra: Partial<typeof stepRuns.$inferSelect> = { finishedAt: new Date() };
      if (waiting.type === "approval") {
        // The recorded decision, or "timeout" if nobody answered by the deadline (decision 0009).
        // A named approval also keeps who decided and when (decision 0022), so later steps and the run history can show it.
        const outcome = await claimTimeout(tx, last!.id);
        if (outcome.branch === null) {
          // Woken early with nobody's answer: keep waiting until the deadline. The sweep picks it up then.
          await tx.update(runs).set({ nextAttemptAt: outcome.pendingUntil }).where(and(eq(runs.id, run.id), eq(runs.state, "waiting")));
          return false;
        }
        const { branch, decidedBy, decidedAt } = outcome;
        extra.branch = branch;
        extra.output = { ...(last!.output as object), decision: branch, ...(decidedBy ? { decidedBy, decidedAt } : {}) };
      }
      await moveStep(tx, last!.id, "waiting", "succeeded", extra);
      await moveRun(tx, run.id, "waiting", "running", { nextAttemptAt: null });
      Object.assign(last!, extra);
      return true;
    }).catch(async (err: unknown) => {
      await cancelledUnderUs(err);
      return false;
    });
    if (!resumed) return;
    last!.state = "succeeded";
  }

  let step: Step;
  let attempt = 1;
  let stepRunId: string | undefined;
  const mock = run.test && !run.live;
  if (!last) {
    step = entryStep(def);
  } else if (last.state === "succeeded" || last.state === "skipped" || (last.state === "failed" && last.branch === "failed")) {
    const next = nextStep(def, last.stepId, last.branch ?? undefined);
    if (!next) {
      await moveRun(db, run.id, "running", "succeeded", { finishedAt: new Date() });
      // After the commit, and it never throws: a bell that cannot be rung does not fail the run (decision 0155).
      return publishRunFinished(db, run.id, "succeeded");
    }
    step = next;
  } else {
    step = def.steps.find((s) => s.id === last.stepId)!;
    if (last.state === "failed") {
      // The run is still running, so this failure was scheduled for a retry.
      attempt = last.attempt + 1;
    } else {
      // A worker stopped mid-attempt. Take the attempt over (same row, same key) only if it never claimed a send.
      attempt = last.attempt;
      stepRunId = last.id;
    }
  }

  // A turned-off step sends nothing: it gets a skipped row and the run follows its one edge (decision 0097). The
  // definition refuses disabled on a branching step, so nextStep needs no branch for it.
  if (step.disabled) {
    await db.insert(stepRuns).values({ runId: run.id, stepId: step.id, attempt: 1, state: "skipped", output: { skipped: "This step is turned off in the editor." }, finishedAt: new Date() });
    return deps.enqueue(run.id);
  }

  // A run of an older booking version stops before any attempt: a new step, a retry, a resumed wait, or an operator's
  // Send again or Retry, so nothing goes out for a time that has changed (decision 0032).
  const stale = await runSuperseded(db, run);
  if (stale) {
    return db.transaction(async (tx) => {
      if (stepRunId) await moveStep(tx, stepRunId, "running", "failed", { error: superseded(step.id, stale), outcome: last?.dispatchedAt ? "unknown" : "not_sent", finishedAt: new Date() });
      await moveRun(tx, run.id, "running", "cancelled", { error: superseded(step.id, stale), finishedAt: new Date() });
    });
  }

  // Each attempt is claimed, so only this worker can finish it.
  const claimId = randomUUID();
  if (stepRunId) {
    const takeover = stepRunId;
    // Guarded on the dispatch mark: a send claimed by the stopped worker may be on its way, and if that worker is still
    // sending under its lock, this waits for it and then finds the mark.
    const taken = await db.update(stepRuns).set({ claimId }).where(and(eq(stepRuns.id, takeover), eq(stepRuns.state, "running"), isNull(stepRuns.dispatchedAt))).returning({ id: stepRuns.id });
    if (taken.length === 0) {
      // It may have gone through, and it is not safe to repeat, so a person decides.
      return db.transaction(async (tx) => {
        await moveStep(tx, takeover, "running", "failed", { outcome: "unknown", error: "The worker stopped while sending, so this may have gone through. Check with the receiver, then choose.", finishedAt: new Date() });
        await moveRun(tx, run.id, "running", "needs_review", { error: `step ${step.id}: the worker stopped while sending` });
      });
    }
  } else {
    // Created straight in "running": the row only exists once a worker has started the attempt.
    stepRunId = (await db.insert(stepRuns).values({ runId: run.id, stepId: step.id, attempt, state: "running", claimId }).returning({ id: stepRuns.id }))[0]!.id;
  }
  const attemptId = stepRunId;

  /**
   * Right before an unsafe send: write the dispatch mark under this worker's claim, then lock the attempt row and check
   * the claim and state again, holding the lock until the step releases it once the request is on its way. A takeover
   * then either took the claim first (this send is refused, nothing goes out) or waits for the lock and parks the run,
   * so an operator's Stop can never come before a send that then still starts (Astra, b31c4ce).
   */
  const claimSend = () =>
    new Promise<() => void>((ready, refuse) => {
      const lost = () => new StepError("Another worker took this attempt over, so this one sends nothing.", false, { outcome: "not_sent" });
      const mine = and(eq(stepRuns.id, attemptId), eq(stepRuns.state, "running"), eq(stepRuns.claimId, claimId));
      db.update(stepRuns)
        .set({ dispatchedAt: new Date() })
        .where(mine)
        .returning({ id: stepRuns.id })
        .then(async (marked) => {
          if (marked.length === 0) throw lost();
          await db.transaction(async (tx) => {
            const [held] = await tx.select({ id: stepRuns.id }).from(stepRuns).where(mine).for("update");
            if (!held) throw lost();
            // Read under a share lock held until the request is on its way: a booking change either committed before
            // this check (nothing is sent) or waits until the send has started (decision 0032).
            const why = await runSuperseded(tx, run, true);
            if (why) throw new StepError(superseded(step.id, why), false, { outcome: "not_sent" });
            await new Promise<void>((released) => ready(released));
          });
        })
        .catch(refuse);
    });

  const ctx: ExpressionContext = {
    trigger: run.triggerPayload,
    steps: Object.fromEntries(
      history
        .filter((r) => r.state === "succeeded" || (r.state === "skipped" && r.output !== null) || (r.state === "failed" && r.branch === "failed" && r.output !== null))
        .map((r) => [r.stepId, { output: r.output }]),
    ),
  };

  // "Try this step for real" (decision 0110): in a faked preview, the one step chosen as live calls its app and gets
  // no choice; every other step stays faked.
  const chosen = (run.testChoices as Record<string, TestChoice> | null)?.[step.id];
  const liveAlone = mock && chosen !== undefined && "live" in chosen;
  const fake = mock && !liveAlone;

  let result: StepResult;
  try {
    result = await deps.executor.execute({
      runId: run.id,
      stepRunId,
      userId: version!.userId,
      workflowId: version!.workflowId,
      step,
      attempt,
      idempotencyKey: idempotencyKey(run.id, step.id),
      ctx,
      mock: fake,
      test: run.test,
      aiLive: run.aiLive,
      choice: liveAlone ? undefined : chosen,
      claimSend: !fake && unsafeToRepeat(step) ? claimSend : undefined,
      fileFields: fileFieldsFor(step, def.trigger),
      booking: step.type === "booking" ? { test: run.test, workflowId: version!.workflowId, trigger: def.trigger } : undefined,
    });
    // A comparison on a missing or non-number value has nowhere to go without an "invalid" edge, so it fails here
    // and run history says why, instead of quietly taking "false" (decision 0027). Retrying would see the same data.
    if (step.type === "condition" && result.branch === "invalid" && !def.edges.some((e) => e.from === step.id && e.on === "invalid")) {
      const { left, op, right } = result.input as { left: unknown; op: string; right: unknown };
      throw new StepError(`"${step.id}" needs a number on both sides of ${op}, but got ${JSON.stringify(left) ?? "nothing"} and ${JSON.stringify(right) ?? "nothing"}. Add an "invalid" branch or check the field.`, false, { input: result.input });
    }
    // Outside Meta's window with no "outside_window" edge to fall back on: the reply cannot go, so the step fails and
    // run history says why. With no "paused" edge, a conversation staff took over just ends the run (decision 0115).
    if (step.type === "meta_reply" && result.branch === "outside_window" && !def.edges.some((e) => e.from === step.id && e.on === "outside_window")) {
      throw new StepError(PAST_WINDOW, false, { input: result.input });
    }
    // A wake-up time that has passed with no "late" edge ends the run here, so a reminder is never sent late.
    // Run history says so (decision 0031).
    if (step.type === "delay" && result.branch === "late" && !def.edges.some((e) => e.from === step.id && e.on === "late")) {
      result = { ...result, output: { ...(result.output as object), skipped: "The wake-up time had passed, so the steps after this delay did not run." } };
    }
  } catch (err) {
    // The booking changed during this attempt: stop instead of retrying or asking for review.
    const why = await runSuperseded(db, run);
    if (why) {
      const e = err instanceof StepError ? err : undefined;
      return db.transaction(async (tx) => {
        await moveStep(tx, stepRunId, "running", "failed", { input: e?.input ?? null, error: err instanceof Error ? err.message : String(err), outcome: e?.outcome ?? null, finishedAt: new Date() }, claimId);
        await moveRun(tx, run.id, "running", "cancelled", { error: superseded(step.id, why), finishedAt: new Date() });
      });
    }
    const decision = decideRetry(err, attempt, deps.retryPolicy ?? DEFAULT_RETRY_POLICY);
    const message = err instanceof Error ? err.message : String(err);
    // A faked test run retries within a second, like its delays, so the builder shows the outcome straight away.
    // It sends nothing, so no receiver's Retry-After applies; a live run waits the full delay.
    const retryAt = decision.kind === "retry" ? new Date(Date.now() + (fake ? Math.min(decision.delayMs, 1000) : decision.delayMs)) : undefined;
    const policy = "onError" in step ? step.onError : undefined;
    const hasFailedEdge = policy === "failed_edge" && def.edges.some((edge) => edge.from === step.id && edge.on === "failed");
    const canRecover = decision.kind === "fail" || decision.kind === "dead_letter";
    const e = err instanceof StepError ? err : undefined;
    const errorOutput = { error: message, ...(e?.outcome ? { outcome: e.outcome } : {}) };
    let enqueued = Boolean(retryAt);
    let runFailed = false;
    await db.transaction(async (tx) => {
      if (canRecover && policy === "skip") {
        await moveStep(tx, stepRunId, "running", "skipped", { input: e?.input ?? null, output: { skipped: true, ...errorOutput }, inputTokens: e?.usage?.inputTokens ?? null, outputTokens: e?.usage?.outputTokens ?? null, error: message, outcome: e?.outcome ?? null, deadLetter: decision.kind === "dead_letter", finishedAt: new Date() }, claimId);
        enqueued = true;
        return;
      }
      if (canRecover && hasFailedEdge) {
        await moveStep(tx, stepRunId, "running", "failed", { input: e?.input ?? null, output: { failed: true, ...errorOutput }, branch: "failed", inputTokens: e?.usage?.inputTokens ?? null, outputTokens: e?.usage?.outputTokens ?? null, error: message, outcome: e?.outcome ?? null, deadLetter: decision.kind === "dead_letter", finishedAt: new Date() }, claimId);
        enqueued = true;
        return;
      }
      await moveStep(tx, stepRunId, "running", "failed", { input: e?.input ?? null, inputTokens: e?.usage?.inputTokens ?? null, outputTokens: e?.usage?.outputTokens ?? null, error: message, outcome: e?.outcome ?? null, deadLetter: decision.kind === "dead_letter", finishedAt: new Date() }, claimId);
      if (retryAt) await tx.update(runs).set({ nextAttemptAt: retryAt }).where(eq(runs.id, run.id));
      // It may have gone through and is not safe to repeat: nothing more is sent until a person decides.
      else if (decision.kind === "review") await moveRun(tx, run.id, "running", "needs_review", { error: `step ${step.id}: ${message}` });
      else {
        await moveRun(tx, run.id, "running", "failed", { error: `step ${step.id}: ${message}`, finishedAt: new Date() });
        runFailed = true;
      }
    });
    if (runFailed) await publishRunFinished(db, run.id, "failed");
    if (enqueued) await deps.enqueue(run.id, retryAt);
    return;
  }

  if (result.waitUntil) {
    let wakeAt = result.waitUntil;
    await db.transaction(async (tx) => {
      // An approver can answer while the email is on its way, before the run is waiting, so recordDecision's wake-up
      // missed it. The run lock (taken first, like every approval write) waits for a decision still being written.
      // Answered already, through this link or an earlier attempt's: wake now, not at the deadline.
      if (step.type === "approval") {
        await tx.select({ id: runs.id }).from(runs).where(eq(runs.id, run.id)).for("update");
        const [link] = await tx.select({ usedAt: approvals.usedAt }).from(approvals).where(eq(approvals.stepRunId, stepRunId));
        if (link?.usedAt) wakeAt = new Date();
      }
      await moveStep(tx, stepRunId, "running", "waiting", { input: result.input ?? null, output: result.output ?? null }, claimId);
      await moveRun(tx, run.id, "running", "waiting", { nextAttemptAt: wakeAt });
    });
    // An approval can be answered early, and the queue keeps one queued job per run, so a job scheduled for the
    // timeout would swallow the early wake-up. The sweep picks up the timeout instead (decision 0009).
    if (step.type === "approval" && wakeAt === result.waitUntil) return;
    // A scheduled job, so nothing sleeps in the worker. The sweep picks the run up too if this job is lost.
    return deps.enqueue(run.id, wakeAt);
  }

  await moveStep(db, stepRunId, "running", "succeeded", {
    input: result.input ?? null,
    output: result.output ?? null,
    branch: result.branch ?? null,
    inputTokens: result.inputTokens ?? null,
    outputTokens: result.outputTokens ?? null,
    finishedAt: new Date(),
  }, claimId);
  await deps.enqueue(run.id);
}
