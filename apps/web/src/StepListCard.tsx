import "./editor-overlays.css";
import { destination, markText, stepEntry, stepLabel, triggerEntry, triggerLabel, type Trigger } from "@daloy/engine";
import { AppMark } from "./AppMark";
import { useLanguage } from "./Language";
import type { Language } from "./lib/locale";
import { canMove, type Draft } from "./lib/graph";

type Point = { x: number; y: number };

function triggerSummary(trigger: Trigger, language: Language): string {
  if (trigger.type === "form") {
    const names = trigger.config.fields.map((f) => f.label).filter(Boolean);
    if (names.length > 0) return names.join(", ");
  }
  if (trigger.type === "sub_workflow") {
    const names = (trigger.config.fields ?? []).map((f) => f.label).filter(Boolean);
    if (names.length > 0) return names.join(", ");
  }
  return triggerEntry(trigger.type).description[language];
}

/** Frame 24: centered bordered List view card with trigger row, numbered step rows, branch pills, move controls, and bottom add button. */
export function StepListCard({
  draft,
  selected,
  onSelect,
  onMove,
  chosen,
  onAddAtEnd,
}: {
  draft: Draft;
  selected: string | null;
  onSelect: (id: string) => void;
  onMove: (id: string, dir: "up" | "down") => void;
  chosen: ReadonlyMap<string, string>;
  onAddAtEnd?: (at: Point) => void;
}) {
  const { t, language } = useLanguage();
  const tEntry = triggerEntry(draft.trigger.type);
  const tLabel = triggerLabel(draft.trigger.type, language);

  return (
    <div className="e5-list-card">
      <ol className="e5-list" aria-label={t("Steps")}>
        <li className="e5-list-row" data-selected={selected === "trigger" || undefined}>
          <button
            type="button"
            className="e5-list-pick"
            aria-label={t("Trigger: {type}", { type: tLabel })}
            aria-pressed={selected === "trigger"}
            onClick={() => onSelect("trigger")}
          >
            <span className="e5-list-slot is-when">{t("When")}</span>
            <span className="e5-list-icon" data-tint aria-hidden="true">
              <AppMark decorative mark={tEntry.mark} name={markText(tEntry, language)} size={20} />
            </span>
            <span className="e5-list-body">
              <span className="e5-list-title">{tLabel}</span>
              <span className="e5-list-sub">{triggerSummary(draft.trigger, language)}</span>
            </span>
          </button>
        </li>
        {draft.steps.map((s, i) => {
          const entry = stepEntry(s.type);
          const into = draft.edges.filter((e) => e.to === s.id && e.on);
          return (
            <li
              key={s.id}
              className="e5-list-row"
              data-selected={selected === s.id || undefined}
              data-off={s.disabled || undefined}
            >
              <button
                type="button"
                className="e5-list-pick"
                aria-pressed={selected === s.id}
                onClick={() => onSelect(s.id)}
              >
                <span className="e5-list-slot">{i + 1}</span>
                <span className="e5-list-icon" aria-hidden="true">
                  <AppMark decorative mark={entry.mark} name={markText(entry, language)} size={20} />
                </span>
                <span className="e5-list-body">
                  <span className="e5-list-title-row">
                    <span className="e5-list-title">{stepLabel(s.type, language)}</span>
                    <span className="e5-sr-only"> ({s.id})</span>
                    {s.disabled && <span className="e5-list-off">{t("Turned off")}</span>}
                  </span>
                  <span className="e5-list-sub">
                    {destination(s, { language, trigger: draft.trigger, steps: draft.steps, chosen: chosen.get(s.id) })}
                  </span>
                  {s.note && <span className="e5-list-note">{s.note}</span>}
                  {into.length > 0 && (
                    <span className="e5-list-badges">
                      {into.map((e) => {
                        const fromStep = draft.steps.find((x) => x.id === e.from);
                        return (
                          <span key={`${e.from}:${e.on}`} className="a7-branch" data-branch={e.on}>
                            {t("{from} on {branch}", {
                              from: fromStep ? stepLabel(fromStep.type, language) : e.from,
                              branch: t(e.on!),
                            })}
                          </span>
                        );
                      })}
                    </span>
                  )}
                </span>
              </button>
              <span className="e5-list-move">
                {(["up", "down"] as const).map((dir) => (
                  <button
                    key={dir}
                    type="button"
                    data-move={`${s.id}:${dir}`}
                    disabled={!canMove(draft, s.id, dir)}
                    aria-label={t(dir === "up" ? "Move {id} up" : "Move {id} down", { id: s.id })}
                    onClick={() => onMove(s.id, dir)}
                  >
                    <span aria-hidden="true">{dir === "up" ? "↑" : "↓"}</span>
                  </button>
                ))}
              </span>
            </li>
          );
        })}
      </ol>
      {onAddAtEnd && (
        <div className="e5-list-add-row">
          <button
            type="button"
            className="e5-list-add-btn"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              onAddAtEnd({ x: r.left, y: r.bottom });
            }}
          >
            <span aria-hidden="true">+</span>
            {t("Add a step at the end")}
          </button>
        </div>
      )}
    </div>
  );
}
