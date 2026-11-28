import "./rare-ui.css";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { RunSummary } from "./api";
import { useLanguage } from "./Language";

export type ActivityLevel = 0 | 1 | 2 | 3 | 4;

export type ActivityDay = {
  date: string;
  count: number;
  ok: number;
  failed: number;
  level: ActivityLevel;
};

export type ActivityWorkflowItem = {
  id: string;
  name: string;
  runsToday: number;
};

const DEFAULT_WEEKS = 30;
const MIN_CELL = 13;
const MAX_CELL = 19;
const MIN_LABEL_WEEKS = 3;
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LEVELS: ActivityLevel[] = [0, 1, 2, 3, 4];

function computeGridLayout(width: number, maxWeeks: number): { cols: number; cellSize: number; gap: number } {
  const safeW = Math.max(200, width);
  const gap = safeW >= 500 ? 4 : 3;
  const maxFitCols = Math.max(8, Math.floor((safeW + gap) / (MIN_CELL + gap)));
  const cols = Math.min(maxWeeks, maxFitCols);
  const idealCell = Math.floor((safeW + gap) / cols) - gap;
  const cellSize = Math.max(MIN_CELL, Math.min(MAX_CELL, idealCell));
  return { cols, cellSize, gap };
}

function localDayKey(dt: Date): string {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Builds a Sunday-aligned heatmap series from real workspace runs. */
export function buildActivityCalendar(
  runs: RunSummary[],
  weeks = DEFAULT_WEEKS,
  nowMs = Date.now(),
): ActivityDay[] {
  const today = new Date(nowMs);
  today.setHours(0, 0, 0, 0);
  const start = new Date(today);
  start.setDate(start.getDate() - today.getDay() - (Math.max(1, weeks) - 1) * 7);

  const byDate = new Map<string, { count: number; ok: number; failed: number }>();
  const days: ActivityDay[] = [];
  const totalDays = Math.max(1, weeks) * 7;

  for (let i = 0; i < totalDays; i++) {
    const dt = new Date(start);
    dt.setDate(start.getDate() + i);
    const key = localDayKey(dt);
    const bucket = { count: 0, ok: 0, failed: 0 };
    byDate.set(key, bucket);
    days.push({ date: key, count: 0, ok: 0, failed: 0, level: 0 });
  }

  for (const run of runs) {
    const dt = new Date(run.createdAt);
    if (Number.isNaN(dt.getTime())) continue;
    const key = localDayKey(dt);
    const bucket = byDate.get(key);
    if (!bucket) continue;
    bucket.count += 1;
    if (run.state === "failed" || run.deliveryFailed) bucket.failed += 1;
    else bucket.ok += 1;
  }

  let maxCount = 0;
  for (const day of days) {
    const bucket = byDate.get(day.date)!;
    day.count = bucket.count;
    day.ok = bucket.ok;
    day.failed = bucket.failed;
    if (bucket.count > maxCount) maxCount = bucket.count;
  }

  if (maxCount > 0) {
    for (const day of days) {
      if (day.count <= 0) day.level = 0;
      else day.level = Math.min(4, Math.max(1, Math.ceil((day.count / maxCount) * 4))) as ActivityLevel;
    }
  }

  return days;
}

function toWeeks(days: ActivityDay[]): ActivityDay[][] {
  const weeks: ActivityDay[][] = [];
  for (let i = 0; i < days.length; i += 7) {
    weeks.push(days.slice(i, i + 7));
  }
  return weeks;
}

function monthLabels(weeks: ActivityDay[][], locale: string): (string | null)[] {
  const intlLocale = locale === "tl" ? "fil-PH" : "en-US";
  const labels: (string | null)[] = weeks.map(() => null);
  const monthAt = (index: number) => weeks[index]?.[0]?.date.slice(0, 7);
  let start = 0;

  for (let i = 1; i <= weeks.length; i++) {
    if (i < weeks.length && monthAt(i) === monthAt(start)) continue;
    if (i - start >= MIN_LABEL_WEEKS) {
      const m = Number(weeks[start]?.[0]?.date.slice(5, 7) ?? 1) - 1;
      try {
        labels[start] = new Intl.DateTimeFormat(intlLocale, { month: "short" }).format(new Date(2026, m, 1));
      } catch {
        labels[start] = MONTH_NAMES[m] ?? null;
      }
    }
    start = i;
  }

  return labels;
}

function formatDayTip(day: ActivityDay, locale: string): string {
  try {
    const dt = new Date(`${day.date}T12:00:00`);
    return new Intl.DateTimeFormat(locale === "tl" ? "fil-PH" : "en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(dt);
  } catch {
    return day.date;
  }
}

function Tooltip({
  day,
  x,
  y,
  locale,
  t,
}: {
  day: ActivityDay;
  x: number;
  y: number;
  locale: string;
  t: (s: string, values?: Record<string, string | number>) => string;
}) {
  const tipRef = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState(x);

  useLayoutEffect(() => {
    if (typeof window === "undefined") return;
    const half = (tipRef.current?.offsetWidth ?? 120) / 2;
    const margin = 10 + half;
    setLeft(Math.min(Math.max(x, margin), window.innerWidth - margin));
  }, [x, day.date]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div ref={tipRef} role="tooltip" className="rare-gh-tip" style={{ left, top: y }}>
      {t("{count} runs on {date}", { count: day.count, date: formatDayTip(day, locale) })}
    </div>,
    document.body,
  );
}

/** RareUI-inspired square-cell contribution heatmap dynamically scaled to fill its container without stretching. */
export function GitHubActivity({
  runs,
  running,
  owner,
  weeks = DEFAULT_WEEKS,
}: {
  runs: RunSummary[];
  running: ActivityWorkflowItem[];
  owner: boolean;
  weeks?: number;
}) {
  const { t, language } = useLanguage();
  const uid = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState(() => ({ cols: Math.min(weeks, 26), cellSize: 16, gap: 4 }));
  const [trayOpen, setTrayOpen] = useState(false);
  const [hovered, setHovered] = useState<{ day: ActivityDay; x: number; y: number } | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      if (el.clientWidth > 0) setLayout(computeGridLayout(el.clientWidth, weeks));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [weeks]);

  const calendar = useMemo(() => buildActivityCalendar(runs, weeks), [runs, weeks]);
  const allWeeks = useMemo(() => toWeeks(calendar), [calendar]);
  const visibleWeeks = useMemo(() => allWeeks.slice(-Math.min(allWeeks.length, layout.cols)), [allWeeks, layout.cols]);
  const months = useMemo(() => monthLabels(visibleWeeks, language), [visibleWeeks, language]);
  const totalRuns = useMemo(() => calendar.reduce((sum, d) => sum + d.count, 0), [calendar]);

  const previewRunners = running.slice(0, 3);
  const hasRunning = running.length > 0;

  return (
    <div data-slot="github-activity" className={`rare-gh${hasRunning ? "" : " is-empty-tray"}`}>
      <div className="rare-gh-summary">
        <span className="tnum">
          <strong>{totalRuns}</strong> {t("recent runs tracked")}
        </span>
        <span className="rare-gh-legend" aria-hidden="true">
          <span>{t("Less")}</span>
          {LEVELS.map((lv) => (
            <i key={lv} className="rare-gh-legend-cell" data-level={lv} />
          ))}
          <span>{t("More")}</span>
        </span>
      </div>

      <div ref={wrapRef} className="rare-gh-grid-wrap" role="group" aria-label={t("Automation activity heatmap")}>
        <div className="rare-gh-months" aria-hidden="true" style={{ gap: layout.gap }}>
          {months.map((label, i) => (
            <div key={i} className="rare-gh-month-slot" style={{ width: layout.cellSize }}>
              {label && <span>{label}</span>}
            </div>
          ))}
        </div>

        <div className="rare-gh-weeks" style={{ gap: layout.gap }} onPointerLeave={() => setHovered(null)}>
          {visibleWeeks.map((week, wIdx) => (
            <div key={wIdx} className="rare-gh-week" style={{ gap: layout.gap }}>
              {week.map((day) => (
                <button
                  key={day.date}
                  type="button"
                  className="rare-gh-cell"
                  data-level={day.level}
                  style={{ width: layout.cellSize, height: layout.cellSize }}
                  aria-label={t("{count} runs on {date}", { count: day.count, date: formatDayTip(day, language) })}
                  onPointerEnter={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setHovered({ day, x: rect.left + rect.width / 2, y: rect.top });
                  }}
                  onFocus={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setHovered({ day, x: rect.left + rect.width / 2, y: rect.top });
                  }}
                  onBlur={() => setHovered(null)}
                />
              ))}
            </div>
          ))}
        </div>
      </div>

      {hovered && <Tooltip day={hovered.day} x={hovered.x} y={hovered.y} locale={language} t={t} />}

      {!hasRunning ? (
        <p className="hm-running-empty act-muted">
          {t("No automations are turned on yet.")}{" "}
          {owner && <a href="#/new">{t("Turn one on")}</a>}
        </p>
      ) : (
        <div className="rare-gh-tray" id={`${uid}-tray`} data-open={trayOpen ? "true" : "false"}>
          <div className="rare-gh-tray-head">
            <span className="rare-gh-tray-title">
              {t("Running automations ({count})", { count: running.length })}
            </span>
            <div className="rare-gh-tray-right">
              {!trayOpen && (
                <span className="rare-gh-avatars" aria-hidden="true">
                  {previewRunners.map((item) => (
                    <span key={item.id} className="rare-gh-avatar" title={item.name}>
                      {item.name.trim().charAt(0) || "A"}
                    </span>
                  ))}
                </span>
              )}
              <button
                type="button"
                className="rare-gh-toggle"
                aria-expanded={trayOpen}
                aria-controls={`${uid}-tray`}
                aria-label={trayOpen ? t("Hide running automations") : t("Show running automations")}
                onClick={() => setTrayOpen((was) => !was)}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m18 15-6-6-6 6" />
                </svg>
              </button>
            </div>
          </div>

          {trayOpen && (
            <ul className="rare-gh-tray-list" aria-label={t("Running automations")}>
              {running.map((item) => (
                <li key={item.id}>
                  <a className="rare-gh-tray-row" href={`#/w/${item.id}`}>
                    <span className="rare-gh-avatar" aria-hidden="true">
                      {item.name.trim().charAt(0) || "A"}
                    </span>
                    <span className="rare-gh-tray-name">{item.name}</span>
                    <span className="rare-gh-tray-count">{t("{count} today", { count: item.runsToday })}</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
