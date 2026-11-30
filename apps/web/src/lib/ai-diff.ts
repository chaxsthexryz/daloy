import { destination, stepLabel, type Step } from "@daloy/engine";
import type { Draft } from "./graph";
import { translate, type Language } from "./locale";

export type AiBadgeKind = "new" | "changed";

export type DiffSummaryRow = {
  stepId: string;
  stepType: Step["type"];
  title: string;
  kind: "added" | "changed";
  detail: string;
};

export type DraftDiff = {
  badges: Record<string, AiBadgeKind>;
  rows: DiffSummaryRow[];
};

function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => sameValue(v, b[i]));
  }
  if (typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a as Record<string, unknown>).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
    const kb = Object.keys(b as Record<string, unknown>).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
    if (ka.length !== kb.length) return false;
    return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return false;
}

const onErrorOf = (step: Step): string | undefined => ("onError" in step ? step.onError : undefined);

function effectiveEdgesFrom(draft: Draft, stepId: string, newIds: ReadonlySet<string>): string[] {
  const resolveTarget = (target: string, seen = new Set<string>()): string | null => {
    if (!newIds.has(target)) return target;
    if (seen.has(target)) return null;
    seen.add(target);
    const next = draft.edges.filter((e) => e.from === target);
    if (next.length !== 1) return null;
    return resolveTarget(next[0]!.to, seen);
  };
  return draft.edges
    .filter((e) => e.from === stepId)
    .map((e) => {
      const target = resolveTarget(e.to);
      return target ? `${e.on ?? ""}:${target}` : null;
    })
    .filter((v): v is string => v !== null)
    .sort();
}

function splitDestPrefix(dest: string): { prefix: string; body: string } | null {
  const i = dest.indexOf(": ");
  if (i <= 0) return null;
  return { prefix: dest.slice(0, i), body: dest.slice(i + 2) };
}

function changedConfigKeys(before: Step["config"], after: Step["config"]): string[] {
  const a = (before ?? {}) as Record<string, unknown>;
  const b = (after ?? {}) as Record<string, unknown>;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const changed: string[] = [];
  for (const key of keys) {
    if (!sameValue(a[key], b[key])) changed.push(key);
  }
  return changed;
}

function describeChange(prev: Step, next: Step, before: Draft, after: Draft, language: Language): string {
  const t = (source: string, values?: Record<string, string | number>) => translate(language, source, values);
  if (prev.type !== next.type) {
    return t("Replaced {before} with {after}", {
      before: stepLabel(prev.type, language),
      after: stepLabel(next.type, language),
    });
  }
  const configSame = sameValue(prev.config, next.config);
  if (Boolean(prev.disabled) !== Boolean(next.disabled) && configSame) {
    return t(next.disabled ? "Turned off" : "Turned on");
  }
  if (!configSame) {
    const prevDest = destination(prev, { language, trigger: before.trigger, steps: before.steps });
    const nextDest = destination(next, { language, trigger: after.trigger, steps: after.steps });
    if (prevDest !== nextDest) {
      const a = splitDestPrefix(prevDest);
      const b = splitDestPrefix(nextDest);
      if (a && b && a.prefix === b.prefix) {
        return t("{before} is now {after}", { before: a.body, after: b.body });
      }
      return t("{before} is now {after}", { before: prevDest, after: nextDest });
    }
    const keys = changedConfigKeys(prev.config, next.config);
    if (keys.length > 0) {
      return t("Updated {fields}", { fields: keys.slice(0, 3).join(", ") });
    }
    return t("Updated settings");
  }
  if ((prev.note ?? "") !== (next.note ?? "")) {
    return t(next.note ? "Updated note" : "Removed note");
  }
  if (onErrorOf(prev) !== onErrorOf(next)) {
    return t("Updated error handling");
  }
  return t("Updated connections");
}

/**
 * Compares two workflow drafts and returns canvas badge markers ("new" | "changed")
 * alongside plain-language summary rows for the Ask kymavo drawer.
 */
export function diffDraftSteps(before: Draft, after: Draft, language: Language = "en"): DraftDiff {
  const t = (source: string, values?: Record<string, string | number>) => translate(language, source, values);
  const beforeById = new Map(before.steps.map((s) => [s.id, s]));
  const newIds = new Set(after.steps.filter((s) => !beforeById.has(s.id)).map((s) => s.id));
  const badges: Record<string, AiBadgeKind> = {};
  const rows: DiffSummaryRow[] = [];

  for (const step of after.steps) {
    const prev = beforeById.get(step.id);
    const label = stepLabel(step.type, language);
    if (!prev) {
      badges[step.id] = "new";
      rows.push({
        stepId: step.id,
        stepType: step.type,
        title: t("New step: {step}", { step: label }),
        kind: "added",
        detail: destination(step, { language, trigger: after.trigger, steps: after.steps }),
      });
      continue;
    }

    const changed =
      prev.type !== step.type ||
      !sameValue(prev.config, step.config) ||
      Boolean(prev.disabled) !== Boolean(step.disabled) ||
      (prev.note ?? "") !== (step.note ?? "") ||
      onErrorOf(prev) !== onErrorOf(step) ||
      !sameValue(effectiveEdgesFrom(before, step.id, newIds), effectiveEdgesFrom(after, step.id, newIds));

    if (changed) {
      badges[step.id] = "changed";
      rows.push({
        stepId: step.id,
        stepType: step.type,
        title: t("{step} changed", { step: label }),
        kind: "changed",
        detail: describeChange(prev, step, before, after, language),
      });
    }
  }

  return { badges, rows };
}
