import { translate, type Language } from "./lib/locale";
import { useLanguage } from "./Language";
import { destination, stepEntry, triggerEntry, triggerLabel, markText, type Step } from "@daloy/engine";
import { AppMark } from "./AppMark";
import { BaseEdge, Background, Controls, EdgeLabelRenderer, getBezierPath, getSmoothStepPath, Handle, Position, ReactFlow, useNodesInitialized, useReactFlow, useViewport, type ConnectionLineComponentProps, type Edge, type EdgeProps, type FitViewOptions, type Node, type NodeProps } from "@xyflow/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toFlow, type Draft, type RunEdgeData, type StepNodeData } from "./lib/graph";
import { runFlow, STATUS, type FlowRun } from "./lib/run-flow";

/** What a node shows under its title: who or where the step acts on, from the catalog. */
function whereLine(step: Step, data: StepNodeData, language: Language): string {
  return destination(step, { language, trigger: data.context, chosen: data.chosen, steps: data.steps });
}

/** The state in words and a symbol under the title, shown whenever a run is drawn. Colour only adds to it. */
function Status({ status }: { status: StepNodeData["status"] }) {
  const { t } = useLanguage();
  if (!status) return null;
  const s = STATUS[status];
  return (
    <span className="node-status">
      <span aria-hidden="true">{s.symbol}</span> {t(s.label)}
    </span>
  );
}

const nodeClass = (base: string, status: StepNodeData["status"]) => (status ? `${base} run-${status}` : base);

function TriggerNode({ data }: NodeProps<Node<StepNodeData, "trigger">>) {
  const { t, language } = useLanguage();
  const entry = triggerEntry(data.trigger!.type);
  return (
    <div className={nodeClass("node trigger-node", data.status)}>
      <span className="node-type node-app"><AppMark decorative mark={entry.mark} name={markText(entry, language)} size={24} />{t("Trigger")}</span>
      <span className="node-title">{triggerLabel(data.trigger!.type, language)}</span>
      <Status status={data.status} />
      <Handle type="source" position={Position.Bottom} isConnectable={false} />
    </div>
  );
}

function StepNode({ data }: NodeProps<Node<StepNodeData, "step">>) {
  const { t, language } = useLanguage();
  const step = data.step!;
  const entry = stepEntry(step.type);
  return (
    <div className={nodeClass("node", data.status)}>
      <Handle type="target" position={Position.Top} isConnectable={false} />
      <span className="node-type node-app"><AppMark decorative mark={entry.mark} name={markText(entry, language)} size={24} />{entry.app ? entry.app[language] : t("kymavo")}</span>
      <span className="node-title">{entry.action[language]}</span>
      {step.note && <span className="node-note">{step.note}</span>}
      <span className="node-summary">{whereLine(step, data, language)}</span>
      <span className="node-id">{step.id}</span>
      <Status status={data.status} />
      {data.branches ? (
        data.branches.map((b, i) => (
          <Handle key={b} id={b} type="source" position={Position.Bottom} isConnectable={false} style={{ left: `${((i + 1) / (data.branches!.length + 1)) * 100}%` }} />
        ))
      ) : data.hasFailedEdge ? (
        <>
          <Handle type="source" position={Position.Bottom} isConnectable={false} style={{ left: "33%" }} />
          <Handle key="failed" id="failed" type="source" position={Position.Bottom} isConnectable={false} style={{ left: "67%" }} />
        </>
      ) : (
        <Handle type="source" position={Position.Bottom} isConnectable={false} />
      )}
    </div>
  );
}

/** True when the visitor asked for less motion. SVG animateMotion ignores CSS media queries, so the edge asks here. */
function useReducedMotion() {
  const [reduced, setReduced] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const q = matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduced(q.matches);
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  return reduced;
}

/** A normal edge that takes the run's state: solid green when taken, dashed when not, and a dot travelling along it while work flows in. */
function RunEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, label, data }: EdgeProps<Edge<RunEdgeData>>) {
  const [path, labelX, labelY] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  const reduced = useReducedMotion();
  const state = data?.state ?? "idle";
  return (
    <>
      <BaseEdge id={id} path={path} label={label} labelX={labelX} labelY={labelY} className={`run-edge ${state}`} data-state={state} />
      {state === "flowing" && !reduced && (
        <circle r={4} className="run-dot">
          <animateMotion dur="1.2s" repeatCount="indefinite" path={path} calcMode="linear" />
        </circle>
      )}
    </>
  );
}

/** Editor node data: the shared node data plus the step's place in the list, an app it still needs, and open add exits. */
export type EditorNodeData = StepNodeData & {
  index?: number;
  needsApp?: string;
  openExits?: { on?: string }[];
  hasConnectedOut?: boolean;
  onAdd?: (on: string | undefined, at: { x: number; y: number }) => void;
  showHint?: boolean;
};

function EditorTriggerNode({ data }: NodeProps<Node<EditorNodeData, "trigger">>) {
  const { t, language } = useLanguage();
  const entry = triggerEntry(data.trigger!.type);
  return (
    <div className={nodeClass("node a7-node a7-card-node trigger-node", data.status)}>
      <span className="a7-card-icon" data-tint aria-hidden="true">
        <AppMark decorative mark={entry.mark} name={markText(entry, language)} size={20} />
      </span>
      <span className="a7-card-body">
        <span className="a7-card-kicker a7-when">{t("When")}</span>
        <span className="node-title">{triggerLabel(data.trigger!.type, language)}</span>
        <Status status={data.status} />
      </span>
      {data.needsApp && <span className="a7-node-note a7-warn">{t("Connect {app}", { app: t(data.needsApp) })}</span>}
      <Handle type="source" position={Position.Bottom} isConnectable={false} />
      {!!data.openExits?.length && data.onAdd && (
        <div className="a7-exit-adds nodrag nopan">
          <button
            type="button"
            className="a7-leaf-add"
            aria-label={t("Add a step at the start")}
            onClick={(e) => {
              e.stopPropagation();
              const r = e.currentTarget.getBoundingClientRect();
              data.onAdd!(undefined, { x: r.left, y: r.bottom });
            }}
          >
            <span aria-hidden="true">+</span>
          </button>
          {data.showHint && <span className="a7-canvas-hint">{t("Click a step to change it")}</span>}
        </div>
      )}
    </div>
  );
}

function EditorStepNode({ data }: NodeProps<Node<EditorNodeData, "step">>) {
  const { t, language } = useLanguage();
  const step = data.step!;
  const entry = stepEntry(step.type);
  return (
    <div className={nodeClass(`node a7-node a7-card-node${data.needsApp ? " a7-needs-app" : ""}${step.disabled ? " node-off" : ""}${data.aiBadge ? ` a7-ai-${data.aiBadge}` : ""}`, data.status)}>
      <Handle type="target" position={Position.Top} isConnectableStart={false} />
      <span className="a7-card-icon" aria-hidden="true">
        <AppMark decorative mark={entry.mark} name={markText(entry, language)} size={20} />
      </span>
      <span className="a7-card-body">
        <span className="a7-card-kicker">{entry.app ? entry.app[language] : t("kymavo")}</span>
        <span className="node-title">{entry.action[language]}</span>
        {step.note && <span className="node-note">{step.note}</span>}
        <Status status={data.status} />
      </span>
      {data.aiBadge && (
        <span className={`a7-ai-pill ${data.aiBadge}`}>
          {t(data.aiBadge === "new" ? "New" : "Changed")}
        </span>
      )}
      {!data.aiBadge && step.disabled && <span className="a7-node-note node-off-tag">{t("Turned off")}</span>}
      {!data.aiBadge && !step.disabled && data.needsApp && <span className="a7-node-note a7-warn">{t("Connect {app}", { app: t(data.needsApp) })}</span>}
      {data.branches ? (
        data.branches.map((b, i) => (
          <Handle key={b} id={b} type="source" position={Position.Bottom} title={t("Drag from here to connect {branch}", { branch: t(b) })} style={{ left: `${((i + 1) / (data.branches!.length + 1)) * 100}%` }} />
        ))
      ) : data.hasFailedEdge ? (
        <>
          <Handle type="source" position={Position.Bottom} title={t("Drag from here to connect")} style={{ left: "33%" }} />
          <Handle key="failed" id="failed" type="source" position={Position.Bottom} title={t("Drag from here to connect {branch}", { branch: t("failed") })} style={{ left: "67%" }} />
        </>
      ) : (
        <Handle type="source" position={Position.Bottom} title={t("Drag from here to connect")} />
      )}
      {!!data.openExits?.length && data.onAdd && (
        <div
          className={
            data.hasConnectedOut && data.openExits.some((e) => e.on)
              ? "a7-exit-adds a7-exit-adds-side nodrag nopan"
              : "a7-exit-adds nodrag nopan"
          }
        >
          {data.openExits.map((exit) => (
            <button
              key={exit.on ?? "next"}
              type="button"
              className={exit.on ? "a7-branch-add" : "a7-leaf-add"}
              data-branch={exit.on}
              aria-label={
                exit.on
                  ? t("Add a step on {branch} after {step}", { branch: t(exit.on), step: step.id })
                  : t("Add a step after {step}", { step: step.id })
              }
              onClick={(e) => {
                e.stopPropagation();
                const r = e.currentTarget.getBoundingClientRect();
                data.onAdd!(exit.on, { x: r.left, y: r.bottom });
              }}
            >
              {exit.on ? `+ ${t(exit.on)}` : <span aria-hidden="true">+</span>}
            </button>
          ))}
          {data.showHint && !data.branches && !data.hasFailedEdge && (
            <span className="a7-canvas-hint">{t("Click a step to change it")}</span>
          )}
        </div>
      )}
    </div>
  );
}

/** The editor's edge: square corners, the branch as a coloured pill, and the run state when a test run is drawn. */
function EditorEdge({ id, source, target, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, label, data }: EdgeProps<Edge<Partial<RunEdgeData> & { on?: string; pairIndex?: number; pairCount?: number; insert?: (at: { x: number; y: number }) => void }>>) {
  const { t } = useLanguage();
  const [path, labelX, labelY] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 0 });
  const reduced = useReducedMotion();
  const state = data?.state;
  // On vertical branches (same node column), keep the pill high and the + low so they never touch.
  const inline = Boolean(label && Math.abs(sourceX - targetX) < 60);
  const pairCount = data?.pairCount ?? 1;
  const pairIndex = data?.pairIndex ?? 0;
  const basePillY = inline ? sourceY + Math.min(20, Math.round((targetY - sourceY) * 0.28)) : labelY;
  const pillY = pairCount > 1 ? basePillY + (pairIndex - (pairCount - 1) / 2) * 22 : basePillY;
  const plus = inline
    ? { x: targetX, y: targetY - Math.min(18, Math.round((targetY - sourceY) * 0.26)) }
    : label
      ? { x: targetX, y: (labelY + 12 + targetY) / 2 }
      : { x: labelX, y: labelY };
  return (
    <>
      <BaseEdge id={id} path={path} className={state ? `run-edge ${state}` : "a7-edge"} data-state={state} />
      {label && (
        <EdgeLabelRenderer>
          <span className="a7-branch nodrag nopan" data-branch={data?.on} style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${pillY}px)` }}>
            {label}
          </span>
        </EdgeLabelRenderer>
      )}
      {data?.insert && pairIndex === 0 && (
        <EdgeLabelRenderer>
          <button
            type="button"
            className="a7-insert nodrag nopan"
            aria-label={source === "trigger" ? t("Add a step at the start") : t("Add a step between {from} and {to}", { from: source, to: target })}
            style={{ transform: `translate(-50%, -50%) translate(${plus.x}px, ${plus.y}px)` }}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              data.insert!({ x: r.left, y: r.bottom });
            }}
          >
            <span aria-hidden="true">+</span>
          </button>
        </EdgeLabelRenderer>
      )}
      {state === "flowing" && !reduced && (
        <circle r={4} className="run-dot">
          <animateMotion dur="1.2s" repeatCount="indefinite" path={path} calcMode="linear" />
        </circle>
      )}
    </>
  );
}

/** While a connection is dragged from a step's dot: a dashed line and a dashed box the size of a step where it would land. */
export function DropLine({ fromX, fromY, toX, toY }: ConnectionLineComponentProps) {
  return (
    <g className="a7-drop">
      <path d={`M${fromX},${fromY} L${toX},${toY}`} />
      <rect x={toX - 150} y={toY} width={300} height={64} rx={14} />
    </g>
  );
}

export const editorNodeTypes = { trigger: EditorTriggerNode, step: EditorStepNode };
export const editorEdgeTypes = { editor: EditorEdge };

/** Keeps React Flow diagram centered and fitted when switching views, resizing, or opening/closing drawers. */
export function FlowAutoFit({ triggerKey, fitOptions }: { triggerKey: string; fitOptions: FitViewOptions }) {
  const { fitView } = useReactFlow();
  const initialized = useNodesInitialized();
  const lastSize = useRef<{ w: number; h: number } | null>(null);

  useEffect(() => {
    if (!initialized) return;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        void fitView(fitOptions);
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [initialized, triggerKey, fitView, fitOptions]);

  useEffect(() => {
    const el = document.querySelector<HTMLElement>(".react-flow");
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect || rect.width === 0 || rect.height === 0) return;
      const prev = lastSize.current;
      if (prev && Math.abs(prev.w - rect.width) < 4 && Math.abs(prev.h - rect.height) < 4) return;
      lastSize.current = { w: rect.width, h: rect.height };
      requestAnimationFrame(() => void fitView(fitOptions));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitView, fitOptions]);

  return null;
}

/** Zoom out, zoom level, zoom in, and fit pill for the bottom-left toolbar. */
export function ZoomBar() {
  const { t } = useLanguage();
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  const { zoom } = useViewport();
  return (
    <div className="a7-zoom">
      <button type="button" aria-label={t("Zoom Out")} onClick={() => void zoomOut()}>
        <span aria-hidden="true">−</span>
      </button>
      <span className="a7-zoom-level">{Math.round(zoom * 100)}%</span>
      <button type="button" aria-label={t("Zoom In")} onClick={() => void zoomIn()}>
        <span aria-hidden="true">+</span>
      </button>
      <button
        type="button"
        className="a7-fit"
        onClick={() =>
          void fitView({ maxZoom: 1, minZoom: 0.25, padding: { top: "36px", right: "24px", bottom: "84px", left: "24px" } })
        }
      >
        {t("Fit")}
      </button>
    </div>
  );
}

/** React Flow supplies this wording itself, so it needs the workspace language too. */
export function flowAriaLabels(language: Language) {
  const t = (source: string) => translate(language, source);
  return {
    "node.a11yDescription.default": t("Press enter or space to select a node. Press delete to remove it and escape to cancel."),
    "node.a11yDescription.keyboardDisabled": t("Press enter or space to select a node. You can then use the arrow keys to move the node around. Press delete to remove it and escape to cancel."),
    "edge.a11yDescription.default": t("Press enter or space to select an edge. You can then press delete to remove it or escape to cancel."),
    "controls.ariaLabel": t("Control Panel"),
    "controls.zoomIn.ariaLabel": t("Zoom In"),
    "controls.zoomOut.ariaLabel": t("Zoom Out"),
    "controls.fitView.ariaLabel": t("Fit View"),
    "controls.interactive.ariaLabel": t("Toggle Interactivity"),
    "minimap.ariaLabel": t("Mini Map"),
    "handle.ariaLabel": t("Handle"),
  };
}

export const nodeTypes = { trigger: TriggerNode, step: StepNode };
export const edgeTypes = { run: RunEdge };

/**
 * The path one run took through its definition, read only. The run page uses it; polling comes from useRun. In the console
 * it follows the theme chosen in Settings (html data-theme); the light-only public demo fixes colorMode.
 */
export function RunFlow({ draft, run, colorMode }: { draft: Draft; run: FlowRun | null; colorMode?: "light" }) {
  const { language } = useLanguage();
  const flow = useMemo(() => toFlow(draft, null, runFlow(draft, run), language), [draft, run, language]);
  return (
    <div className="run-canvas">
      <ReactFlow
        ariaLabelConfig={flowAriaLabels(language)}
        nodes={flow.nodes}
        edges={flow.edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        zoomOnScroll={false}
        preventScrolling={false}
        colorMode={colorMode ?? (document.documentElement.dataset.theme === "dark" ? "dark" : "light")}
        fitView
        fitViewOptions={{ maxZoom: 1 }}
        proOptions={{ hideAttribution: true }}
      >
        <Background />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}
