import "./editor.css";
import "./editor-overlays.css";
import { useLanguage } from "./Language";
import { canSendAlone, definitionSchema, destination, formatDuration, markText, stepBranches, stepEntry, stepLabel, STEP_NOTE_MAX, triggerEntry, triggerLabel, type FormField, type ReadinessReport, type Step, type StepErrorPolicy, type Trigger } from "@daloy/engine";
import { OUTSIDE_STEPS } from "@daloy/engine";
import { AppMark } from "./AppMark";
import { motion, useReducedMotion } from "motion/react";
import { Background, Panel, ReactFlow, type NodeChange } from "@xyflow/react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { FormEmbed } from "./FormEmbed";
import { shareable, ShareSheet } from "./SharePanel";
import { api, checkWorkflowReadiness, FINISHED, type Run, type RunSummary, type Version, type Workflow } from "./api";
import { DropLine, editorEdgeTypes, editorNodeTypes, FlowAutoFit, flowAriaLabels, ZoomBar } from "./FlowCanvas";
import { StepAttempt, useRun } from "./Runs";
import { ADDABLE, addStep, blankDraft, canMove, connectSteps, duplicateStep, moveStep, readCopiedStep, removeStep, setDisabled, toFlow, type AddableType, type ConnectError, type Draft } from "./lib/graph";
import { record, redo, startHistory, undo } from "./lib/history";
import { ConfirmSheet, Popover, Sheet, useMedia, usePhone } from "./Sheet";
import { chosenFor, insertables, nextPaths, upstreamIds, openExits, setupLeft, unconnectedNodes, type ConnInfo } from "./lib/editor";
import { isLiveRunFinished, LIVE_RUN_EVENT, type LiveRunChange } from "./lib/live-runs";
import { runFlow } from "./lib/run-flow";
import { PillTabs } from "./motion-brew";
import { pushToast } from "./Toast";
import { DocTemplatePicker } from "./DocTemplatePicker";
import { BrowserActions } from "./BrowserActions";
import { SwitchCases } from "./SwitchCases";
import { SchemaForm, type JsonSchema } from "./SchemaForm";
import { EmailSource } from "./EmailSource";
import { GoogleTriggerSettings } from "./GoogleTriggerSettings";
import { MailboxTriggerSettings } from "./MailboxTriggerSettings";
import { RecordTriggerSettings } from "./RecordTriggerSettings";
import { ExplainDrawer, TestRunDrawer, TurnOnSheet } from "./Guide";
import { StepListCard } from "./StepListCard";
import { AddStepPopover } from "./AddStepPopover";
import { MonitorTriggerSettings } from "./MonitorTriggerSettings";
import { testState, type SampleResult } from "./lib/guide";
import { parseSample, resolveTemplatePreview, variableGroups, type TemplateContext } from "./lib/variables";
import { TemplateField } from "./TemplateField";
import { VariablePicker } from "./VariablePicker";
import { AskKymavoDrawer, AskKymavoPill } from "./AiDraft";

const explainedKey = (id: string) => `daloy.explained.${id}`;
const wasExplained = (id: string) => {
  try {
    return localStorage.getItem(explainedKey(id)) === "1";
  } catch {
    return false; // storage can be blocked; the dialog then shows again, which is harmless
  }
};

type Point = { x: number; y: number };
/** Where a menu opens: the bottom left of the control that opened it. */
const below = (el: Element): Point => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.bottom };
};
type MenuIcon =
  | "explain"
  | "share"
  | "versions"
  | "save"
  | "rename"
  | "pause"
  | "resume"
  | "delete"
  | "play"
  | "add"
  | "up"
  | "down"
  | "duplicate"
  | "copy"
  | "connect"
  | "disable"
  | "enable"
  | "paste"
  | "fit";
type MenuItem = { label: string; subtitle?: string; icon?: MenuIcon; keys?: string; danger?: boolean; dividerBefore?: boolean; run: () => void };

/** Why connectSteps refused, in words. The panel's Connect to and a drag on the canvas say the same. */
function connectReason(e: ConnectError, t: (source: string, values?: Record<string, string | number>) => string) {
  if (e.id === "self") return t("A step cannot lead to itself.");
  if (e.id === "loop") return t("{to} already leads to {from}, so this would make a loop.", { to: e.to, from: e.from });
  if (e.id === "orphan") return t("{step} would have no way in. Connect it from another step first, or delete it.", { step: e.step });
  return t("Pick one of this step's branches.");
}

const PANEL_STEPS_FIT = { maxZoom: 1, minZoom: 0.25, padding: { top: "36px", right: "24px", bottom: "84px", left: "24px" } } as const;

type Catalog = { schemas: Record<string, JsonSchema>; branches: Record<string, string[]>; sms?: boolean };
type Loaded = Workflow & { trigger: { id: string; type: string; webhookPath: string | null; legacySignatureAt?: string | null } | null; live: Version | null; latest: Version | null };

// Tomorrow at 10:00 in the field's own zone, which is on any slot grid that divides the hours evenly.
const tomorrowAtTen = () => `${new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)}T10:00`;

function samplePayload(trigger: Trigger, resourceId = "a resource id from the Resources page", variant = 0): string {
  const person = variant % 2 === 1 ? { name: "Marco Santos", email: "marco@example.com", phone: "+639189876543" } : { name: "Ana Reyes", email: "ana@example.com", phone: "+639171234567" };
  if (trigger.type === "email") return JSON.stringify({ from: person.email, replyTo: person.email, to: ["inquiries@example.com"], subject: "Website inquiry", text: "I would like a quote.", messageId: `sample-inquiry-${variant}@example.com`, receivedAt: new Date().toISOString() }, null, 2);
  if (trigger.type === "meta_dm") return JSON.stringify({ channel: trigger.config.channel === "instagram" ? "instagram" : "messenger", senderId: "1234567890", messageId: `m_sample_${variant + 1}`, text: "Here is my GCash receipt.", timestamp: new Date().toISOString(), image: [] }, null, 2);
  if (trigger.type === "whatsapp_message") return JSON.stringify({ channel: "whatsapp", senderId: person.phone.replace("+", ""), senderName: person.name, messageId: `wamid.sample_${variant + 1}`, text: "Here is my GCash receipt.", timestamp: new Date().toISOString(), image: [] }, null, 2);
  if (trigger.type === "telegram_message") return JSON.stringify({ chatId: "123456789", chatType: "private", fromId: "123456789", fromName: person.name, username: person.name.toLowerCase().replace(/\s+/g, ""), messageId: 42 + variant, updateId: 1001 + variant, date: "2026-11-23T09:15:00.000Z", text: "What's on my schedule today?", fileRefused: false, conversation: { id: "sample", channel: "telegram", turn: 1, fields: {}, history: "user: What's on my schedule today?" } }, null, 2);
  if (trigger.type === "shopify_order") return JSON.stringify({ order_id: "820982911946154508", order_number: `#100${variant + 1}`, customer_name: person.name, customer_email: person.email, customer_phone: person.phone, total: "1250.50", currency: "PHP", financial_status: "pending", created_at: new Date().toISOString(), shop: "your-shop.myshopify.com", item_count: 2, items: "2 x Tote bag [TOTE-BLU]", line_items: [{ title: "Tote bag", variant_title: "", quantity: 2, price: "625.25", sku: "TOTE-BLU" }] }, null, 2);
  if (trigger.type === "booking_event") return JSON.stringify({ event: trigger.config.events[0] ?? "created", bookingId: "sample-booking-id", reference: `BK-100${variant + 1}`, resourceId, resourceName: "Sample room", start: `${tomorrowAtTen()}:00+08:00`, end: `${tomorrowAtTen().slice(0, 10)}T11:00:00+08:00`, minutes: 60, timezone: "Asia/Manila", status: "active", version: 1, mode: "slot" }, null, 2);
  if (trigger.type === "sheets_row") return JSON.stringify({ spreadsheetId: "sample-sheet", tab: trigger.config.tab, rowNumber: 2 + variant, values: [person.name, "Ube jam"], cells: { name: person.name, item: "Ube jam" } }, null, 2);
  if (trigger.type === "calendar_event") return JSON.stringify({ calendarId: "sample-calendar", event: trigger.config.on, eventId: "sample-event", title: `${person.name}, haircut`, description: "", location: "Main branch", start: `${tomorrowAtTen()}:00+08:00`, end: `${tomorrowAtTen().slice(0, 10)}T11:00:00+08:00`, link: "" }, null, 2);
  if (trigger.type === "drive_file") return JSON.stringify({ folderId: "sample-folder", fileId: "sample-file", name: "receipt.pdf", mimeType: "application/pdf", size: 120000, createdTime: new Date().toISOString(), link: "", file: [] }, null, 2);
  if (trigger.type === "gmail_message") return JSON.stringify({ from: person.email, replyTo: person.email, to: ["inquiries@example.com"], subject: "Order inquiry", text: "Hello, I would like a quote.", messageId: `<sample-gmail-${variant}@example.com>`, receivedAt: new Date().toISOString(), gmailMessageId: "sample-gmail-id", threadId: "sample-thread-id", labelIds: [trigger.config.label ?? "INBOX"] }, null, 2);
  if (trigger.type === "outlook_message") return JSON.stringify({ from: person.email, replyTo: person.email, to: ["inquiries@example.com"], subject: "Order inquiry", text: "Hello, I would like a quote.", messageId: `<sample-outlook-${variant}@example.com>`, receivedAt: new Date().toISOString(), outlookMessageId: "sample-outlook-id", folder: trigger.config.folder ?? "Inbox" }, null, 2);
  if (trigger.type === "airtable_record") return JSON.stringify({ baseId: "appSampleBase", tableId: "tblSampleTable", event: trigger.config.on, recordId: "recSampleRecord01", createdTime: new Date().toISOString(), fields: { Name: person.name, Status: "Pending" }, cells: { name: person.name, status: "Pending" }, ...(trigger.config.on === "status_changed" ? { statusField: trigger.config.statusField ?? "Status", status: "Approved", previousStatus: "Pending" } : {}) }, null, 2);
  if (trigger.type === "notion_page") return JSON.stringify({ databaseId: "sample-database", event: trigger.config.on, pageId: "sample-page", title: `${person.name} order`, url: "https://www.notion.so/sample-page", createdTime: new Date().toISOString(), lastEditedTime: new Date().toISOString(), fields: { Name: `${person.name} order`, Status: "Pending" }, cells: { name: `${person.name} order`, status: "Pending" }, ...(trigger.config.on === "status_changed" ? { statusProperty: trigger.config.statusProperty ?? "Status", status: "Done", previousStatus: "Pending" } : {}) }, null, 2);
  if (trigger.type === "trello_card") return JSON.stringify({ listId: "sample-list", listName: "To do", boardId: "sample-board", event: trigger.config.on, cardId: "sample-card", name: `Prepare order 100${variant + 1}`, desc: "2 x Ube jam", url: "https://trello.com/c/sample", shortUrl: "https://trello.com/c/sample", ...(trigger.config.on === "moved_to_list" ? { previousListId: "sample-prev-list", previousListName: "Inbox" } : {}) }, null, 2);
  if (trigger.type === "payment_event") return JSON.stringify({ event: trigger.config.events[0] ?? "confirmed", dueId: "sample-due-id", reference: `ORD-100${variant + 1}`, kind: "deposit", status: trigger.config.events[0] ?? "confirmed", amountCentavos: 35000, amountPesos: "350.00" }, null, 2);
  if (trigger.type === "page_changed") {
    return trigger.config.mode === "feed"
      ? JSON.stringify({ url: trigger.config.url, feedTitle: "Shop updates", itemId: "https://example.com/posts/1", title: "Sample update", link: "https://example.com/posts/1", summary: "Summary text", published: "2026-01-15T09:00:00Z", author: person.name, checkedAt: "2026-01-15T09:05:00Z" }, null, 2)
      : JSON.stringify({ url: trigger.config.url, title: "Sample page", text: "Current page text", value: "PHP 55.00", previous: "PHP 52.00", hash: "abc123", previousHash: "def456", checkedAt: "2026-01-15T09:05:00Z" }, null, 2);
  }
  if (trigger.type === "slack_message") return JSON.stringify({ eventId: "Ev012345", teamId: "T012345", channelId: trigger.config.channelId ?? "C012345", userId: "U012345", text: "Hello team", ts: "1730000000.000100", threadTs: null, receivedAt: "2026-01-15T09:00:00Z" }, null, 2);
  if (trigger.type === "teams_message") return JSON.stringify({ messageId: "msg-1001", channelId: "19:general", channelName: "General", teamId: "team-1", senderId: "user-1", senderName: person.name, text: "<at>kymavo</at> Hello team", cleanText: "Hello team", timestamp: "2026-01-15T09:00:00Z" }, null, 2);
  if (trigger.type === "discord_message") return JSON.stringify({ interactionId: "1234567890", channelId: trigger.config.channelId ?? "987654321", guildId: "111222333", userId: "444555666", username: "ana", commandName: trigger.config.commandName ?? "status", text: "Hello from Discord", options: {}, receivedAt: "2026-01-15T09:00:00Z" }, null, 2);
  const fields = trigger.type === "form" ? trigger.config.fields : trigger.type === "sub_workflow" ? (trigger.config.fields ?? []) : null;
  if (!fields || fields.length === 0) return "{}";
  // File fields are left out: a test run takes no files, and the server drops a value sent for one.
  const sample = Object.fromEntries(
    fields.filter((f) => f.type !== "file").map((f) => [
      f.name,
      f.type === "number"
        ? 1 + variant
        : f.type === "email"
          ? person.email
          : f.type === "datetime"
            ? tomorrowAtTen()
            : f.type === "resource"
              ? resourceId
              : /(phone|mobile|whatsapp)/i.test(`${f.name} ${f.label}`)
                ? person.phone
                : /(name)/i.test(`${f.name} ${f.label}`)
                  ? person.name
                  : `Sample ${f.label.toLowerCase()}`,
    ]),
  );
  return JSON.stringify(sample, null, 2);
}

// SchemaForm cannot render arrays, so the AI step's files are chosen with checkboxes below it.
const withoutFiles = (schema: JsonSchema): JsonSchema => ({ ...schema, properties: Object.fromEntries(Object.entries(schema.properties ?? {}).filter(([k]) => k !== "files")) });
// The template of a Make a document step is chosen with the Google Picker below the form, not typed.
const withoutTemplate = (schema: JsonSchema): JsonSchema => ({ ...schema, properties: Object.fromEntries(Object.entries(schema.properties ?? {}).filter(([k]) => k !== "templateId" && k !== "templateName")) });
// A browser step's actions are a list, edited with BrowserActions below the form.
const withoutActions = (schema: JsonSchema): JsonSchema => ({ ...schema, properties: Object.fromEntries(Object.entries(schema.properties ?? {}).filter(([k]) => k !== "actions")) });
// A switch step's cases are a list of objects, edited with SwitchCases below the form.
const withoutCases = (schema: JsonSchema): JsonSchema => ({ ...schema, properties: Object.fromEntries(Object.entries(schema.properties ?? {}).filter(([k]) => k !== "cases")) });
const TRANSFORM_VISIBLE: Record<string, readonly string[]> = {
  format_date: ["op", "value", "timezone", "format"],
  split: ["op", "value", "separator"],
  pick: ["op", "fields"],
};
const transformSchema = (schema: JsonSchema, op: string): JsonSchema => {
  const keep = new Set(TRANSFORM_VISIBLE[op] ?? ["op", "value"]);
  return { ...schema, properties: Object.fromEntries(Object.entries(schema.properties ?? {}).filter(([k]) => keep.has(k))) };
};

export function Editor({ id, from }: { id: string; from?: string }) {
  const { t, language } = useLanguage();
  const [wf, setWf] = useState<Loaded | null>(null);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  // Every edit goes through the history, so undo and redo restore exact drafts. Loading a draft starts a fresh history.
  const [history, setHistory] = useState(() => startHistory<Draft>(blankDraft()));
  const draft = history.present;
  const setDraft = (d: Draft) => setHistory(startHistory(d));
  const [dirty, setDirty] = useState(false);
  // What the last move, undo or redo did, in words, next to the undo buttons.
  const [note, setNote] = useState("");
  // The add menu: where it inserts (a step id and branch, or neither for the start of the flow), and where it opens on a wide screen.
  const [menu, setMenu] = useState<{ after?: string; on?: string; at?: Point } | null>(null);
  // The right-click menu (U2): its items and where it opens.
  const [context, setContext] = useState<{ label: string; at: Point; items: MenuItem[] } | null>(null);
  // The last copied step, so paste works when the system clipboard is refused or holds something else.
  const [clip, setClip] = useState<{ type: AddableType; config: Step["config"]; note?: string } | null>(null);
  // Connect mode from the right-click menu: the next step clicked becomes where this path leads.
  const [connecting, setConnecting] = useState<{ from: string; on?: string } | null>(null);
  // The step whose line in the test result to scroll to once "Test this step" has a result.
  const [testFocus, setTestFocus] = useState<string | null>(null);
  const fitRef = useRef<(() => void) | null>(null);
  const phone = usePhone();
  // At 1000px and up the panel sits beside the canvas and can fold; below that it sits under it.
  const wide = useMedia("(min-width: 1000px)");
  const [selected, setSelected] = useState<string | null>(null);
  const [firstResource, setFirstResource] = useState<string | undefined>();
  const [readiness, setReadiness] = useState<ReadinessReport | null>(null);
  const [readinessTick, setReadinessTick] = useState(0);
  const [measured, setMeasured] = useState<Record<string, { width: number; height: number }>>({});
  const [message, setMessage] = useState<{ kind: "error" | "ok"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [payload, setPayload] = useState("{}");
  const [runId, setRunId] = useState<string | null>(null);
  const { run } = useRun(runId);
  const [liveRuns, setLiveRuns] = useState<RunSummary[]>([]);
  // null until GET /settings/connections answers; a refused or failed read leaves it null and hides the setup banner.
  const [connected, setConnected] = useState<ReadonlySet<string> | null>(null);
  const [conns, setConns] = useState<ConnInfo[]>([]);
  // True until GET /settings/email answers, so a node never flashes "Connect Gmail" while the answer is on its way.
  const [mailReady, setMailReady] = useState(true);
  // Diagram first, as in the Console Blocks mock (decision 0164); phones open in List, where the canvas is cramped.
  const [view, setView] = useState<"diagram" | "list">(() => (phone ? "list" : "diagram"));
  // R2b: the last test run and the draft it ran on, the dialogs, and whether the owner has read "Explain this flow".
  const [sample, setSample] = useState<SampleResult | null>(null);
  const { run: sampleRun } = useRun(sample?.runId ?? null);
  const [showExplain, setShowExplain] = useState(false);
  const [showTestRun, setShowTestRun] = useState(false);
  const [showRename, setShowRename] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [testMode, setTestMode] = useState<"mock" | "ai" | "live">("mock");
  const [testChoices, setTestChoices] = useState<Record<string, string>>({});
  const [fromRef, setFromRef] = useState<string | null>(null);
  const [sampleVariant, setSampleVariant] = useState(0);
  const [showShare, setShowShare] = useState(false);
  const [showTurnOn, setShowTurnOn] = useState(false);
  const [showMoreActions, setShowMoreActions] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [testedStepView, setTestedStepView] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiBadges, setAiBadges] = useState<Record<string, "new" | "changed">>({});

  const reload = async () => {
    const w = await api<Loaded>("GET", `/workflows/${id}`);
    setWf(w);
    return w;
  };
  useEffect(() => {
    void Promise.all([
      reload(),
      api<Catalog>("GET", "/step-schemas"),
      api<{ id: string; active: boolean }[]>("GET", "/resources").catch(() => null),
    ])
      .then(([w, c, r]) => {
        const d = (w.latest?.definition as Draft | undefined) ?? blankDraft();
        setDraft(d);
        const active = r ? r.filter((x) => x.active) : [];
        setFirstResource(active[0]?.id);
        setPayload(samplePayload(d.trigger, active[0]?.id));
        if (from) {
          void api<Run>("GET", `/runs/${from}`).then(
            (x) => {
              if (x.workflowId !== id) return;
              setPayload(JSON.stringify(x.triggerPayload ?? {}, null, 2));
              setFromRef(x.reference ?? x.id.slice(0, 8));
              setShowTestRun(true);
            },
            () => setMessage({ kind: "error", text: t("Couldn't load that run's data, so the sample data is the usual example.") }),
          );
        }
        setCatalog(c);
        // After guided setup, show the explanation once for a draft that is not live yet.
        if (w.setup && !w.live && d.steps.length > 0 && !wasExplained(id)) setShowExplain(true);
      })
      .catch((e: Error) => setMessage({ kind: "error", text: e.message }));
    api<{ connections: ConnInfo[] }>("GET", "/settings/connections").then(
      (r) => {
        setConns(r.connections);
        setConnected(new Set(r.connections.filter((c) => c.status === "active").map((c) => c.provider)));
      },
      () => setConnected(null),
    );
    api<{ sender: { status: string } | null; installationAllowed: boolean }>("GET", "/settings/email").then(
      (m) => setMailReady(m.sender?.status === "active" || m.installationAllowed),
      () => setMailReady(true),
    );
    const onFocus = () => setReadinessTick((n) => n + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [id]);
  useEffect(() => {
    if (!wf) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void checkWorkflowReadiness(draft, id).then(
        (report) => {
          if (!cancelled) setReadiness(report);
        },
        () => undefined,
      );
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [id, wf, draft, readinessTick, language]);
  const hasPublishedVersion = !!wf?.live;
  const isWorkflowPaused = !!wf?.pausedAt;
  useEffect(() => {
    if (!hasPublishedVersion) {
      setLiveRuns([]);
      return;
    }
    let cancelled = false;
    api<RunSummary[]>("GET", `/runs?workflowId=${id}&test=false&limit=5`).then(
      (rows) => {
        if (cancelled) return;
        setLiveRuns(rows);
        const newest = rows[0];
        if (newest && !isWorkflowPaused && !isLiveRunFinished(newest)) setRunId(newest.id);
      },
      () => undefined,
    );
    const onLiveRun = (e: Event) => {
      const detail = (e as CustomEvent<LiveRunChange>).detail;
      if (!detail?.run || detail.run.workflowId !== id) return;
      setLiveRuns((prev) => [detail.run, ...prev.filter((r) => r.id !== detail.run.id)].slice(0, 5));
      if (!isWorkflowPaused) setRunId(detail.run.id);
    };
    window.addEventListener(LIVE_RUN_EVENT, onLiveRun);
    return () => {
      cancelled = true;
      window.removeEventListener(LIVE_RUN_EVENT, onLiveRun);
    };
  }, [id, hasPublishedVersion, isWorkflowPaused]);

  const update = (next: Draft, key?: string) => {
    setHistory((h) => record(h, next, key));
    setDirty(true);
  };
  const stepHistory = (to: "undo" | "redo") => {
    const next = (to === "undo" ? undo : redo)(history);
    if (next === history) return;
    setHistory(next);
    setDirty(true);
    setNote(t(to === "undo" ? "Undid the last change." : "Redid the change."));
    // A selected step that the change removed has nothing left to show.
    if (selected && selected !== "trigger" && !next.present.steps.some((s) => s.id === selected)) setSelected(null);
  };
  // Shortcuts work outside text fields (those keep their own undo, copy and paste) and while no dialog is open: Ctrl+Z, Ctrl+Shift+Z
  // and Ctrl+Y (Cmd on a Mac), and from U2 Ctrl+D, Ctrl+C, Ctrl+V and Escape. `key` returns true when it used the key.
  const keys = useRef<{ history: typeof stepHistory; key?: (key: string) => boolean; paste?: (text: string) => void }>({ history: stepHistory });
  keys.current.history = stepHistory;
  useEffect(() => {
    const outside = (e: Event) => !document.querySelector("dialog[open]") && !(e.target instanceof Element && e.target.closest("input, textarea, select, [contenteditable='true']"));
    const on = (e: KeyboardEvent) => {
      if (e.altKey || !outside(e)) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && (key === "z" || key === "y")) {
        e.preventDefault();
        keys.current.history(key === "y" || e.shiftKey ? "redo" : "undo");
      } else if ((mod && !e.shiftKey && (key === "d" || key === "c")) || (!mod && key === "escape")) {
        if (keys.current.key?.(key)) e.preventDefault();
      }
    };
    // Ctrl+V arrives as a paste event, which carries the clipboard text without asking for permission.
    const onPaste = (e: ClipboardEvent) => {
      if (!outside(e) || !keys.current.paste) return;
      e.preventDefault();
      keys.current.paste(e.clipboardData?.getData("text/plain") ?? "");
    };
    addEventListener("keydown", on);
    addEventListener("paste", onPaste);
    return () => {
      removeEventListener("keydown", on);
      removeEventListener("paste", onPaste);
    };
  }, []);
  // "Test this step": once the new run reaches that step, bring its line in the result into view.
  useEffect(() => {
    if (!testFocus || !run || run.id !== runId || !run.steps.some((s) => s.stepId === testFocus)) return;
    const line = [...document.querySelectorAll<HTMLElement>(".a7-test .steps > li")].find((li) => new RegExp(`^\\S+ ${testFocus}(?![a-z0-9_])`).test(li.textContent ?? ""));
    line?.scrollIntoView({ block: "center" });
    setTestFocus(null);
  }, [run, runId, testFocus]);
  const flow = useMemo(() => toFlow(draft, selected, run ? runFlow(draft, run) : undefined, language, measured), [draft, selected, run, language, measured]);
  const apps = useMemo(() => (connected ? setupLeft(draft, connected) : []), [draft, connected]);
  const missingApp = new Map(apps.filter((a) => !a.connected).flatMap((a) => a.steps.map((s) => [s, a.label] as const)));
  const chosen = useMemo(() => chosenFor(draft, conns), [draft, conns]);
  const unconnected = useMemo(() => (connected ? unconnectedNodes(draft, connected, mailReady) : new Map<string, string>()), [draft, connected, mailReady]);
  const step = draft.steps.find((s) => s.id === selected);
  const shownRun = sample && sampleRun?.id === sample.runId ? sampleRun : null;
  const stepLabelsMap = useMemo(() => new Map(draft.steps.map((s) => [s.id, stepLabel(s.type, language)])), [draft.steps, language]);
  const triggerFields = draft.trigger.type === "form" || draft.trigger.type === "sub_workflow" ? (draft.trigger.config.fields ?? []) : undefined;
  const stepGroups = useMemo(
    () => (step ? variableGroups(insertables(draft, step.id), shownRun?.steps ?? [], parseSample(payload), upstreamIds(draft, step.id)) : []),
    [draft, step, shownRun, payload],
  );
  const templateContext = useMemo<TemplateContext>(
    () => ({
      groups: stepGroups,
      triggerType: draft.trigger.type,
      triggerFields,
      steps: draft.steps.map((s) => ({ id: s.id, label: stepLabel(s.type, language) })),
    }),
    [stepGroups, draft.trigger.type, triggerFields, draft.steps, language],
  );
  const tailId = [...draft.steps].reverse().find((s) => !draft.edges.some((e) => e.from === s.id))?.id;
  const nodes = flow.nodes.map((n) => ({
    ...n,
    ...(measured[n.id] && { measured: measured[n.id] }),
    data: {
      ...n.data,
      index: draft.steps.findIndex((s) => s.id === n.id) + 1,
      needsApp: unconnected.get(n.id),
      chosen: chosen.get(n.id),
      openExits: openExits(draft, n.id),
      hasConnectedOut: draft.edges.some((e) => e.from === n.id),
      showHint: !selected && (draft.steps.length === 0 ? n.id === "trigger" : n.id === tailId),
      aiBadge: aiBadges[n.id],
      onAdd: (on: string | undefined, at: Point) => setMenu(n.id === "trigger" ? { at } : { after: n.id, on, at }),
    },
  }));
  const pairTotals = new Map<string, number>();
  for (const e of flow.edges) {
    const key = `${e.source}->${e.target}`;
    pairTotals.set(key, (pairTotals.get(key) ?? 0) + 1);
  }
  const pairSeen = new Map<string, number>();
  // Every editor edge uses the square editor edge; it carries the branch so the pill can take its colour.
  const edges = flow.edges.map((e) => {
    const key = `${e.source}->${e.target}`;
    const pairIndex = pairSeen.get(key) ?? 0;
    pairSeen.set(key, pairIndex + 1);
    const pairCount = pairTotals.get(key) ?? 1;
    return {
      ...e,
      type: "editor",
      data: {
        ...e.data,
        on: e.sourceHandle ?? undefined,
        pairIndex,
        pairCount,
        insert: (at: Point) => setMenu(e.source === "trigger" ? { at } : { after: e.source, on: e.sourceHandle ?? undefined, at }),
      },
    };
  });

  const onNodesChange = (changes: NodeChange[]) => {
    for (const c of changes) {
      if (c.type === "dimensions" && c.dimensions) {
        const next = c.dimensions;
        setMeasured((m) => {
          const prev = m[c.id];
          if (prev && Math.abs(prev.width - next.width) < 1 && Math.abs(prev.height - next.height) < 1) return m;
          return { ...m, [c.id]: next };
        });
      }
      if (c.type === "select" && c.selected) {
        select(c.id);
      }
      if (c.type === "remove" && c.id !== "trigger") {
        update(removeStep(draft, c.id));
        setSelected(null);
      }
    }
  };

  const act = async (label: string, fn: () => Promise<string | void>) => {
    setBusy(true);
    setMessage(null);
    try {
      const text = await fn();
      if (text) setMessage({ kind: "ok", text });
    } catch (e) {
      setMessage({ kind: "error", text: t("{action} failed: {error}", { action: t(label), error: (e as Error).message }) });
    } finally {
      setBusy(false);
    }
  };
  const save = (publish: boolean) =>
    act(publish ? "Publish" : "Save", async () => {
      const v = await api<{ version: number }>("POST", `/workflows/${id}/versions`, { definition: draft, publish });
      setDirty(false);
      setAiBadges({});
      await reload();
      // Publishing and saving show a lower-right toast (decision 0164 / 0166) so feedback stays visible when no drawer is open.
      if (publish) pushToast({ message: t("Now live: {name}, version {version}.", { name: wf?.name ?? t("Automation"), version: v.version }), tone: "success" });
      else pushToast({ message: t("Saved as version {version}.", { version: v.version }), tone: "success" });
      return publish ? t("Version {version} is live.", { version: v.version }) : t("Saved as version {version}.", { version: v.version });
    });
  const parsedPayload = () => {
    try {
      return JSON.parse(payload) as unknown;
    } catch {
      throw new Error(t("the sample data is not valid JSON"));
    }
  };
  // liveStep: "Try this step for real" sends that one step and fakes the rest (decision 0110).
  const testRun = (modeArg: "mock" | "ai" | "live" = testMode, liveStep?: string, targetDraft: Draft = draft) =>
    act("Test run", async () => {
      const chosenOutcomes = Object.fromEntries(
        targetDraft.steps.flatMap((s) => (testChoices[s.id] && s.id !== liveStep ? [[s.id, JSON.parse(testChoices[s.id]!) as unknown]] : [])),
      );
      const r = await api<{ id: string; duplicate?: boolean; mode?: string }>("POST", `/workflows/${id}/test-runs`, {
        definition: targetDraft,
        payload: parsedPayload(),
        mode: modeArg,
        choices: modeArg === "live" ? {} : liveStep ? { ...chosenOutcomes, [liveStep]: { live: true } } : chosenOutcomes,
      });
      if (targetDraft === draft) setDirty(false);
      setRunId(r.id);
      setSample({ key: JSON.stringify(targetDraft), runId: r.id });
      await reload();
      // act() shows a returned string as the result message.
      if (r.duplicate) return t("This event key already ran, so nothing ran now. Showing the earlier {mode} test run; change the event id to test again.", { mode: t({ mock: "mocked", ai: "real AI only", live: "live" }[r.mode ?? "mock"] ?? "mocked") });
    });

  const addInlineResource = async (name: string) => {
    const created = await api<{ id: string; active: boolean }>("POST", "/resources", { name });
    setFirstResource((prev) => prev ?? created.id);
    setReadinessTick((n) => n + 1);
    if (draft.trigger.type === "form" || draft.trigger.type === "sub_workflow") {
      const resourceFields = (draft.trigger.config.fields ?? []).filter((f) => f.type === "resource").map((f) => f.name);
      if (resourceFields.length > 0) {
        try {
          const parsed = JSON.parse(payload) as Record<string, unknown>;
          for (const field of resourceFields) {
            const cur = parsed[field];
            if (!cur || cur === "a resource id from the Resources page") parsed[field] = created.id;
          }
          setPayload(JSON.stringify(parsed, null, 2));
        } catch {
          setPayload(samplePayload(draft.trigger, created.id, sampleVariant));
        }
      }
    }
  };

  const renameWorkflow = (nextName: string) =>
    act("Rename", async () => {
      const clean = nextName.trim();
      if (!clean) return;
      await api("PATCH", `/workflows/${id}`, { name: clean });
      setShowRename(false);
      await reload();
      return t("Renamed to {name}.", { name: clean });
    });

  const togglePause = (pause: boolean) =>
    act(pause ? "Pause" : "Resume", async () => {
      await api("POST", `/workflows/${id}/${pause ? "pause" : "resume"}`);
      await reload();
      pushToast({ message: t(pause ? "Paused {name}." : "Resumed {name}.", { name: wf?.name ?? t("Automation") }), tone: pause ? "warn" : "success" });
    });

  const deleteWorkflow = () =>
    act("Delete", async () => {
      await api("DELETE", `/workflows/${id}`);
      setShowDeleteConfirm(false);
      pushToast({ message: t("Deleted {name}.", { name: wf?.name ?? t("Automation") }), tone: "error" });
      location.hash = "#/";
    });

  if (!wf || !catalog) return <main className="page a7-loading">{message ? <p role="alert">{message.text}</p> : <p>{t("Loading…")}</p>}</main>;

  const test = testState(JSON.stringify(draft), sample, sample ? (sampleRun?.id === sample.runId ? sampleRun.state : null) : null);
  const closeExplain = () => {
    setShowExplain(false);
    try {
      localStorage.setItem(explainedKey(id), "1");
    } catch {
      /* storage blocked: the dialog may show again */
    }
  };
  const status = dirty ? t("Unsaved changes") : wf.latest ? t("Version {version}{state}", { version: wf.latest.version, state: t(wf.latest.published ? " (live)" : ", draft") }) : t("Not saved yet");
  const isLive = !dirty && !!wf.latest?.published;
  const activeLiveRun = run && !run.test ? run : null;
  const liveRunSummary = activeLiveRun ? liveRuns.find((r) => r.id === activeLiveRun.id) : undefined;
  const liveRunFailedDelivery = Boolean(liveRunSummary?.deliveryFailed);
  const liveState: "idle" | "working" | "done" | "problem" | "waiting" = !activeLiveRun
    ? "idle"
    : activeLiveRun.needsReview || activeLiveRun.state === "needs_review" || activeLiveRun.state === "waiting"
      ? "waiting"
      : activeLiveRun.state === "failed" || liveRunFailedDelivery
        ? "problem"
        : activeLiveRun.state === "succeeded"
          ? "done"
          : "working";
  const select = (next: string | null) => {
    setSelected(next);
    setNoteOpen(false);
    setTestedStepView(false);
    if (next) {
      setAiOpen(false);
      setShowTestRun(false);
      setShowExplain(false);
    }
  };
  const openTestRun = () => {
    setSelected(null);
    setNoteOpen(false);
    setAiOpen(false);
    setShowExplain(false);
    setShowTestRun(true);
  };
  const openExplain = () => {
    setSelected(null);
    setNoteOpen(false);
    setAiOpen(false);
    setShowTestRun(false);
    setShowExplain(true);
  };
  const openAskAi = () => {
    setSelected(null);
    setNoteOpen(false);
    setShowTestRun(false);
    setShowExplain(false);
    setAiOpen(true);
  };
  const editStep = (config: unknown) => {
    let nextConfig = config;
    if (step?.type === "transform") {
      const c = { ...(config as Record<string, unknown>) };
      const op = String(c.op ?? "trim");
      const allowed = new Set(TRANSFORM_VISIBLE[op] ?? ["op", "value"]);
      for (const k of ["value", "timezone", "format", "separator", "fields"]) {
        if (!allowed.has(k)) delete c[k];
      }
      if (op === "pick" && !c.fields) c.fields = { value: "{{trigger}}" };
      if (op !== "pick" && c.value === undefined) c.value = "{{trigger.text}}";
      nextConfig = c;
    }
    update({ ...draft, steps: draft.steps.map((s) => (s.id === step!.id ? ({ ...s, config: nextConfig } as Step) : s)) }, `config:${step!.id}`);
  };
  const editOnError = (policy: StepErrorPolicy) => {
    const steps = draft.steps.map((s) => {
      if (s.id !== step!.id) return s;
      const next = { ...s } as Step & { onError?: StepErrorPolicy };
      if (policy === "stop") delete next.onError;
      else next.onError = policy;
      return next as Step;
    });
    const edges = policy === "failed_edge" ? draft.edges : draft.edges.filter((e) => !(e.from === step!.id && e.on === "failed"));
    update({ ...draft, steps, edges }, `onError:${step!.id}`);
  };
  // T4: an empty note leaves no key, so a step without one saves as it did before.
  const editNote = (note: string) => {
    const steps = draft.steps.map((s) => {
      if (s.id !== step!.id) return s;
      const next = { ...s };
      delete next.note;
      return note ? { ...next, note } : next;
    });
    update({ ...draft, steps }, `note:${step!.id}`);
  };
  const move = (id: string, dir: "up" | "down") => {
    const next = moveStep(draft, id, dir);
    if (next === draft) return;
    update(next);
    setNote(t("Moved {id} to step {number}.", { id, number: next.steps.findIndex((s) => s.id === id) + 1 }));
    // Reordering rebuilds the row, which drops focus; put it back on the same button, or its twin at the end of the list.
    setTimeout(() => (document.querySelector<HTMLElement>(`[data-move="${id}:${dir}"]:not(:disabled)`) ?? document.querySelector<HTMLElement>(`[data-move="${id}:${dir === "up" ? "down" : "up"}"]`))?.focus(), 0);
  };
  const addFromMenu = (type: AddableType, on?: string) => {
    const at = menu?.after;
    const r = addStep(draft, type, at ? { id: at, on: on ?? menu?.on } : undefined, language);
    update(r.draft);
    select(r.id);
    setMenu(null);
  };
  // Under 1000px the step opens in a sheet (a <dialog>): closing the dialog runs its onClose, which clears the selection.
  const closeButton = (
    <button type="button" className="a7-icon-btn" aria-label={t("Close")} onClick={(e) => {
        const sheet = e.currentTarget.closest("dialog");
        if (sheet) sheet.close();
        else select(null);
      }}>
      <Cross />
    </button>
  );
  const addAfter = (after: string | undefined, label: string) => (
    <button type="button" className="a7-sm" onClick={(e) => setMenu({ ...(after && { after }), at: below(e.currentTarget) })}>
      <Plus />
      {label}
    </button>
  );
  const showRun = () => document.getElementById("run-heading")?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });

  // U2 canvas actions. Each one is an edit through the history, so Ctrl+Z takes it back; refusals say why in the canvas note.
  // The last step of the flow, for "Add a step at the end", and where "Add step here" and paste go when no step is selected.
  const tail = [...draft.steps].reverse().find((s) => !draft.edges.some((e) => e.from === s.id));
  const where = (): { after?: string } => (step ? { after: step.id } : selected === "trigger" || !tail ? {} : { after: tail.id });
  const copyable = (s: Step) => (ADDABLE as readonly string[]).includes(s.type);
  const connect = (from: string, on: string | undefined, to: string) => {
    const r = connectSteps(draft, from, on, to);
    if ("error" in r) return setNote(connectReason(r.error, t));
    update(r.draft);
    setNote(t("Connected {from} to {to}.", { from, to }));
  };
  const duplicate = (stepId: string) => {
    const r = duplicateStep(draft, stepId);
    if ("error" in r) return setNote(t("{step} has branches, so it cannot be duplicated. Add a step and copy its settings instead.", { step: stepId }));
    update(r.draft);
    select(r.id);
    setNote(t("Duplicated {from} as {id}.", { from: stepId, id: r.id }));
  };
  const turnOff = (stepId: string, off: boolean) => {
    update(setDisabled(draft, stepId, off));
    setNote(t(off ? "Turned off {id}. Runs skip it and go on to the next step." : "Turned on {id}.", { id: stepId }));
  };
  const copyStep = (s: Step) => {
    const copied = { type: s.type as AddableType, config: s.config, ...(s.note && { note: s.note }) };
    setClip(copied);
    // Only the type, config and note: a config holds {{secrets.name}} references, never secret values. The system clipboard may refuse.
    void Promise.resolve()
      .then(() => navigator.clipboard.writeText(JSON.stringify(copied)))
      .catch(() => undefined);
    setNote(t("Copied {id}. Paste with Ctrl+V.", { id: s.id }));
  };
  const paste = (text: string) => {
    const s = readCopiedStep(text) ?? clip;
    if (!s) return setNote(t("Nothing to paste. Copy a step first."));
    const { after } = where();
    const r = addStep(draft, s.type, after ? { id: after } : undefined, language, s.config, s.note);
    update(r.draft);
    select(r.id);
    setNote(t("Pasted {id}.", { id: r.id }));
  };
  const startConnect = (s: Step) => {
    const labels = stepBranches(s);
    const on = labels?.find((l) => !draft.edges.some((e) => e.from === s.id && e.on === l)) ?? labels?.[0];
    setConnecting({ from: s.id, on });
    setNote(on ? t("Click the step {from} goes to on {branch}. Escape cancels.", { from: s.id, branch: t(on) }) : t("Click the step {from} goes to. Escape cancels.", { from: s.id }));
  };
  const cancelConnect = () => {
    setConnecting(null);
    setNote(t("Connect cancelled."));
  };
  const testStep = (stepId: string) => {
    openTestRun();
    void testRun("mock").then(() => {
      showRun();
      setTestFocus(stepId);
    });
  };
  const sendForReal = (s: Step) =>
    window.confirm(t("Send {step} for real? {where} Every other step stays a preview and sends nothing.", { step: s.id, where: destination(s, { language, trigger: draft.trigger, chosen: chosen.get(s.id) }) })) &&
    void testRun("mock", s.id);
  const nodeMenu = (nodeId: string, at: Point) => {
    const s = draft.steps.find((x) => x.id === nodeId);
    if (s) select(nodeId);
    const items: MenuItem[] = [
      { label: t("Test this step"), icon: "play", run: () => testStep(nodeId) },
      { label: t(s ? "Add a step after this one" : "Add a step at the start"), icon: "add", run: () => setMenu({ ...(s && { after: nodeId }), at }) },
    ];
    if (s) {
      if (canMove(draft, s.id, "up")) items.push({ label: t("Move up"), icon: "up", run: () => move(s.id, "up") });
      if (canMove(draft, s.id, "down")) items.push({ label: t("Move down"), icon: "down", run: () => move(s.id, "down") });
      items.push({ label: t("Duplicate"), icon: "duplicate", keys: "Ctrl+D", run: () => duplicate(s.id) });
      if (copyable(s)) items.push({ label: t("Copy step"), icon: "copy", keys: "Ctrl+C", run: () => copyStep(s) });
      items.push({ label: t("Connect to"), icon: "connect", run: () => startConnect(s) });
      if (!stepBranches(s)) {
        items.push({
          label: t(s.disabled ? "Turn on this step" : "Turn off this step"),
          subtitle: s.disabled ? undefined : t("Runs skip it until you turn it on"),
          icon: s.disabled ? "enable" : "disable",
          run: () => turnOff(s.id, !s.disabled),
        });
      }
      items.push({
        label: t("Delete step"),
        icon: "delete",
        keys: "Del",
        danger: true,
        dividerBefore: true,
        run: () => {
          update(removeStep(draft, s.id));
          select(null);
        },
      });
    }
    setContext({ label: t("Actions for {id}", { id: s ? s.id : t("the trigger") }), at, items });
  };
  const paneMenu = (at: Point) =>
    setContext({
      label: t("Canvas actions"),
      at,
      items: [
        ...(clip ? [{ label: t("Paste step"), icon: "paste" as const, keys: "Ctrl+V", run: () => void Promise.resolve().then(() => navigator.clipboard.readText()).then(paste, () => paste("")) }] : []),
        { label: t("Add step here"), icon: "add" as const, run: () => setMenu({ ...where(), at }) },
        { label: t("Fit view"), icon: "fit" as const, run: () => fitRef.current?.() },
      ],
    });
  keys.current.paste = paste;
  keys.current.key = (key) => {
    if (key === "escape") {
      if (connecting) cancelConnect();
      else if (selected && wide) select(null);
      else if (showTestRun && wide) setShowTestRun(false);
      else if (showExplain && wide) closeExplain();
      else return false;
      return true;
    }
    // Ctrl+C with text selected on the page copies the text, as usual.
    if (!step || (key === "c" && (!copyable(step) || String(getSelection() ?? "") !== ""))) return false;
    if (key === "d") duplicate(step.id);
    else copyStep(step);
    return true;
  };
  const actions = phone ? (
    <div className="a7-actions" role="group" aria-label={t("Automation actions")}>
      <button type="button" onClick={() => save(false)} disabled={busy || draft.steps.length === 0}>
        {t("Save")}
      </button>
      <button type="button" className="primary" onClick={() => setShowTurnOn(true)} disabled={busy || draft.steps.length === 0}>
        {t("Publish")}
      </button>
      <button type="button" aria-expanded={showMoreActions} aria-haspopup="dialog" onClick={() => setShowMoreActions(true)}>
        {t("More")}
      </button>
    </div>
  ) : (
    <div className="a7-actions" role="group" aria-label={t("Automation actions")}>
      {/* O1: Explain, Share, Versions, Save, Rename, Pause, Delete sit in the ⋯ menu; Test run and Publish stay one click away. */}
      <button
        type="button"
        className="a7-icon-btn"
        aria-label={t("More actions")}
        aria-haspopup="menu"
        onClick={(e) => {
          const empty = draft.steps.length === 0;
          const items: MenuItem[] = [
            ...(empty ? [] : [{ label: t("Explain this flow"), subtitle: t("Plain words"), icon: "explain" as const, run: openExplain }]),
            ...(shareable(draft.trigger.type)
              ? [
                  {
                    label: t("Share"),
                    subtitle: t(draft.trigger.type === "form" ? "Form link, website code, AI apps" : "Webhook URL and curl example"),
                    icon: "share" as const,
                    run: () => void reload().then(() => setShowShare(true), () => setShowShare(true)),
                  },
                ]
              : []),
            {
              label: t("Versions"),
              subtitle: t("Compare saved versions"),
              icon: "versions" as const,
              run: () => {
                location.hash = `#/w/${id}/versions`;
              },
            },
            ...(empty || busy
              ? []
              : [
                  {
                    label: t("Save now"),
                    subtitle: t("Save or Publish to keep your changes"),
                    icon: "save" as const,
                    keys: "Ctrl S",
                    dividerBefore: true,
                    run: () => void save(false),
                  },
                ]),
            {
              label: t("Rename"),
              subtitle: t("Change the automation name"),
              icon: "rename" as const,
              dividerBefore: empty || busy,
              run: () => {
                setRenameValue(wf.name);
                setShowRename(true);
              },
            },
            ...(wf.live
              ? [
                  {
                    label: t(wf.pausedAt ? "Resume automation" : "Pause automation"),
                    subtitle: t(wf.pausedAt ? "Start accepting new runs" : "Stop starting new runs"),
                    icon: (wf.pausedAt ? "resume" : "pause") as MenuIcon,
                    run: () => void togglePause(!wf.pausedAt),
                  },
                ]
              : []),
            {
              label: t("Delete automation"),
              subtitle: t("Remove this automation and its history"),
              icon: "delete" as const,
              danger: true,
              dividerBefore: true,
              run: () => setShowDeleteConfirm(true),
            },
          ];
          setContext({
            label: t("More actions"),
            at: below(e.currentTarget),
            items,
          });
        }}
      >
        <Dots />
      </button>
      <button
        type="button"
        className="a7-play"
        onClick={openTestRun}
        disabled={busy || draft.steps.length === 0}
      >
        <Play />
        {t("Test run")}
      </button>
      <button type="button" className="primary" onClick={() => setShowTurnOn(true)} disabled={busy || draft.steps.length === 0}>
        {t("Publish")}
      </button>
    </div>
  );

  // The drawer footer, pinned under the step's settings: Test this step (steps only) and Done.
  const drawerFoot = (done: (e: React.MouseEvent<HTMLButtonElement>) => void) => (
    <div className="a7-drawer-foot">
      {step ? (
        testedStepView && shownRun ? (
          <button type="button" onClick={() => setTestedStepView(false)}>
            {t("Back to settings")}
          </button>
        ) : (
          <button
            type="button"
            className="a7-play"
            onClick={() => {
              setTestedStepView(true);
              void testRun("mock");
            }}
            disabled={busy}
          >
            <Play />
            {t("Test this step")}
          </button>
        )
      ) : (
        <span className="a7-foot-note">{t("Save or Publish to keep your changes.")}</span>
      )}
      <button type="button" onClick={done}>
        {t("Done")}
      </button>
    </div>
  );

  const stepTestEl = step && (
    <StepTest
      step={step}
      run={shownRun}
      stale={!!sample && sample.key !== JSON.stringify(draft)}
      busy={busy}
      onReal={canSendAlone(step.type) && !step.disabled ? () => sendForReal(step) : undefined}
    />
  );

  // The selected step or trigger: in the side panel on a wide screen, in a sheet over the list on a phone.
  const inspector = (
    <>
      {selected === "trigger" && (
        <div className="a7-inspector">
          <div className="a7-drawer-head">
            <span className="a7-drawer-icon" data-tint>
              <AppMark decorative mark={triggerEntry(draft.trigger.type).mark} name={markText(triggerEntry(draft.trigger.type), language)} size={24} />
            </span>
            <div className="a7-drawer-title">
              <p className="a7-drawer-kicker a7-when">{t("When")}</p>
              <h2>{triggerLabel(draft.trigger.type, language)}</h2>
            </div>
            {closeButton}
          </div>
          <TriggerPanel
            trigger={draft.trigger}
            wf={wf}
            onChange={(trigger) => {
              // A new trigger type gets matching sample data; edits within a type keep what the user typed.
              if (trigger.type !== draft.trigger.type) setPayload(samplePayload(trigger, firstResource));
              update({ ...draft, trigger });
            }}
          />
          {addAfter(undefined, t("Add a step at the start"))}
          <NextUp draft={draft} id="trigger" />
        </div>
      )}
      {step && (
        <section className="a7-inspector" data-step-id={step.id} aria-labelledby="step-heading">
          <div className="a7-drawer-head">
            <span className="a7-drawer-icon">
              <AppMark decorative mark={stepEntry(step.type).mark} name={markText(stepEntry(step.type), language)} size={24} />
            </span>
            <div className="a7-drawer-title">
              <p className="a7-drawer-kicker">
                {t("Step {number}", { number: draft.steps.indexOf(step) + 1 })} · {stepEntry(step.type).app?.[language] ?? t("kymavo")}
              </p>
              <h2 id="step-heading">{stepLabel(step.type, language)}</h2>
            </div>
            {/* Move, duplicate, copy, connect, turn off and delete: the same menu as a right click on the step. */}
            <button type="button" className="a7-icon-btn" aria-label={t("Step actions")} aria-haspopup="menu" onClick={(e) => nodeMenu(step.id, below(e.currentTarget))}>
              <Dots />
            </button>
            {closeButton}
          </div>
          {missingApp.get(step.id) && (
            <p className="a7-warn-note">
              {t("{app} is not connected yet.", { app: t(missingApp.get(step.id)!) })} <a href="#/apps">{t("Connect in Apps")}</a>
            </p>
          )}
          {testedStepView && stepTestEl}
          {step.type === "google_docs" && (
            <DocTemplatePicker key={`${step.id}-template`} templateId={step.config.templateId} templateName={step.config.templateName} onPick={(templateId, templateName) => editStep({ ...step.config, templateId, templateName })} />
          )}
          {step.type === "delay" ? (
            <DelayEditor key={step.id} config={step.config} templateContext={templateContext} stepLabels={stepLabelsMap} onChange={editStep} />
          ) : (
            <SchemaForm key={step.id} schema={step.type === "ai" ? withoutFiles(catalog.schemas.ai!) : step.type === "google_docs" ? withoutTemplate(catalog.schemas.google_docs!) : step.type === "browser" ? withoutActions(catalog.schemas.browser!) : step.type === "switch" ? withoutCases(catalog.schemas.switch!) : step.type === "transform" ? transformSchema(catalog.schemas.transform!, step.config.op) : catalog.schemas[step.type]!} value={step.config as Record<string, unknown>} onChange={editStep} templateContext={templateContext} />
          )}
          <MessagePreview step={step} templateContext={templateContext} hasTestRun={!!shownRun} chosenName={chosen.get(step.id)} />
          {step.type === "lalamove" && (
            <p className="muted hint">
              {t("Lalamove uses lalamove_api_key and lalamove_api_secret saved in Secrets. Sandbox mode is used until Live is turned on.")}{" "}
              <a href="#/secrets">{t("Open Secrets")}</a>
            </p>
          )}
          {step.type === "whatsapp_reply" && (
            <p className="muted hint">
              {t("Meta bills WhatsApp Cloud API per delivered message to your Meta Business payment method. Free-form text works within 24 hours of the guest's last message; reminders outside 24 hours must use an approved Meta utility template.")}
            </p>
          )}
          {step.type === "browser" && <BrowserActions key={`${step.id}-actions`} actions={step.config.actions} onChange={(actions) => editStep({ ...step.config, actions })} />}
          {step.type === "switch" && <SwitchCases key={`${step.id}-cases`} cases={step.config.cases} onChange={(cases) => editStep({ ...step.config, cases })} />}
          {step.type === "ai" &&
            ((draft.trigger.type === "form" && draft.trigger.config.fields.some((f) => f.type === "file")) || draft.trigger.type === "meta_dm" || draft.trigger.type === "whatsapp_message" || draft.trigger.type === "telegram_message" || draft.trigger.type === "drive_file") && (
            <fieldset>
              <legend>{t("Let the AI read these files")}</legend>
              {(draft.trigger.type === "form"
                ? draft.trigger.config.fields.filter((f) => f.type === "file").map((f) => ({ name: f.name, label: f.label }))
                : draft.trigger.type === "telegram_message"
                  ? [{ name: "file", label: t("Telegram photo or PDF") }]
                  : draft.trigger.type === "drive_file"
                  ? [{ name: "file", label: t("Drive photo or PDF") }]
                  : [{ name: "image", label: t("DM photo attachment") }]
              ).map((f) => (
                <label key={f.name} className="check">
                  <input
                    type="checkbox"
                    checked={(step.config as { files?: string[] }).files?.includes(f.name) ?? false}
                    onChange={(e) => {
                      const { files = [], ...rest } = step.config as { files?: string[] };
                      const next = e.target.checked ? [...files, f.name] : files.filter((n) => n !== f.name);
                      editStep(next.length ? { ...rest, files: next } : rest);
                    }}
                  />
                  {f.label}
                </label>
              ))}
              <p className="muted hint">{t("Checked files are sent to the AI model you picked on the AI model page. Photos need Gemini, OpenAI or OpenRouter.")}</p>
            </fieldset>
          )}
          {/* The step's settings as one list card, like the Settings page: a label on the left, its control on the right. */}
          <div className="a7-rows">
            {!stepBranches(step) && OUTSIDE_STEPS.has(step.type) && (
              <div className="a7-row">
                <label htmlFor="step-on-error">{t("If it fails")}</label>
                <select id="step-on-error" className="a7-pill" aria-describedby="step-on-error-hint" value={("onError" in step ? step.onError : undefined) ?? "stop"} onChange={(e) => editOnError(e.target.value as StepErrorPolicy)}>
                  <option value="stop">{t("Stop the run")}</option>
                  <option value="skip">{t("Skip it and carry on")}</option>
                  <option value="failed_edge">{t("Take the failed path")}</option>
                </select>
                <p id="step-on-error-hint" className="a7-row-hint">{t("Used once the retries run out. A send that may have gone through still waits for you to check.")}</p>
              </div>
            )}
            {step.note || noteOpen ? (
              <div className="a7-row a7-row-stack">
                <label htmlFor="step-note">{t("Note")}</label>
                <textarea
                  id="step-note"
                  rows={2}
                  maxLength={STEP_NOTE_MAX}
                  value={step.note ?? ""}
                  onChange={(e) => {
                    setNoteOpen(true);
                    editNote(e.target.value);
                  }}
                  aria-describedby="step-note-count"
                  placeholder={t("What this step is for, in your own words.")}
                  // Opened from Add note, so the cursor goes straight in.
                  autoFocus={noteOpen && !step.note}
                />
                <p id="step-note-count" className="a7-row-hint">
                  {t("{count} of {max} characters. Shown on the step and in Explain this flow.", { count: step.note?.length ?? 0, max: STEP_NOTE_MAX })}
                </p>
              </div>
            ) : (
              <div className="a7-row">
                <span className="a7-row-label">{t("Note")}</span>
                <button type="button" className="a7-sm" onClick={() => setNoteOpen(true)}>
                  {t("Add note")}
                </button>
              </div>
            )}
          </div>
          {!testedStepView && stepTestEl}
          <VariablePicker key={`${step.id}-vars`} groups={stepGroups} stale={!!sample && sample.key !== JSON.stringify(draft)} />
          {addAfter(step.id, t("Add a step after this one"))}
          <ConnectTo draft={draft} step={step} onConnect={update} />
          <NextUp draft={draft} id={step.id} />
        </section>
      )}
    </>
  );

  const liveDraft = wf.live ? (definitionSchema.safeParse(wf.live.definition).data ?? null) : null;
  const lastProblemRun = liveRuns.find((r) => r.state === "failed" || r.deliveryFailed) ?? null;
  const rightMode = selected ? "inspector" : aiOpen ? "ai" : showTestRun ? "test" : showExplain ? "explain" : null;
  const drawerOpen = Boolean(rightMode && wide);
  const aiDrawer = (
    <AskKymavoDrawer
      workflowId={id}
      draft={draft}
      canUndo={history.past.length > 0}
      testBusy={busy}
      onApply={(next, badges) => {
        update(next);
        setAiBadges(badges);
        setPayload(samplePayload(next.trigger, firstResource, sampleVariant));
      }}
      onUndo={() => {
        stepHistory("undo");
        setAiBadges({});
      }}
      onTestRun={() => openTestRun()}
      onClearBadges={() => setAiBadges({})}
      onClose={() => {
        setAiOpen(false);
        setAiBadges({});
      }}
    />
  );
  const drawerContent =
    rightMode === "ai" ? (
      aiDrawer
    ) : rightMode === "test" ? (
      <TestRunDrawer
        draft={draft}
        liveDraft={liveDraft}
        liveVersion={wf.live?.version ?? null}
        apps={apps}
        readiness={readiness}
        payload={payload}
        onPayloadChange={setPayload}
        onResetSample={(trg) => {
          const next = sampleVariant + 1;
          setSampleVariant(next);
          setFromRef(null);
          setPayload(samplePayload(trg, firstResource, next));
        }}
        fromRun={fromRef}
        mode={testMode}
        onModeChange={setTestMode}
        choices={testChoices}
        onChoicesChange={setTestChoices}
        run={shownRun}
        lastProblemRun={lastProblemRun}
        test={test}
        busy={busy}
        onStartTest={(targetDraft) => void testRun(testMode, undefined, targetDraft)}
        onAddResource={addInlineResource}
        onClose={() => setShowTestRun(false)}
      />
    ) : rightMode === "explain" ? (
      <ExplainDrawer
        draft={draft}
        chosen={chosen}
        readiness={readiness}
        liveVersion={wf.live?.version ?? null}
        isLive={isLive}
        onSelectStep={(stepId) => select(stepId)}
        onAskFollowUp={() => {
          closeExplain();
          openAskAi();
        }}
        onClose={closeExplain}
      />
    ) : (
      <>
        {inspector}
        {drawerFoot(() => select(null))}
      </>
    );

  const bottomToolbar = (showZoom: boolean) => (
    <div className="a7-bottom-bar">
      <div className="a7-undo" role="group" aria-label={t("Undo and redo")}>
        <span className="a7-undo-pair">
          <button type="button" className="a7-icon-btn" aria-label={t("Undo")} title={t("Undo (Ctrl+Z)")} onClick={() => stepHistory("undo")} disabled={history.past.length === 0}>
            <Undo />
          </button>
          <button type="button" className="a7-icon-btn" aria-label={t("Redo")} title={t("Redo (Ctrl+Y)")} onClick={() => stepHistory("redo")} disabled={history.future.length === 0}>
            <Redo />
          </button>
        </span>
      </div>
      {showZoom && <ZoomBar />}
      <PillTabs
        mode="group"
        label={t("Show steps as")}
        className="a7-view"
        pillRadius={7}
        stretch={0.2}
        blur={0}
        value={view}
        onValueChange={(v) => setView(v as "diagram" | "list")}
        items={[
          { id: "diagram", label: t("Diagram") },
          { id: "list", label: t("List") },
        ]}
      />
      {note && (
        <span className="a7-note" aria-live="polite">
          {note}
        </span>
      )}
    </div>
  );

  return (
    <main className="a7-editor">
      <header className="a7-head">
        <div className="a7-head-main">
          <div className="a7-title">
            <h1>{wf.name}</h1>
            <span className="a7-chip" data-live={isLive || undefined} data-live-state={isLive && liveState !== "idle" ? liveState : undefined}>
              {isLive && <i className="a7-chip-dot" aria-hidden="true" />}
              {t(isLive ? "Live" : "Draft")}
            </span>
          </div>
          <p className="a7-meta status" aria-live="polite">
            {dirty ? status : isLive && wf.live ? t("Live version {version}", { version: wf.live.version }) : t("Your draft")}
          </p>
        </div>
        <PillTabs
          mode="nav"
          label={t("This automation")}
          className="a7-tabs"
          pillRadius={7}
          stretch={0.2}
          blur={0}
          value="steps"
          items={[
            { id: "steps", label: t("Steps"), href: `#/w/${id}` },
            { id: "activity", label: t("Activity"), href: `#/w/${id}/runs` },
            { id: "versions", label: t("Versions"), href: `#/w/${id}/versions` },
          ]}
        />
        <div className="a7-head-side">
          {wide && actions}
        </div>
      </header>
      <div className={drawerOpen ? "a7-body has-drawer" : "a7-body"}>
        <section className="a7-canvas" aria-label={t("Automation diagram. Tab to a step and press Enter to select it, Delete to remove it.")}>
          {!wide && actions}
          {view === "diagram" ? (
            <div
              className="a7-flow"
              // Shift+F10 and the Menu key open the right-click menu for the focused step.
              onKeyDown={(e) => {
                if (!((e.shiftKey && e.key === "F10") || e.key === "ContextMenu")) return;
                const el = (e.target as HTMLElement).closest(".react-flow__node");
                const nodeId = el?.getAttribute("data-id");
                if (!el || !nodeId) return;
                e.preventDefault();
                nodeMenu(nodeId, below(el));
              }}
            >
              <ReactFlow
                ariaLabelConfig={flowAriaLabels(language)}
                nodes={nodes}
                edges={edges}
                nodeTypes={editorNodeTypes}
                edgeTypes={editorEdgeTypes}
                onNodesChange={onNodesChange}
                onInit={(instance) => (fitRef.current = () => void instance.fitView(PANEL_STEPS_FIT))}
                onPaneClick={() => {
                  select(null);
                  if (connecting) cancelConnect();
                }}
                onNodeClick={(_, node) => {
                  if (!connecting) return;
                  setConnecting(null);
                  if (node.id === "trigger") setNote(t("Connect cancelled."));
                  else connect(connecting.from, connecting.on, node.id);
                }}
                onNodeDoubleClick={(_, node) => {
                  select(node.id);
                  // The panel renders the step's form on this click; focus its first field once it is there.
                  setTimeout(() => document.querySelector<HTMLElement>(".a7-inspector :is(input, select, textarea, [data-variable-target])")?.focus(), 0);
                }}
                onNodeContextMenu={(e, node) => {
                  e.preventDefault();
                  nodeMenu(node.id, { x: e.clientX, y: e.clientY });
                }}
                onPaneContextMenu={(e) => {
                  e.preventDefault();
                  paneMenu({ x: e.clientX, y: e.clientY });
                }}
                // Drag from a step's dot: onto another step connects them (or says why not), onto empty canvas opens the add menu there.
                // onConnectEnd fires only after the pointer moved, so a plain click on a dot does nothing.
                onConnectEnd={(e, state) => {
                  if (!state.fromNode || !state.fromHandle) return;
                  const from = state.fromNode.id;
                  const on = state.fromHandle.id ?? undefined;
                  const point = "changedTouches" in e ? e.changedTouches[0]! : e;
                  // toNode is set only near a step's top dot; anywhere on a step's card counts too.
                  const to = state.toNode?.id ?? document.elementFromPoint(point.clientX, point.clientY)?.closest(".react-flow__node")?.getAttribute("data-id");
                  if (to) {
                    if (to !== from && to !== "trigger") connect(from, on, to);
                    return;
                  }
                  setMenu({ after: from, on, at: { x: point.clientX, y: point.clientY } });
                }}
                connectionLineComponent={DropLine}
                connectOnClick={false}
                zoomOnDoubleClick={false}
                nodesDraggable={false}
                nodesConnectable
                deleteKeyCode="Delete"
                colorMode={document.documentElement.dataset.theme === "dark" ? "dark" : "light"}
                proOptions={{ hideAttribution: true }}
                minZoom={0.25}
                fitView
                fitViewOptions={PANEL_STEPS_FIT}
              >
                <Background gap={18} size={1.5} />
                <FlowAutoFit triggerKey={`${view}:${drawerOpen}:${draft.steps.length}`} fitOptions={PANEL_STEPS_FIT} />
                <Panel position="bottom-left" className="a7-canvas-panel">
                  {bottomToolbar(true)}
                </Panel>
              </ReactFlow>
            </div>
          ) : (
            <div className="a7-list-wrap">
              <StepListCard
                draft={draft}
                selected={selected}
                onSelect={select}
                onMove={move}
                chosen={chosen}
                onAddAtEnd={(at) => setMenu({ ...(tail && { after: tail.id }), at })}
              />
              {bottomToolbar(false)}
            </div>
          )}
          <AskKymavoPill
            open={aiOpen}
            onClick={() => {
              if (aiOpen) {
                setAiOpen(false);
                setAiBadges({});
              } else {
                openAskAi();
              }
            }}
          />
        </section>
        {drawerOpen && (
          <div className="a7-side">
            <aside
              className={rightMode === "ai" ? "a7-panel a7-ai-panel" : "a7-panel"}
              id="a7-panel"
              aria-label={t(rightMode === "ai" ? "Ask kymavo" : rightMode === "test" ? "Test run" : rightMode === "explain" ? "Explain this flow" : "Side panel")}
            >
              {rightMode !== "ai" && message && (
                <p role={message.kind === "error" ? "alert" : "status"} className={`message ${message.kind}`}>
                  {message.text}
                </p>
              )}
              {drawerContent}
            </aside>
          </div>
        )}
      </div>
      {!wide && rightMode && (
        <Sheet
          className={rightMode === "ai" ? "a7-drawer-sheet a7-ai-sheet" : "a7-drawer-sheet"}
          title={t(
            rightMode === "ai"
              ? "Ask kymavo"
              : rightMode === "test"
                ? "Test run"
                : rightMode === "explain"
                  ? "Explain this flow"
                  : selected === "trigger"
                    ? "Edit the trigger"
                    : "Edit step",
          )}
          onClose={() => {
            if (rightMode === "ai") {
              setAiOpen(false);
              setAiBadges({});
            } else if (rightMode === "test") setShowTestRun(false);
            else if (rightMode === "explain") closeExplain();
            else select(null);
          }}
        >
          {rightMode === "ai" ? aiDrawer : drawerContent}
        </Sheet>
      )}
      {menu && (
        <AddStepPopover
          draft={draft}
          after={menu.after ? draft.steps.find((s) => s.id === menu.after) : undefined}
          on={menu.on}
          at={menu.at}
          onPick={addFromMenu}
          onAskAi={() => {
            setMenu(null);
            openAskAi();
          }}
          onClose={() => setMenu(null)}
        />
      )}
      {context && <ContextMenu label={context.label} at={context.at} items={context.items} onClose={() => setContext(null)} />}
      {showShare && wf && (
        <ShareSheet
          info={{
            slug: wf.slug,
            live: wf.live ? (definitionSchema.safeParse(wf.live.definition).data?.trigger ?? null) : null,
            triggerId: wf.trigger?.id ?? null,
            webhookPath: wf.trigger?.webhookPath ?? null,
          }}
          onClose={() => setShowShare(false)}
        />
      )}
      {phone && showMoreActions && (
        <Sheet title={t("More")} onClose={() => setShowMoreActions(false)}>
          <div className="a7-more-actions">
            <button
              type="button"
              onClick={() => {
                setShowMoreActions(false);
                openTestRun();
              }}
              disabled={busy || draft.steps.length === 0}
            >
              {t("Test run")}
            </button>
            <button
              type="button"
              aria-label={t("Explain this flow")}
              onClick={() => {
                setShowMoreActions(false);
                openExplain();
              }}
              disabled={draft.steps.length === 0}
            >
              {t("Explain this flow")}
            </button>
            {shareable(draft.trigger.type) && (
              <button
                type="button"
                onClick={() => {
                  setShowMoreActions(false);
                  void reload().then(() => setShowShare(true), () => setShowShare(true));
                }}
              >
                {t("Share")}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setShowMoreActions(false);
                location.hash = `#/w/${id}/versions`;
              }}
            >
              {t("Versions")}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowMoreActions(false);
                setRenameValue(wf.name);
                setShowRename(true);
              }}
            >
              {t("Rename")}
            </button>
            {wf.live && (
              <button
                type="button"
                onClick={() => {
                  setShowMoreActions(false);
                  void togglePause(!wf.pausedAt);
                }}
              >
                {t(wf.pausedAt ? "Resume automation" : "Pause automation")}
              </button>
            )}
            <button
              type="button"
              className="wk-button danger-quiet"
              onClick={() => {
                setShowMoreActions(false);
                setShowDeleteConfirm(true);
              }}
            >
              {t("Delete automation")}
            </button>
          </div>
        </Sheet>
      )}
      {showTurnOn && (
        <TurnOnSheet
          draft={draft}
          liveDraft={liveDraft}
          liveVersion={wf.live?.version ?? null}
          latestVersion={wf.latest?.version ?? null}
          apps={apps}
          chosen={chosen}
          test={test}
          readiness={readiness}
          onConfirm={() => {
            setShowTurnOn(false);
            void save(true);
          }}
          onClose={() => setShowTurnOn(false)}
        />
      )}
      {showRename && (
        <Sheet title={t("Rename automation")} onClose={() => setShowRename(false)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void renameWorkflow(renameValue);
            }}
          >
            <div className="field">
              <label htmlFor="rename-workflow">{t("Name")}</label>
              <input id="rename-workflow" value={renameValue} onChange={(e) => setRenameValue(e.target.value)} maxLength={200} autoFocus />
            </div>
            <div className="wk-sheet-actions">
              <button type="submit" className="wk-button blue" disabled={busy || !renameValue.trim()}>
                {t("Save")}
              </button>
              <button type="button" className="wk-button" onClick={() => setShowRename(false)}>
                {t("Cancel")}
              </button>
            </div>
          </form>
        </Sheet>
      )}
      {showDeleteConfirm && (
        <ConfirmSheet
          title={t("Delete automation")}
          text={t(wf.live ? "Delete {name}? This stops it and removes its run history. This cannot be undone." : "Delete the draft {name}? This cannot be undone.", { name: wf.name })}
          confirm={t("Delete automation")}
          cancel={t("Cancel")}
          danger
          onConfirm={() => void deleteWorkflow()}
          onClose={() => setShowDeleteConfirm(false)}
        />
      )}
    </main>
  );
}

/**
 * "Test this step" in the step's own panel (T1, decision 0110, Doop frame 23): a preview of the whole flow, with this step's
 * status banner, formatted message/email card, and last attempt shown inline. "Try this step for real" sends only it.
 */
function StepTest({ step, run, stale, busy, onReal }: { step: Step; run: Run | null; stale: boolean; busy: boolean; onReal?: () => void }) {
  const { t, language } = useLanguage();
  const last = run?.steps.filter((s) => s.stepId === step.id).at(-1);
  const real = Boolean(run?.testChoices?.[step.id] && "live" in run.testChoices[step.id]!);
  const entry = stepEntry(step.type);
  const appName = entry.app?.[language];
  const inputObj = last?.input && typeof last.input === "object" && !Array.isArray(last.input) ? (last.input as Record<string, unknown>) : null;
  const isEmail = (step.type === "email" || step.type === "outlook") && inputObj && typeof inputObj.subject === "string";
  const isMsg = !isEmail && inputObj && (typeof inputObj.text === "string" || typeof inputObj.message === "string");

  return (
    <section className="a7-group a7-step-test" aria-labelledby="step-test-heading">
      <h3 id="step-test-heading">{t("Test this step")}</h3>
      {run && (
        <div className="a7-test-result" aria-live="polite">
          {last ? (
            <>
              <div className="a7-test-banner" data-state={last.state === "succeeded" ? "passed" : last.state === "failed" ? "failed" : "running"}>
                <span className="a7-test-mark" aria-hidden="true">
                  {last.state === "succeeded" ? "✓" : last.state === "failed" ? "!" : "…"}
                </span>
                <div>
                  <strong>
                    {t(last.state === "succeeded" ? "Step test passed" : last.state === "failed" ? "Step test failed" : "Running…")}
                  </strong>
                  <p>
                    {last.state === "succeeded"
                      ? real
                        ? t("Sent for real.")
                        : appName
                          ? t("{app} was faked. Nothing left your account.", { app: appName })
                          : t("Preview run finished. Nothing left your account.")
                      : last.error || t("The step did not finish.")}
                  </p>
                </div>
              </div>
              {last.state === "succeeded" && isEmail && (
                <div className="a7-test-preview">
                  <p className="a7-test-preview-title">{t(real ? "The email sent" : "The email it would send")}</p>
                  <div className="a7-test-email-card">
                    <div className="a7-test-email-row">
                      <span>{t("To")}</span>
                      <strong>{String(inputObj.to ?? "")}</strong>
                    </div>
                    <div className="a7-test-email-row">
                      <span>{t("Subject")}</span>
                      <strong>{String(inputObj.subject ?? "")}</strong>
                    </div>
                    <div className="a7-test-email-body">{String(inputObj.text ?? "")}</div>
                  </div>
                </div>
              )}
              {last.state === "succeeded" && isMsg && (
                <div className="a7-test-preview">
                  <p className="a7-test-preview-title">{t(real ? "The message sent" : "The message it would send")}</p>
                  <div className="a7-test-email-card">
                    <div className="a7-test-email-body">{String(inputObj.text ?? inputObj.message ?? "")}</div>
                  </div>
                </div>
              )}
            </>
          ) : (
            <p className="muted">
              {t(FINISHED.has(run.state) ? "The last test did not reach this step. Check the path before it and the sample data." : "Running…")}
            </p>
          )}
        </div>
      )}
      {onReal && (
        <div className="a7-step-test-actions">
          <button type="button" className="a7-sm" onClick={onReal} disabled={busy}>
            {t("Try this step for real")}
          </button>
        </div>
      )}
      <p className="muted hint">{t(onReal ? "A test fakes every app. For real sends only this step, with the sample data." : "A test fakes every app and sends nothing.")}</p>
      {run && (
        <div className="a7-last-test" aria-live="polite">
          <h4>{t(real ? "Last test, sent for real" : "Last test")}</h4>
          {stale && <p className="muted">{t("From before your last change. Test again to see the new result.")}</p>}
          {last ? (
            <div className="run">
              <StepAttempt s={last} />
            </div>
          ) : (
            <p className="muted">{t(FINISHED.has(run.state) ? "The last test did not reach this step. Check the path before it and the sample data." : "Running…")}</p>
          )}
        </div>
      )}
    </section>
  );
}

const DELAY_UNITS = [
  { seconds: 60, label: "minutes" },
  { seconds: 3600, label: "hours" },
  { seconds: 86_400, label: "days" },
  { seconds: 604_800, label: "weeks" },
] as const;

function pickDelayUnit(seconds: number): number {
  const abs = Math.abs(seconds);
  if (abs === 0) return 86_400;
  if (abs % 604_800 === 0) return 604_800;
  if (abs % 86_400 === 0) return 86_400;
  if (abs % 3600 === 0) return 3600;
  if (abs % 60 === 0) return 60;
  return 1;
}

/** Frame 15: segmented mode toggle ("For a set time" | "Until a booking time") and plain-language "WHAT THIS MEANS" card. */
function DelayEditor({
  config,
  templateContext,
  stepLabels,
  onChange,
}: {
  config: { seconds?: number; until?: string; offsetSeconds?: number };
  templateContext: TemplateContext;
  stepLabels: ReadonlyMap<string, string>;
  onChange: (next: { seconds?: number; until?: string; offsetSeconds?: number }) => void;
}) {
  const { t, language } = useLanguage();
  const id = useId();
  const mode: "set" | "until" = config.until !== undefined ? "until" : "set";
  const [unit, setUnit] = useState(() => pickDelayUnit(config.seconds ?? 86_400));
  const [offsetUnit, setOffsetUnit] = useState(() => pickDelayUnit(config.offsetSeconds ?? -86_400));

  const switchMode = (nextMode: "set" | "until") => {
    if (nextMode === mode) return;
    if (nextMode === "set") {
      onChange({ seconds: config.seconds ?? 86_400 });
      setUnit(pickDelayUnit(config.seconds ?? 86_400));
    } else {
      const firstDateRef =
        templateContext.groups?.flatMap((g) => g.items).find((i) => /date|time|start|at/i.test(i.label))?.ref ??
        templateContext.groups?.flatMap((g) => g.items)[0]?.ref ??
        "{{trigger.appointment_at}}";
      onChange({ until: config.until ?? firstDateRef, offsetSeconds: config.offsetSeconds ?? -86_400 });
      setOffsetUnit(pickDelayUnit(config.offsetSeconds ?? -86_400));
    }
  };

  if (mode === "set") {
    const totalSeconds = Math.max(1, Math.min(2_592_000, config.seconds ?? 86_400));
    const amount = Math.max(1, Math.round(totalSeconds / unit));
    const units = unit === 1 ? [{ seconds: 1, label: "seconds" as const }, ...DELAY_UNITS] : DELAY_UNITS;
    const setDuration = (nextAmount: number, nextUnit: number) => {
      const clamped = Math.max(1, Math.min(2_592_000, Math.round(Math.max(1, nextAmount) * nextUnit)));
      onChange({ seconds: clamped });
    };
    return (
      <div className="a7-delay-wrap">
        <div className="a7-seg" role="tablist" aria-label={t("Wait mode")}>
          <button type="button" role="tab" aria-selected={true} onClick={() => switchMode("set")}>
            {t("For a set time")}
          </button>
          <button type="button" role="tab" aria-selected={false} onClick={() => switchMode("until")}>
            {t("Until a booking time")}
          </button>
        </div>
        <div className="field">
          <label htmlFor={`${id}-amount`}>{t("Wait for")}</label>
          <div className="a7-delay-row">
            <input
              id={`${id}-amount`}
              type="number"
              min={1}
              max={Math.floor(2_592_000 / unit)}
              step={1}
              value={amount}
              onChange={(e) => setDuration(Number(e.target.value) || 1, unit)}
            />
            <select
              aria-label={t("Unit")}
              value={unit}
              onChange={(e) => {
                const nextUnit = Number(e.target.value);
                setUnit(nextUnit);
                setDuration(amount, nextUnit);
              }}
            >
              {units.map((u) => (
                <option key={u.seconds} value={u.seconds}>
                  {t(u.label)}
                </option>
              ))}
            </select>
          </div>
          <p className="muted">{t("Minutes, hours, days or weeks.")}</p>
        </div>
        <div className="a7-means-card">
          <h4>{t("WHAT THIS MEANS")}</h4>
          <p>{t("The next step runs {duration} after this step starts. Waiting runs show in Activity.", { duration: formatDuration(totalSeconds, language) })}</p>
        </div>
        <div className="a7-tip-card">
          <span className="a7-tip-icon" aria-hidden="true">i</span>
          <p>{t("Want a reminder before an appointment instead? Choose Until a booking time, pick the appointment date and time, and set how long before.")}</p>
        </div>
      </div>
    );
  }

  const until = config.until ?? "";
  const offset = config.offsetSeconds ?? 0;
  const dir: "before" | "after" = offset < 0 ? "before" : "after";
  const offsetAmount = Math.round(Math.abs(offset) / offsetUnit);
  const offsetUnits = offsetUnit === 1 ? [{ seconds: 1, label: "seconds" as const }, ...DELAY_UNITS] : DELAY_UNITS;
  const setOffset = (nextAmount: number, nextUnit: number, nextDir: "before" | "after") => {
    const raw = Math.min(2_592_000, Math.round(Math.max(0, nextAmount) * nextUnit));
    const signed = raw === 0 ? 0 : nextDir === "before" ? -raw : raw;
    onChange({ until, ...(signed !== 0 && { offsetSeconds: signed }) });
  };
  const untilPreview = resolveTemplatePreview(until, templateContext).text || t("the chosen time");

  return (
    <div className="a7-delay-wrap">
      <div className="a7-seg" role="tablist" aria-label={t("Wait mode")}>
        <button type="button" role="tab" aria-selected={false} onClick={() => switchMode("set")}>
          {t("For a set time")}
        </button>
        <button type="button" role="tab" aria-selected={true} onClick={() => switchMode("until")}>
          {t("Until a booking time")}
        </button>
      </div>
      <div className="field">
        <TemplateField
          id={`${id}-until`}
          label={t("Date and time")}
          fieldLabel={t("Date and time")}
          value={until}
          onChange={(v) => onChange({ until: v, ...(offset !== 0 && { offsetSeconds: offset }) })}
          groups={templateContext.groups}
          triggerType={templateContext.triggerType}
          triggerFields={templateContext.triggerFields}
          stepLabels={stepLabels}
        />
      </div>
      <div className="field">
        <label htmlFor={`${id}-off-amt`}>{t("When to continue")}</label>
        <div className="a7-delay-row a7-delay-offset">
          <input
            id={`${id}-off-amt`}
            type="number"
            min={0}
            max={Math.floor(2_592_000 / offsetUnit)}
            step={1}
            value={offsetAmount}
            onChange={(e) => setOffset(Number(e.target.value) || 0, offsetUnit, dir)}
          />
          <select
            aria-label={t("Unit")}
            value={offsetUnit}
            onChange={(e) => {
              const nextUnit = Number(e.target.value);
              setOffsetUnit(nextUnit);
              setOffset(offsetAmount, nextUnit, dir);
            }}
          >
            {offsetUnits.map((u) => (
              <option key={u.seconds} value={u.seconds}>
                {t(u.label)}
              </option>
            ))}
          </select>
          <select
            aria-label={t("Direction")}
            value={dir}
            onChange={(e) => setOffset(offsetAmount, offsetUnit, e.target.value as "before" | "after")}
          >
            <option value="before">{t("before")}</option>
            <option value="after">{t("after")}</option>
          </select>
        </div>
      </div>
      <div className="a7-means-card">
        <h4>{t("WHAT THIS MEANS")}</h4>
        <p>
          {offset === 0
            ? t("The next step runs at {target}. If that time has already passed, the run stops here or takes the late path.", { target: untilPreview })
            : t(
                offset < 0
                  ? "The next step runs {duration} before {target}. If that time has already passed, the run stops here or takes the late path."
                  : "The next step runs {duration} after {target}. If that time has already passed, the run stops here or takes the late path.",
                { duration: formatDuration(Math.abs(offset), language), target: untilPreview },
              )}
        </p>
      </div>
    </div>
  );
}

const CHANNEL_STEPS = new Set(["discord", "slack", "teams", "telegram"]);
const MESSAGE_PREVIEW_STEPS = new Set(["discord", "slack", "teams", "telegram", "sms", "meta_reply", "whatsapp_reply", "email", "outlook", "approval"]);

/** Frame 14: destination badge when picked in Apps and live "How it will look" message preview resolved against sample data. */
function MessagePreview({
  step,
  templateContext,
  hasTestRun,
  chosenName,
}: {
  step: Step;
  templateContext: TemplateContext;
  hasTestRun: boolean;
  chosenName?: string;
}) {
  const { t, language } = useLanguage();
  if (!MESSAGE_PREVIEW_STEPS.has(step.type)) return null;
  const entry = stepEntry(step.type);
  const cfg = step.config as Record<string, unknown>;
  const isMailLike = step.type === "email" || step.type === "outlook" || step.type === "approval";
  const rawBody = step.type === "sms" ? String(cfg.message ?? "") : step.type === "approval" ? String(cfg.message ?? "") : String(cfg.text ?? "");
  const bodyPreview = resolveTemplatePreview(rawBody, templateContext);
  const toPreview = isMailLike ? resolveTemplatePreview(String(cfg.to ?? cfg.approver ?? ""), templateContext) : null;
  const subjectPreview = isMailLike ? resolveTemplatePreview(String(cfg.subject ?? ""), templateContext) : null;
  const showBody = rawBody.trim().length > 0;

  return (
    <div className="a7-msg-preview-wrap">
      {CHANNEL_STEPS.has(step.type) && chosenName && (
        <div className="field">
          <span className="a7-field-label">{t("Post to")}</span>
          <div className="a7-dest-card">
            <AppMark decorative mark={entry.mark} name={markText(entry, language)} size={24} />
            <span className="a7-dest-name">{chosenName}</span>
            <a href="#/apps" className="a7-sm">
              {t("Change")}
            </a>
          </div>
        </div>
      )}
      {showBody && (
        <div className="a7-msg-preview">
          <span className="a7-field-label">{t("How it will look")}</span>
          <div className="a7-msg-preview-card">
            <AppMark decorative mark="form" name={t("kymavo")} size={24} />
            <div className="a7-msg-preview-body">
              <strong>{t("kymavo")}</strong>
              {isMailLike && (toPreview?.text || subjectPreview?.text) && (
                <p className="a7-msg-preview-meta">
                  {toPreview?.text && <span>{toPreview.text}</span>}
                  {toPreview?.text && subjectPreview?.text && " · "}
                  {subjectPreview?.text && <span>{subjectPreview.text}</span>}
                </p>
              )}
              <p className="a7-msg-preview-text">{bodyPreview.text}</p>
            </div>
          </div>
          <p className="muted hint">
            {t(hasTestRun ? "Sample values from the last test" : "Preview from sample data")}
          </p>
        </div>
      )}
    </div>
  );
}

const MENU_ICON_PATHS: Record<MenuIcon, string> = {
  explain: "M4 6h16M4 12h11M4 18h7",
  share: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  versions: "M12 8v4l3 2m6-2a9 9 0 1 1-9-9c2.5 0 4.8 1 6.4 2.6L21 8",
  save: "M5 3h11l3 3v15H5V3Zm3 0v5h8V3m-8 10h8",
  rename: "M4 20h4l10.5-10.5a2.1 2.1 0 0 0-4-4L4 16v4Z",
  pause: "M9 6v12m6-12v12",
  resume: "M8 5.5v13l10.5-6.5z",
  delete: "M4 7h16M9 7V4h6v3m-8 0 1 13h8l1-13",
  play: "M8 5.5v13l10.5-6.5z",
  add: "M12 5v14M5 12h14",
  up: "M12 19V5m0 0-5 5m5-5 5 5",
  down: "M12 5v14m0 0-5-5m5 5 5-5",
  duplicate: "M8 8h11v11H8V8Zm-3 8H4V4h12v1",
  copy: "M8 8h11v11H8V8Zm-3 8H4V4h12v1",
  connect: "M7 17 17 7m0 0H9m8 0v8",
  disable: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM5.6 5.6l12.8 12.8",
  enable: "M5 12l5 5L20 7",
  paste: "M9 4h6v3H9V4Zm-3 2h12v14H6V6Z",
  fit: "M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5",
};

/** The right-click and More actions menu (O1/O2): arrow keys, Home and End move, Enter picks, Escape closes. */
function ContextMenu({ label, at, items, onClose }: { label: string; at: Point; items: MenuItem[]; onClose: () => void }) {
  const [hovered, setHovered] = useState<string | null>(null);
  const reduceMotion = !!useReducedMotion();
  const arrows = (e: React.KeyboardEvent<HTMLElement>) => {
    const list = [...e.currentTarget.querySelectorAll<HTMLElement>("[role=menuitem]")];
    const i = list.indexOf(document.activeElement as HTMLElement);
    const next = { ArrowDown: (i + 1) % list.length, ArrowUp: (i - 1 + list.length) % list.length, Home: 0, End: list.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    list[next]!.focus();
  };
  return (
    <Popover title={label} hideTitle at={at} className="e5-menu-popover" onClose={onClose}>
      <ul role="menu" aria-label={label} onKeyDown={arrows} onPointerLeave={() => setHovered(null)}>
        {items.map((item) => (
          <li key={item.label} role="none" style={{ position: "relative" }}>
            {item.dividerBefore && <div className="e5-menu-divider" role="separator" />}
            {hovered === item.label && !reduceMotion && (
              <motion.span
                layoutId="editor-menu-bg"
                className="mb-menu-row-bg"
                aria-hidden="true"
                transition={{ type: "spring", stiffness: 520, damping: 36 }}
              />
            )}
            <button
              type="button"
              role="menuitem"
              className={item.danger ? "is-danger" : undefined}
              onPointerEnter={() => setHovered(item.label)}
              onFocus={() => setHovered(item.label)}
              onClick={(e) => {
                e.currentTarget.closest("dialog")?.close();
                item.run();
              }}
            >
              {item.icon && (
                <span className="e5-menu-icon" aria-hidden="true">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                    <path d={MENU_ICON_PATHS[item.icon]} />
                  </svg>
                </span>
              )}
              <span className="e5-menu-copy">
                <span className="e5-menu-label">{item.label}</span>
                {item.subtitle && <span className="e5-menu-sub">{item.subtitle}</span>}
              </span>
              {item.keys && <kbd>{item.keys}</kbd>}
            </button>
          </li>
        ))}
      </ul>
    </Popover>
  );
}

/** Connect to: where each path of this step leads, chosen from a list so it works by touch and keyboard. A refused change says why. */
function ConnectTo({ draft, step, onConnect }: { draft: Draft; step: Step; onConnect: (next: Draft) => void }) {
  const { t } = useLanguage();
  const [error, setError] = useState<ConnectError | null>(null);
  const others = draft.steps.filter((s) => s.id !== step.id);
  if (others.length === 0) return null;
  const paths: readonly (string | undefined)[] = stepBranches(step) ?? ("onError" in step && step.onError === "failed_edge" ? [undefined, "failed"] : [undefined]);
  return (
    <section className="a7-group" aria-labelledby={`connect-${step.id}`}>
      <h3 id={`connect-${step.id}`}>{t("Connect to")}</h3>
      {paths.map((on) => (
        <div className="field" key={on ?? "next"}>
          <label htmlFor={`connect-${step.id}-${on ?? "next"}`}>{on ? t("On {branch} go to", { branch: t(on) }) : t("Go to")}</label>
          <select
            id={`connect-${step.id}-${on ?? "next"}`}
            value={draft.edges.find((e) => e.from === step.id && e.on === on)?.to ?? ""}
            onChange={(e) => {
              const r = connectSteps(draft, step.id, on, e.target.value);
              setError("error" in r ? r.error : null);
              if ("draft" in r) onConnect(r.draft);
            }}
          >
            <option value="" disabled>
              {t("Nothing yet")}
            </option>
            {others.map((s) => (
              <option key={s.id} value={s.id}>
                {s.id}
              </option>
            ))}
          </select>
        </div>
      ))}
      {error && (
        <p role="alert" className="message error">
          {connectReason(error, t)}
        </p>
      )}
    </section>
  );
}

/** What runs after this step, branch by branch. */
function NextUp({ draft, id }: { draft: Draft; id: string }) {
  const { t } = useLanguage();
  const paths = nextPaths(draft, id);
  return (
    <section className="a7-group" aria-labelledby={`next-${id}`}>
      <h3 id={`next-${id}`}>{t("What happens next")}</h3>
      {paths.length === 0 ? (
        <p className="muted">{t("The run ends here.")}</p>
      ) : (
        <dl className="a7-next">
          {paths.map((p) => (
            <div key={p.on ?? "next"}>
              <dt className="a7-branch-text" data-branch={p.on}>
                {p.on ? t(p.on) : t("Next")}
              </dt>
              <dd>{p.steps.map((s) => s.id).join(", ")}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

const TRIGGER_ORDER: Trigger["type"][] = ["manual", "webhook", "schedule", "page_changed", "form", "email", "gmail_message", "outlook_message", "payment", "booking_event", "payment_event", "sub_workflow", "meta_dm", "whatsapp_message", "telegram_message", "slack_message", "teams_message", "discord_message", "shopify_order", "sheets_row", "calendar_event", "drive_file", "airtable_record", "notion_page", "trello_card"];
const TRIGGER_DEFAULTS: Record<Trigger["type"], Trigger> = {
  manual: { type: "manual", config: {} },
  email: { type: "email", config: {} },
  gmail_message: { type: "gmail_message", config: {} },
  outlook_message: { type: "outlook_message", config: {} },
  webhook: { type: "webhook", config: {} },
  schedule: { type: "schedule", config: { cron: "0 9 * * 1" } },
  page_changed: { type: "page_changed", config: { mode: "page", url: "https://example.com", maxChars: 4000 } },
  form: { type: "form", config: { fields: [{ name: "email", label: "Email", type: "email", required: true }] } },
  payment: { type: "payment", config: { events: ["paid"] } },
  booking_event: { type: "booking_event", config: { events: ["created"] } },
  payment_event: { type: "payment_event", config: { events: ["confirmed"] } },
  sub_workflow: { type: "sub_workflow", config: {} },
  meta_dm: { type: "meta_dm", config: { channel: "both", requireImage: false } },
  whatsapp_message: { type: "whatsapp_message", config: { requireImage: false } },
  shopify_order: { type: "shopify_order", config: {} },
  telegram_message: { type: "telegram_message", config: { from: "my_chat", requireFile: true } },
  slack_message: { type: "slack_message", config: { signingSecret: "", ignoreBots: true } },
  teams_message: { type: "teams_message", config: { signingSecret: "" } },
  discord_message: { type: "discord_message", config: {} },
  sheets_row: { type: "sheets_row", config: { tab: "Sheet1" } },
  calendar_event: { type: "calendar_event", config: { on: "created", minutesBefore: 60 } },
  drive_file: { type: "drive_file", config: { requireFile: false } },
  airtable_record: { type: "airtable_record", config: { on: "created" } },
  notion_page: { type: "notion_page", config: { on: "created" } },
  trello_card: { type: "trello_card", config: { on: "created" } },
};

const FIELD_TYPE_LABEL: Record<string, string> = {
  text: "Text",
  email: "Email",
  textarea: "Long text",
  number: "Number",
  datetime: "Date & time",
  resource: "Resource",
  file: "File",
};

function TriggerPanel({ trigger, wf, onChange }: { trigger: Trigger; wf: Loaded; onChange: (t: Trigger) => void }) {
  const { t, language } = useLanguage();
  const id = useId();
  const published = wf.trigger && wf.live && wf.trigger.type === trigger.type ? wf.trigger : null;
  const [newPath, setNewPath] = useState<string | null>(null);
  const [expandedField, setExpandedField] = useState<number | null>(null);
  const fields = trigger.type === "form" ? trigger.config.fields : trigger.type === "sub_workflow" ? (trigger.config.fields ?? []) : [];
  const setFields = (next: FormField[]) =>
    onChange(
      trigger.type === "sub_workflow"
        ? { type: "sub_workflow", config: next.length ? { fields: next } : {} }
        : { type: "form", config: { fields: next } },
    );
  const bookingLabels = { created: t("Booking created"), rescheduled: t("Booking rescheduled"), cancelled: t("Booking cancelled") } as const;
  const paymentEventLabels = { confirmed: t("Payment confirmed"), expired: t("Payment expired") } as const;
  return (
    <section className="a7-trigger-panel" aria-label={t("Trigger")}>
      <div className="field">
        <label htmlFor={`${id}-type`}>{t("Starts when")}</label>
        <select id={`${id}-type`} value={trigger.type} onChange={(e) => onChange(TRIGGER_DEFAULTS[e.target.value as Trigger["type"]])}>
          {TRIGGER_ORDER.map((type) => (
            <option key={type} value={type}>
              {triggerLabel(type, language)}
            </option>
          ))}
        </select>
      </div>
      {(trigger.type === "sheets_row" || trigger.type === "calendar_event" || trigger.type === "drive_file") && <GoogleTriggerSettings trigger={trigger} workflowId={wf.id} onChange={onChange} />}
      {(trigger.type === "gmail_message" || trigger.type === "outlook_message") && <MailboxTriggerSettings trigger={trigger} workflowId={wf.id} onChange={onChange} />}
      {trigger.type === "page_changed" && <MonitorTriggerSettings trigger={trigger} workflowId={wf.id} onChange={onChange} />}
      {trigger.type === "slack_message" && (
        <>
          <div className="field">
            <label htmlFor={`${id}-slack-secret`}>{t("Signing secret name")}</label>
            <input id={`${id}-slack-secret`} value={trigger.config.signingSecret} onChange={(e) => onChange({ type: "slack_message", config: { ...trigger.config, signingSecret: e.target.value } })} />
            <p className="muted hint">
              {t("Slack verifies each request with X-Slack-Signature using this secret.")}{" "}
              <a href="#/secrets">{t("Manage secrets")}</a>
            </p>
          </div>
          <div className="field">
            <label htmlFor={`${id}-slack-channel`}>
              {t("Channel ID")} <span className="muted">{t("(optional)")}</span>
            </label>
            <input id={`${id}-slack-channel`} placeholder="C01234567" value={trigger.config.channelId ?? ""} onChange={(e) => onChange({ type: "slack_message", config: { ...trigger.config, channelId: e.target.value || undefined } })} />
          </div>
          <div className="field">
            <label htmlFor={`${id}-slack-kw`}>
              {t("Keyword filter")} <span className="muted">{t("(optional)")}</span>
            </label>
            <input id={`${id}-slack-kw`} value={trigger.config.textContains ?? ""} onChange={(e) => onChange({ type: "slack_message", config: { ...trigger.config, textContains: e.target.value || undefined } })} />
          </div>
          <div className="field">
            <label className="check">
              <input type="checkbox" checked={trigger.config.ignoreBots} onChange={(e) => onChange({ type: "slack_message", config: { ...trigger.config, ignoreBots: e.target.checked } })} />{" "}
              {t("Ignore messages from bots")}
            </label>
          </div>
        </>
      )}
      {trigger.type === "teams_message" && (
        <>
          <div className="field">
            <label htmlFor={`${id}-teams-secret`}>{t("Signing secret name")}</label>
            <input id={`${id}-teams-secret`} value={trigger.config.signingSecret} onChange={(e) => onChange({ type: "teams_message", config: { ...trigger.config, signingSecret: e.target.value } })} />
            <p className="muted hint">
              {t("Teams verifies Outgoing Webhooks with Authorization HMAC, or Teams Workflows with X-Daloy-Signature.")}{" "}
              <a href="#/secrets">{t("Manage secrets")}</a>
            </p>
          </div>
          <div className="field">
            <label htmlFor={`${id}-teams-channel`}>
              {t("Channel ID")} <span className="muted">{t("(optional)")}</span>
            </label>
            <input id={`${id}-teams-channel`} value={trigger.config.channelId ?? ""} onChange={(e) => onChange({ type: "teams_message", config: { ...trigger.config, channelId: e.target.value || undefined } })} />
          </div>
          <div className="field">
            <label htmlFor={`${id}-teams-kw`}>
              {t("Keyword filter")} <span className="muted">{t("(optional)")}</span>
            </label>
            <input id={`${id}-teams-kw`} value={trigger.config.textContains ?? ""} onChange={(e) => onChange({ type: "teams_message", config: { ...trigger.config, textContains: e.target.value || undefined } })} />
          </div>
        </>
      )}
      {trigger.type === "discord_message" && (
        <>
          <div className="field">
            <label htmlFor={`${id}-discord-pubkey`}>
              {t("Discord Application Public Key")} <span className="muted">{t("(64 hex characters, for slash commands)")}</span>
            </label>
            <input id={`${id}-discord-pubkey`} value={trigger.config.publicKey ?? ""} onChange={(e) => onChange({ type: "discord_message", config: { ...trigger.config, publicKey: e.target.value.trim() || undefined } })} />
          </div>
          <div className="field">
            <label htmlFor={`${id}-discord-secret`}>
              {t("Or signing secret name")} <span className="muted">{t("(for signed relay calls)")}</span>
            </label>
            <input id={`${id}-discord-secret`} value={trigger.config.signingSecret ?? ""} onChange={(e) => onChange({ type: "discord_message", config: { ...trigger.config, signingSecret: e.target.value || undefined } })} />
            <p className="muted hint">
              {t("Enter a Discord Application Public Key for slash command interactions, or a signing secret name for signed webhook calls.")}{" "}
              <a href="#/secrets">{t("Manage secrets")}</a>
            </p>
          </div>
          <div className="field">
            <label htmlFor={`${id}-discord-cmd`}>
              {t("Slash command filter")} <span className="muted">{t("(optional)")}</span>
            </label>
            <input id={`${id}-discord-cmd`} value={trigger.config.commandName ?? ""} onChange={(e) => onChange({ type: "discord_message", config: { ...trigger.config, commandName: e.target.value || undefined } })} />
          </div>
          <div className="field">
            <label htmlFor={`${id}-discord-channel`}>
              {t("Channel ID")} <span className="muted">{t("(optional)")}</span>
            </label>
            <input id={`${id}-discord-channel`} value={trigger.config.channelId ?? ""} onChange={(e) => onChange({ type: "discord_message", config: { ...trigger.config, channelId: e.target.value || undefined } })} />
          </div>
          <div className="field">
            <label htmlFor={`${id}-discord-kw`}>
              {t("Keyword filter")} <span className="muted">{t("(optional)")}</span>
            </label>
            <input id={`${id}-discord-kw`} value={trigger.config.textContains ?? ""} onChange={(e) => onChange({ type: "discord_message", config: { ...trigger.config, textContains: e.target.value || undefined } })} />
          </div>
        </>
      )}
      {(trigger.type === "airtable_record" || trigger.type === "notion_page" || trigger.type === "trello_card") && <RecordTriggerSettings trigger={trigger} workflowId={wf.id} onChange={onChange} />}
      {trigger.type === "shopify_order" && (
        <p className="muted hint">
          {t("Runs for each new order in your Shopify store. The order number, customer, total and items are available as trigger fields.")}{" "}
          <a href="#/apps">{t("Connect Shopify in Apps")}</a>
        </p>
      )}
      {trigger.type === "telegram_message" && (
        <>
          <div className="field">
            <label htmlFor={`${id}-tg-from`}>{t("Messages from")}</label>
            <select id={`${id}-tg-from`} value={trigger.config.from} onChange={(e) => onChange({ type: "telegram_message", config: { ...trigger.config, from: e.target.value as "my_chat" | "anyone" } })}>
              <option value="my_chat">{t("My chat only (the chat chosen in Apps)")}</option>
              <option value="anyone">{t("Anyone who messages the bot")}</option>
            </select>
          </div>
          <div className="field">
            <label className="check">
              <input type="checkbox" checked={trigger.config.requireFile} onChange={(e) => onChange({ type: "telegram_message", config: { ...trigger.config, requireFile: e.target.checked } })} />{" "}
              {t("Only run when the message has a photo or PDF")}
            </label>
          </div>
          <p className="muted hint">
            {t("A photo or PDF up to 5 MB becomes the file field, which an AI step can read. To reply to the sender, set a Telegram step's chat id to the trigger's chatId.")}{" "}
            <a href="#/apps">{t("Connect Telegram in Apps and turn on Receive messages")}</a>
          </p>
        </>
      )}
      {trigger.type === "meta_dm" && (
        <>
          <div className="field">
            <label htmlFor={`${id}-meta-channel`}>{t("Channel")}</label>
            <select
              id={`${id}-meta-channel`}
              value={trigger.config.channel}
              onChange={(e) => onChange({ type: "meta_dm", config: { ...trigger.config, channel: e.target.value as "messenger" | "instagram" | "both" } })}
            >
              <option value="both">{t("Messenger and Instagram")}</option>
              <option value="messenger">{t("Facebook Messenger only")}</option>
              <option value="instagram">{t("Instagram DM only")}</option>
            </select>
          </div>
          <div className="field">
            <label className="check">
              <input
                type="checkbox"
                checked={trigger.config.requireImage}
                onChange={(e) => onChange({ type: "meta_dm", config: { ...trigger.config, requireImage: e.target.checked } })}
              />{" "}
              {t("Only run when the message includes a photo")}
            </label>
          </div>
          <p className="muted hint">
            <a href="#/apps">{t("Connect Facebook Messenger & Instagram in Apps")}</a>
          </p>
        </>
      )}
      {trigger.type === "whatsapp_message" && (
        <>
          <div className="field">
            <label className="check">
              <input
                type="checkbox"
                checked={trigger.config.requireImage}
                onChange={(e) => onChange({ type: "whatsapp_message", config: { ...trigger.config, requireImage: e.target.checked } })}
              />{" "}
              {t("Only run when the message includes a photo")}
            </label>
          </div>
          <p className="muted hint">
            {t("Requires a verified Meta Business account and payment method; Meta bills per delivered message.")}{" "}
            <a href="#/apps">{t("Connect WhatsApp Cloud API in Apps")}</a>
          </p>
        </>
      )}
      {trigger.type === "payment" && (
        <fieldset>
          <legend>{t("Run when a payment is")}</legend>
          {(["paid", "refunded"] as const).map((e) => (
            <label key={e}>
              <input
                type="checkbox"
                checked={trigger.config.events.includes(e)}
                onChange={(ev) => {
                  const events = ev.target.checked ? [...trigger.config.events, e] : trigger.config.events.filter((x) => x !== e);
                  if (events.length) onChange({ type: "payment", config: { events } });
                }}
              />{" "}
              {t(e)}
            </label>
          ))}
        </fieldset>
      )}
      {trigger.type === "booking_event" && (
        <fieldset>
          <legend>{t("Run when a booking is")}</legend>
          {(["created", "rescheduled", "cancelled"] as const).map((e) => (
            <label key={e}>
              <input
                type="checkbox"
                checked={trigger.config.events.includes(e)}
                onChange={(ev) => {
                  const events = ev.target.checked ? [...trigger.config.events, e] : trigger.config.events.filter((x) => x !== e);
                  if (events.length) onChange({ type: "booking_event", config: { events } });
                }}
              />{" "}
              {bookingLabels[e]}
            </label>
          ))}
        </fieldset>
      )}
      {trigger.type === "payment_event" && (
        <fieldset>
          <legend>{t("Run when a kymavo payment is")}</legend>
          {(["confirmed", "expired"] as const).map((e) => (
            <label key={e}>
              <input
                type="checkbox"
                checked={trigger.config.events.includes(e)}
                onChange={(ev) => {
                  const events = ev.target.checked ? [...trigger.config.events, e] : trigger.config.events.filter((x) => x !== e);
                  if (events.length) onChange({ type: "payment_event", config: { events } });
                }}
              />{" "}
              {paymentEventLabels[e]}
            </label>
          ))}
        </fieldset>
      )}
      {trigger.type === "sub_workflow" && (
        <p className="muted hint">
          {t("Starts when another automation calls this slug ({slug}) with a Call another automation step.", { slug: wf.slug })}
        </p>
      )}
      {trigger.type === "email" && <EmailSource workflowId={wf.id} published={wf.trigger?.type === "email" && !!wf.live} />}
      {trigger.type === "schedule" && (
        <div className="field">
          <label htmlFor={`${id}-cron`}>{t("Cron expression (UTC)")}</label>
          <input id={`${id}-cron`} value={trigger.config.cron} onChange={(e) => onChange({ type: "schedule", config: { cron: e.target.value } })} />
        </div>
      )}
      {trigger.type === "webhook" && (
        <>
          <div className="field">
            <label htmlFor={`${id}-hmac`}>
              {t("Signing secret name")} <span className="muted">{t("(optional)")}</span>
            </label>
            <input id={`${id}-hmac`} value={trigger.config.hmacSecret ?? ""} onChange={(e) => onChange({ type: "webhook", config: { ...trigger.config, hmacSecret: e.target.value || undefined, requireTimestamp: e.target.value ? (trigger.config.hmacSecret ? trigger.config.requireTimestamp : true) : undefined } })} />
            <p className="muted hint"><a href="#/secrets">{t("Manage secrets")}</a></p>
          </div>
          {trigger.config.hmacSecret && (
            <div className="field">
              <label>
                <input type="checkbox" checked={trigger.config.requireTimestamp === true} onChange={(e) => onChange({ type: "webhook", config: { ...trigger.config, requireTimestamp: e.target.checked || undefined } })} />{" "}
                {t("Require the timestamp (recommended)")}
              </label>
              <p className="muted hint">
                {t("The caller sends X-Daloy-Timestamp (unix seconds) and signs the timestamp, a dot and the body: X-Daloy-Signature: sha256=HMAC-SHA256 of \"timestamp.body\". Calls more than 5 minutes off are refused, so a captured call cannot be replayed later.")}
              </p>
              {wf.trigger?.legacySignatureAt && !trigger.config.requireTimestamp && (
                <p role="status" className="message error">
                  {t("A call signed without a timestamp was accepted on {date}. Update the caller, then turn this on.", { date: new Date(wf.trigger.legacySignatureAt).toLocaleString() })}
                </p>
              )}
            </div>
          )}
          <div className="field">
            <label htmlFor={`${id}-event-key`}>
              {t("Event key")} <span className="muted">{t("(optional, e.g. {example}: a repeated event starts no second run)", { example: "{{trigger.event_id}}" })}</span>
            </label>
            <input id={`${id}-event-key`} value={trigger.config.eventKey ?? ""} onChange={(e) => onChange({ type: "webhook", config: { ...trigger.config, eventKey: e.target.value || undefined } })} />
          </div>
        </>
      )}
      {(trigger.type === "form" || trigger.type === "sub_workflow") && (
        <div className="a7-trigger-fields" role="group" aria-label={t(trigger.type === "sub_workflow" ? "Expected inputs" : "Form fields")}>
          <div className="a7-trigger-fields-head">
            <span className="a7-field-label">{t(trigger.type === "sub_workflow" ? "Expected inputs" : "Questions on the form")}</span>
            <span className="muted">{t(fields.length === 1 ? "1 field" : "{count} fields", { count: fields.length })}</span>
          </div>
          <div className="a7-rows">
            {fields.map((f, i) => {
              const set = (patch: Partial<FormField>) => setFields(fields.map((g, j) => (j === i ? { ...g, ...patch } : g)));
              const expanded = expandedField === i;
              return (
                <div className="a7-field-row" key={i}>
                  <button
                    type="button"
                    className="a7-field-summary"
                    aria-expanded={expanded}
                    onClick={() => setExpandedField(expanded ? null : i)}
                  >
                    <span className="a7-field-summary-name">{f.label || f.name}</span>
                    {f.required && <span className="a7-field-badge">{t("Required")}</span>}
                    <span className="a7-field-type">{t(FIELD_TYPE_LABEL[f.type] ?? f.type)}</span>
                  </button>
                  {expanded && (
                    <div className="a7-field-edit">
                      <div className="row">
                        <input aria-label={t("Field {number} name", { number: i + 1 })} value={f.name} onChange={(e) => set({ name: e.target.value })} />
                        <input aria-label={t("Field {number} label", { number: i + 1 })} value={f.label} onChange={(e) => set({ label: e.target.value })} />
                        {/* Number limits and datetime zones only exist on their own types, so changing the type drops them. */}
                        <select
                          aria-label={t("Field {number} type", { number: i + 1 })}
                          value={f.type}
                          onChange={(e) => {
                            const type = e.target.value as FormField["type"];
                            set({ type, min: undefined, max: undefined, integer: undefined, slotMinutes: undefined, timezone: type === "datetime" ? Intl.DateTimeFormat().resolvedOptions().timeZone : undefined });
                          }}
                        >
                          {(trigger.type === "sub_workflow" ? ["text", "email", "textarea", "number", "datetime", "resource"] : ["text", "email", "textarea", "number", "datetime", "resource", "file"]).map((kind) => (
                            <option key={kind} value={kind}>{t(kind)}</option>
                          ))}
                        </select>
                      </div>
                      <div className="a7-field-edit-meta">
                        <label className="check">
                          <input type="checkbox" checked={f.required} onChange={(e) => set({ required: e.target.checked })} /> {t("required")}
                        </label>
                        <button
                          type="button"
                          className="quiet"
                          onClick={() => {
                            setFields(fields.filter((_, j) => j !== i));
                            setExpandedField(null);
                          }}
                          disabled={trigger.type === "form" && fields.length === 1}
                        >
                          {t("Remove")}
                        </button>
                      </div>
                      {f.type === "number" && (
                        <div className="row">
                          <input aria-label={t("Field {number} minimum", { number: i + 1 })} type="number" step="any" placeholder={t("min")} value={f.min ?? ""} onChange={(e) => set({ min: e.target.value === "" ? undefined : Number(e.target.value) })} />
                          <input aria-label={t("Field {number} maximum", { number: i + 1 })} type="number" step="any" placeholder={t("max")} value={f.max ?? ""} onChange={(e) => set({ max: e.target.value === "" ? undefined : Number(e.target.value) })} />
                          <label className="check">
                            <input type="checkbox" checked={f.integer ?? false} onChange={(e) => set({ integer: e.target.checked || undefined })} /> {t("whole number")}
                          </label>
                        </div>
                      )}
                      {f.type === "datetime" && (
                        <div className="row">
                          <input aria-label={t("Field {number} timezone", { number: i + 1 })} placeholder="Asia/Manila" value={f.timezone ?? ""} onChange={(e) => set({ timezone: e.target.value })} />
                          <input aria-label={t("Field {number} slot minutes", { number: i + 1 })} type="number" min={1} max={1440} step={1} placeholder={t("slot minutes")} value={f.slotMinutes ?? ""} onChange={(e) => set({ slotMinutes: e.target.value === "" ? undefined : Number(e.target.value) })} />
                        </div>
                      )}
                      {f.type === "resource" && <span className="muted">{t("a resource from the Resources page")}</span>}
                      {f.type === "file" && <span className="muted">{t("photos or PDFs, up to 5 MB each, 3 per field")}</span>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <button
            type="button"
            className="a7-sm"
            onClick={() => {
              const nextIndex = fields.length;
              setFields([...fields, { name: `field_${nextIndex + 1}`, label: t("New field"), type: "text", required: false }]);
              setExpandedField(nextIndex);
            }}
          >
            + {t(trigger.type === "form" ? "Add a question" : "Add field")}
          </button>
        </div>
      )}
      {published?.webhookPath && (
        <p className="muted hint">
          {t("Webhook URL:")}{" "}
          <code>{`${location.origin}${trigger.type === "slack_message" ? "/hooks/slack/" : trigger.type === "teams_message" ? "/hooks/teams/" : trigger.type === "discord_message" ? "/hooks/discord/" : "/hooks/"}${newPath ?? published.webhookPath}`}</code>{" "}
          <button
            type="button"
            className="quiet"
            onClick={() =>
              window.confirm(t("The old URL stops working at once. Continue?")) &&
              api<{ webhookPath: string }>("POST", `/workflows/${wf.id}/webhook-url`).then((r) => setNewPath(r.webhookPath), (e: Error) => window.alert(e.message))
            }
          >
            {t("New URL")}
          </button>
        </p>
      )}
      {published && trigger.type === "form" && (
        <div className="a7-embed-card">
          <div className="a7-embed-copy">
            <strong>{t("Put the form on your website")}</strong>
            <p className="muted">{t("Paste the code where the form should show.")}</p>
            <a href={`/forms/${published.id}`}>{t("Open public form")}</a>
          </div>
          <div className="a7-embed-action">
            <FormEmbed link={`${location.origin}/forms/${published.id}`} />
          </div>
        </div>
      )}
    </section>
  );
}

/** Small stroke icons for the editor's buttons; decorative, since every button also has text or an aria-label. */
const Icon = ({ d, fill }: { d: string; fill?: boolean }) => (
  <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill={fill ? "currentColor" : "none"} stroke={fill ? "none" : "currentColor"} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);
const Play = () => <Icon fill d="M8 5.5v13l10.5-6.5z" />;
const Plus = () => <Icon d="M12 5v14M5 12h14" />;
const Cross = () => <Icon d="M6 6l12 12M18 6L6 18" />;
const Undo = () => <Icon d="M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />;
const Redo = () => <Icon d="M15 14l5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />;
const Dots = () => <Icon fill d="M5 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm7 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zm7 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z" />;
