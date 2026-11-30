import "./editor-overlays.css";
import { useState, type KeyboardEvent } from "react";
import { markText, stepBranches, stepEntry, stepLabel, type Step } from "@daloy/engine";
import { AppMark } from "./AppMark";
import { useLanguage } from "./Language";
import { Popover, Sheet, usePhone } from "./Sheet";
import { ADDABLE, type AddableType, type Draft } from "./lib/graph";

type Point = { x: number; y: number };
type Category = "Apps" | "Flow" | "AI & data";

const CATEGORY_OF: Partial<Record<AddableType, Category>> = {
  email: "Apps",
  outlook: "Apps",
  sms: "Apps",
  slack: "Apps",
  teams: "Apps",
  telegram: "Apps",
  discord: "Apps",
  meta_reply: "Apps",
  whatsapp_reply: "Apps",
  sheets: "Apps",
  drive: "Apps",
  google_docs: "Apps",
  read_spreadsheet: "Apps",
  calendar: "Apps",
  airtable: "Apps",
  notion: "Apps",
  trello: "Apps",
  shopify_create_product: "Apps",
  shopify_update_product: "Apps",
  lalamove: "Apps",
  booking: "Apps",
  condition: "Flow",
  switch: "Flow",
  delay: "Flow",
  approval: "Flow",
  call_workflow: "Flow",
  http: "Flow",
  ai: "AI & data",
  transform: "AI & data",
  read_page: "AI & data",
  browser: "AI & data",
  invoice_pdf: "AI & data",
  assistant_read: "AI & data",
};

const CATEGORIES: readonly Category[] = ["Apps", "Flow", "AI & data"];

const SearchIcon = () => (
  <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </svg>
);

/** O3: Searchable, categorized step picker with Apps, Flow, and AI & data groups plus an Ask kymavo footer action. */
export function AddStepPopover({
  draft,
  after,
  on,
  at,
  onPick,
  onAskAi,
  onClose,
}: {
  draft: Draft;
  after?: Step;
  on?: string;
  at?: Point;
  onPick: (type: AddableType, on?: string) => void;
  onAskAi?: () => void;
  onClose: () => void;
}) {
  const { t, language } = useLanguage();
  const phone = usePhone();
  const [query, setQuery] = useState("");
  const [branch, setBranch] = useState("");
  const branchLabels = after && on === undefined ? stepBranches(after) : undefined;
  const labels = branchLabels ?? (after && on === undefined && "onError" in after && after.onError === "failed_edge" ? (["failed"] as const) : undefined);

  const q = query.trim().toLowerCase();
  const found = ADDABLE.filter((kind) => {
    if (!q) return true;
    const e = stepEntry(kind);
    const hay = `${stepLabel(kind, language)} ${e.action[language]} ${e.app?.[language] ?? ""} ${e.description[language]} ${kind}`.toLowerCase();
    return hay.includes(q);
  });

  const grouped = CATEGORIES.map((cat) => ({
    cat,
    items: found.filter((kind) => (CATEGORY_OF[kind] ?? "Flow") === cat),
  })).filter((g) => g.items.length > 0);

  const where = after ? t("after {id}", { id: after.id }) : t(draft.steps.length ? "at the start" : "as the first step");
  const go = (kind: AddableType) => onPick(kind, labels && branch ? branch : undefined);

  const arrows = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>("input[type=search], .e5-add-item")];
    const next = items.indexOf(document.activeElement as HTMLElement) + (e.key === "ArrowDown" ? 1 : -1);
    if (next < 0 || next >= items.length) return;
    e.preventDefault();
    items[next]!.focus();
  };

  const title = t("Add a step {where}", { where });
  const body = (
    <div className="e5-add-wrap" onKeyDown={arrows}>
      <div className="e5-search-box">
        <span className="e5-search-icon">
          <SearchIcon />
        </span>
        <input
          type="search"
          autoFocus
          aria-label={t("Search steps")}
          placeholder={t("Find an app or action")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            const first = grouped[0]?.items[0] ?? found[0];
            if (e.key === "Enter" && first) go(first);
          }}
        />
      </div>
      {labels && (
        <select aria-label={t("Branch")} value={branch} onChange={(e) => setBranch(e.target.value)}>
          <option value="">{t(branchLabels ? "next free branch" : "next step (default)")}</option>
          {labels.map((b) => (
            <option key={b} value={b}>
              {t("on {branch}", { branch: t(b) })}
            </option>
          ))}
        </select>
      )}
      <div className="e5-add-groups">
        {grouped.map((g) => (
          <section key={g.cat} className="e5-add-group" aria-label={t(g.cat)}>
            <h3 className="e5-add-group-title">{t(g.cat)}</h3>
            <ul className="e5-add-items">
              {g.items.map((kind) => {
                const entry = stepEntry(kind);
                const meta = entry.app ? entry.app[language] : entry.description[language];
                return (
                  <li key={kind}>
                    <button type="button" className="e5-add-item" data-type={kind} onClick={() => go(kind)}>
                      <AppMark decorative mark={entry.mark} name={markText(entry, language)} size={22} />
                      <span className="e5-add-item-name">{entry.action[language]}</span>
                      <span className="e5-add-item-meta">{meta}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {found.length === 0 && <p className="muted">{t("No step matches that.")}</p>}
      </div>
      {onAskAi && (
        <div className="e5-add-footer">
          <span>{t("Not sure?")}</span>
          <button
            type="button"
            className="e5-add-ai-btn"
            onClick={() => {
              onClose();
              onAskAi();
            }}
          >
            {t("Describe it to Ask kymavo")}
          </button>
        </div>
      )}
    </div>
  );

  return phone || !at ? (
    <Sheet title={title} onClose={onClose}>
      {body}
    </Sheet>
  ) : (
    <Popover title={title} hideTitle at={at} className="e5-add-popover" onClose={onClose}>
      {body}
    </Popover>
  );
}
