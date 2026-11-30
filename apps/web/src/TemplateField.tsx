import "./editor.css";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLanguage } from "./Language";
import { Popover, Sheet } from "./Sheet";
import { parseTemplateParts, spliceAt, tokenLabel, type TemplateContext, type VariableGroup } from "./lib/variables";

export type TemplateFieldProps = {
  id?: string;
  label?: ReactNode;
  fieldLabel?: string;
  value: string;
  onChange: (value: string) => void;
  multiline?: boolean;
  rows?: number;
  required?: boolean;
  maxLength?: number;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  groups?: readonly VariableGroup[];
  triggerType?: string;
  triggerFields?: readonly { name: string; label: string }[];
  stepLabels?: ReadonlyMap<string, string>;
};

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

function buildTemplateHtml(value: string, context: TemplateContext, removeLabel: (label: string) => string): { html: string; signature: string } {
  const parts = parseTemplateParts(value, context);
  const signature = parts.map((p) => (p.kind === "text" ? `T:${p.text}` : `K:${p.ref}:${p.label}`)).join("\u0000");
  const html = parts
    .map((p) => {
      if (p.kind === "text") return escapeHtml(p.text);
      const chipLabel = escapeHtml(p.label);
      const tokenAttr = escapeHtml(p.ref);
      const rmAttr = escapeHtml(removeLabel(p.label));
      return `<span class="a7-data-chip" contenteditable="false" data-token="${tokenAttr}" title="${tokenAttr}"><span class="a7-data-chip-label">${chipLabel}</span><button type="button" class="a7-data-chip-x" tabindex="-1" aria-label="${rmAttr}">&times;</button></span>`;
    })
    .join("");
  return { html, signature };
}

function nodeRawLength(node: Node): number {
  if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? "").replace(/\u00A0/g, " ").length;
  if (node instanceof HTMLElement && node.dataset.token !== undefined) return node.dataset.token.length;
  if (node.nodeName === "BR") return 1;
  let sum = 0;
  for (const child of node.childNodes) sum += nodeRawLength(child);
  return sum;
}

/** Serializes the contentEditable DOM back to raw `{{...}}` template text. */
export function serializeTemplateDom(root: HTMLElement): string {
  let out = "";
  const children = [...root.childNodes];
  for (let i = 0; i < children.length; i++) {
    const node = children[i]!;
    if (node.nodeType === Node.TEXT_NODE) {
      out += (node.textContent ?? "").replace(/\u00A0/g, " ");
    } else if (node instanceof HTMLElement && node.dataset.token !== undefined) {
      out += node.dataset.token;
    } else if (node.nodeName === "BR") {
      const isTrailingSentinel = i === children.length - 1 && out.endsWith("\n");
      if (!isTrailingSentinel) out += "\n";
    } else if (node instanceof HTMLElement) {
      if ((node.tagName === "DIV" || node.tagName === "P") && out.length > 0 && !out.endsWith("\n")) {
        out += "\n";
      }
      out += serializeTemplateDom(node);
    }
  }
  return out;
}

function getRawOffset(root: HTMLElement, container: Node, offset: number): number {
  if (container === root) {
    let total = 0;
    for (let i = 0; i < offset && i < root.childNodes.length; i++) {
      total += nodeRawLength(root.childNodes[i]!);
    }
    return total;
  }
  let total = 0;
  const walk = (parent: Node): boolean => {
    for (const child of parent.childNodes) {
      if (child === container) {
        if (child.nodeType === Node.TEXT_NODE) {
          total += (child.textContent ?? "").slice(0, offset).replace(/\u00A0/g, " ").length;
        } else {
          for (let i = 0; i < offset && i < child.childNodes.length; i++) total += nodeRawLength(child.childNodes[i]!);
        }
        return true;
      }
      if (child instanceof HTMLElement && child.dataset.token !== undefined) {
        if (child.contains(container)) {
          total += child.dataset.token.length;
          return true;
        }
        total += child.dataset.token.length;
        continue;
      }
      if (child.contains(container)) {
        if (walk(child)) return true;
      } else {
        total += nodeRawLength(child);
      }
    }
    return false;
  };
  walk(root);
  return total;
}

function getSelectionOffsets(root: HTMLElement): { start: number; end: number } | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
  const start = getRawOffset(root, range.startContainer, range.startOffset);
  const end = range.collapsed ? start : getRawOffset(root, range.endContainer, range.endOffset);
  return start <= end ? { start, end } : { start: end, end: start };
}

function setCaretRawOffset(root: HTMLElement, targetOffset: number) {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  let remaining = Math.max(0, targetOffset);

  const children = [...root.childNodes];
  for (let i = 0; i < children.length; i++) {
    const child = children[i]!;
    if (child.nodeType === Node.TEXT_NODE) {
      const len = (child.textContent ?? "").length;
      if (remaining <= len) {
        range.setStart(child, remaining);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
        return;
      }
      remaining -= len;
    } else if (child instanceof HTMLElement && child.dataset.token !== undefined) {
      const len = child.dataset.token.length;
      if (remaining === 0) {
        range.setStart(root, i);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
        return;
      }
      if (remaining <= len) {
        const next = children[i + 1];
        if (next && next.nodeType === Node.TEXT_NODE) {
          range.setStart(next, 0);
        } else {
          range.setStart(root, i + 1);
        }
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
        return;
      }
      remaining -= len;
    } else {
      const len = nodeRawLength(child);
      if (remaining <= len) {
        range.setStart(root, i + 1);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
        return;
      }
      remaining -= len;
    }
  }
  range.selectNodeContents(root);
  range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
}

function adjacentToken(root: HTMLElement, range: Range, dir: "backward" | "forward"): HTMLElement | null {
  if (!range.collapsed) return null;
  let node: Node | null = null;
  if (range.startContainer.nodeType === Node.TEXT_NODE) {
    const text = range.startContainer.textContent ?? "";
    if (dir === "backward" && range.startOffset === 0) node = range.startContainer.previousSibling;
    if (dir === "forward" && range.startOffset === text.length) node = range.startContainer.nextSibling;
  } else if (range.startContainer === root) {
    node = dir === "backward" ? (range.startOffset > 0 ? root.childNodes[range.startOffset - 1] ?? null : null) : root.childNodes[range.startOffset] ?? null;
  }
  while (node && node.nodeType === Node.TEXT_NODE && (node.textContent ?? "") === "") {
    node = dir === "backward" ? node.previousSibling : node.nextSibling;
  }
  return node instanceof HTMLElement && node.dataset.token !== undefined ? node : null;
}

/**
 * Renders `{{...}}` template references as inline human-friendly data chips alongside editable text,
 * keeping raw `{{...}}` syntax in the persisted value and preserving `[data-variable-target]` compatibility.
 */
export function TemplateField({
  id,
  label,
  fieldLabel,
  value,
  onChange,
  multiline = false,
  rows = 4,
  required = false,
  maxLength,
  placeholder,
  disabled = false,
  className,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  "aria-describedby": ariaDescribedBy,
  groups,
  triggerType,
  triggerFields,
  stepLabels,
}: TemplateFieldProps) {
  const { t } = useLanguage();
  const [phone, setPhone] = useState(() => typeof matchMedia === "function" && matchMedia("(max-width: 799.98px)").matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const q = matchMedia("(max-width: 799.98px)");
    const on = () => setPhone(q.matches);
    on();
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  const autoId = useId();
  const labelId = `${autoId}-label`;
  const editorRef = useRef<HTMLDivElement>(null);
  const lastEmittedRef = useRef(value);
  const lastSignatureRef = useRef("");
  const pendingCaretRef = useRef<number | null>(null);
  const selectionRef = useRef<{ start: number; end: number } | null>(null);

  const [popoverAt, setPopoverAt] = useState<{ x: number; y: number } | null>(null);
  const [openSheet, setOpenSheet] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const stepsList = useMemo(
    () => (stepLabels ? [...stepLabels.entries()].map(([stepId, stepTitle]) => ({ id: stepId, label: stepTitle })) : undefined),
    [stepLabels],
  );
  const templateContext = useMemo<TemplateContext>(
    () => ({ groups, triggerType, triggerFields, steps: stepsList }),
    [groups, triggerType, triggerFields, stepsList],
  );

  const { html: nextHtml, signature } = useMemo(
    () => buildTemplateHtml(value, templateContext, (chipLabel) => t("Remove {name}", { name: chipLabel })),
    [value, templateContext, t],
  );

  const htmlMemoRef = useRef<{ html: { __html: string }; value: string; signature: string } | null>(null);
  if (!htmlMemoRef.current || value !== lastEmittedRef.current || signature !== lastSignatureRef.current) {
    htmlMemoRef.current = { html: { __html: nextHtml }, value, signature };
    lastEmittedRef.current = value;
    lastSignatureRef.current = signature;
  }

  useLayoutEffect(() => {
    const el = editorRef.current;
    if (!el || pendingCaretRef.current === null) return;
    const caret = pendingCaretRef.current;
    pendingCaretRef.current = null;
    if (document.activeElement !== el) el.focus();
    setCaretRawOffset(el, caret);
    selectionRef.current = { start: caret, end: caret };
  }, [value, nextHtml]);

  const latestRef = useRef({ value, onChange, multiline, maxLength, templateContext });
  latestRef.current = { value, onChange, multiline, maxLength, templateContext };

  const applyRawUpdate = (nextRaw: string, caret: number, focusAfter = false) => {
    const bounded = latestRef.current.maxLength !== undefined ? nextRaw.slice(0, latestRef.current.maxLength) : nextRaw;
    pendingCaretRef.current = Math.min(caret, bounded.length);
    selectionRef.current = { start: pendingCaretRef.current, end: pendingCaretRef.current };
    // Force DOM rebuild on next render so chips match the updated value.
    lastEmittedRef.current = "\u0000__force_sync__";
    latestRef.current.onChange(bounded);
    if (focusAfter) {
      setTimeout(() => {
        const el = editorRef.current;
        if (!el) return;
        el.focus();
        if (pendingCaretRef.current !== null) {
          setCaretRawOffset(el, pendingCaretRef.current);
          pendingCaretRef.current = null;
        }
      }, 0);
    }
  };

  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    const onInsertVar = (e: Event) => {
      const ref = (e as CustomEvent<{ ref?: string }>).detail?.ref;
      if (!ref) return;
      const cur = latestRef.current.value;
      const sel = selectionRef.current ?? { start: cur.length, end: cur.length };
      const { value: next, caret } = spliceAt(cur, ref, sel.start, sel.end);
      applyRawUpdate(next, caret, true);
    };
    el.addEventListener("daloy-insert-var", onInsertVar);
    return () => el.removeEventListener("daloy-insert-var", onInsertVar);
  }, []);

  const saveSelection = () => {
    const el = editorRef.current;
    if (!el) return;
    const sel = getSelectionOffsets(el);
    if (sel) selectionRef.current = sel;
  };

  const handleInput = () => {
    const el = editorRef.current;
    if (!el) return;
    let raw = serializeTemplateDom(el);
    if (!multiline) raw = raw.replace(/\r?\n/g, " ");
    const sel = getSelectionOffsets(el);
    if (sel) selectionRef.current = sel;

    const parts = parseTemplateParts(raw, templateContext);
    const tokenCount = parts.filter((p) => p.kind === "token").length;
    const domChipCount = el.querySelectorAll("[data-token]").length;
    const needsChipSync = tokenCount !== domChipCount;

    if (needsChipSync) {
      pendingCaretRef.current = sel ? sel.end : raw.length;
      lastEmittedRef.current = "\u0000__force_sync__";
    } else {
      lastEmittedRef.current = raw;
      lastSignatureRef.current = buildTemplateHtml(raw, templateContext, (chipLabel) => t("Remove {name}", { name: chipLabel })).signature;
    }
    onChange(raw);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const el = editorRef.current;
    if (!el || disabled) return;

    if (e.key === "Enter") {
      e.preventDefault();
      if (!multiline) return;
      const sel = getSelectionOffsets(el) ?? selectionRef.current ?? { start: value.length, end: value.length };
      const { value: next, caret } = spliceAt(value, "\n", sel.start, sel.end);
      applyRawUpdate(next, caret);
      return;
    }

    if (e.key === "Backspace" || e.key === "Delete") {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        const tokenEl = adjacentToken(el, range, e.key === "Backspace" ? "backward" : "forward");
        if (tokenEl) {
          e.preventDefault();
          const tokenStart = getRawOffset(el, el, [...el.childNodes].indexOf(tokenEl));
          tokenEl.remove();
          const next = serializeTemplateDom(el);
          applyRawUpdate(next, tokenStart);
        }
      }
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.preventDefault();
    const text = e.clipboardData.getData("text/plain");
    const clean = multiline ? text.replace(/\r\n/g, "\n") : text.replace(/\r?\n/g, " ");
    const el = editorRef.current;
    const sel = (el && getSelectionOffsets(el)) ?? selectionRef.current ?? { start: value.length, end: value.length };
    const { value: next, caret } = spliceAt(value, clean, sel.start, sel.end);
    applyRawUpdate(next, caret);
  };

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const removeBtn = target.closest(".a7-data-chip-x");
    if (removeBtn) {
      e.preventDefault();
      const chip = removeBtn.closest<HTMLElement>("[data-token]");
      const el = editorRef.current;
      if (!chip || !el) return;
      const idx = [...el.childNodes].indexOf(chip);
      const tokenStart = idx >= 0 ? getRawOffset(el, el, idx) : 0;
      chip.remove();
      const next = serializeTemplateDom(el);
      applyRawUpdate(next, tokenStart, true);
      return;
    }
    saveSelection();
  };

  const openPicker = (button: HTMLButtonElement) => {
    saveSelection();
    setQuery("");
    setActiveIndex(0);
    if (phone) {
      setOpenSheet(true);
    } else {
      const rect = button.getBoundingClientRect();
      setPopoverAt({ x: rect.left, y: rect.bottom });
    }
  };

  const closePicker = () => {
    setPopoverAt(null);
    setOpenSheet(false);
  };

  const pickRef = (ref: string) => {
    closePicker();
    const sel = selectionRef.current ?? { start: value.length, end: value.length };
    const { value: next, caret } = spliceAt(value, ref, sel.start, sel.end);
    applyRawUpdate(next, caret, true);
  };

  const filteredGroups = useMemo(() => {
    if (!groups) return [];
    const q = query.trim().toLowerCase();
    return groups
      .map((g) => {
        const heading =
          g.kind === "trigger"
            ? triggerType === "form"
              ? t("From the form")
              : t("From the trigger")
            : t("From {id}", { id: stepLabels?.get(g.id) ?? g.id });
        const items = g.items
          .map((item) => ({
            ...item,
            humanLabel: tokenLabel(item.ref, templateContext).label,
          }))
          .filter(
            (item) =>
              !q ||
              item.humanLabel.toLowerCase().includes(q) ||
              item.label.toLowerCase().includes(q) ||
              item.ref.toLowerCase().includes(q) ||
              (item.preview?.toLowerCase().includes(q) ?? false),
          );
        return { ...g, heading, items };
      })
      .filter((g) => g.items.length > 0);
  }, [groups, query, triggerType, stepLabels, templateContext, t]);

  const flatItems = useMemo(() => filteredGroups.flatMap((g) => g.items), [filteredGroups]);

  const pickerBody = (
    <div
      className="a7-insert-popover"
      onKeyDown={(e) => {
        if (flatItems.length === 0) return;
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setActiveIndex((i) => (i + 1) % flatItems.length);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          setActiveIndex((i) => (i - 1 + flatItems.length) % flatItems.length);
        } else if (e.key === "Enter" && (e.target as HTMLElement).tagName !== "BUTTON") {
          e.preventDefault();
          const chosen = flatItems[activeIndex] ?? flatItems[0];
          if (chosen) pickRef(chosen.ref);
        }
      }}
    >
      <input
        type="search"
        autoFocus
        className="a7-insert-search"
        aria-label={t("Search data")}
        placeholder={t("Search data")}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActiveIndex(0);
        }}
      />
      {filteredGroups.length === 0 ? (
        <p className="muted hint">{groups && groups.length > 0 ? t("No matching data.") : t("Nothing comes before this step yet.")}</p>
      ) : (
        <div className="a7-insert-groups">
          {filteredGroups.map((g) => (
            <div key={g.id} className="a7-insert-group" role="group" aria-label={g.heading}>
              <h4>
                {g.heading}
                {g.sampled && g.items.some((item) => item.preview !== undefined) && ` · ${t("sample values")}`}
              </h4>
              <ul>
                {g.items.map((item) => {
                  const idx = flatItems.indexOf(item);
                  return (
                    <li key={item.ref}>
                      <button
                        type="button"
                        className={`a7-insert-item${idx === activeIndex ? " is-active" : ""}`}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => pickRef(item.ref)}
                        aria-label={t("Insert {reference}", { reference: item.ref })}
                      >
                        <span className="a7-insert-name">{item.humanLabel}</span>
                        {item.preview !== undefined && <span className="a7-insert-preview">{item.preview}</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  const computedLabelledBy = ariaLabelledBy ?? (label ? labelId : undefined);
  const canInsert = Boolean(groups);

  return (
    <div className={`a7-template-wrap${className ? ` ${className}` : ""}`}>
      {(label || canInsert) && (
        <div className="a7-field-head">
          {label ? (
            <label id={labelId} htmlFor={id} onClick={() => editorRef.current?.focus()}>
              {label}
            </label>
          ) : (
            <span />
          )}
          {canInsert && (
            <button
              type="button"
              className="a7-insert-trigger"
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => openPicker(e.currentTarget)}
            >
              + {t("Insert data")}
            </button>
          )}
        </div>
      )}
      <div
        ref={editorRef}
        id={id}
        role="textbox"
        tabIndex={disabled ? -1 : 0}
        contentEditable={!disabled}
        suppressContentEditableWarning
        data-variable-target=""
        data-template-field=""
        data-field-label={fieldLabel}
        data-value={value}
        data-placeholder={placeholder}
        aria-multiline={multiline || undefined}
        aria-required={required || undefined}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabel ? undefined : computedLabelledBy}
        aria-describedby={ariaDescribedBy}
        className={`a7-template-input${multiline ? " is-multiline" : ""}`}
        style={multiline ? { minHeight: `${Math.max(3, rows) * 1.45 + 1}em` } : undefined}
        onInput={handleInput}
        onKeyDown={handleKeyDown}
        onKeyUp={saveSelection}
        onMouseUp={saveSelection}
        onBlur={saveSelection}
        onPaste={handlePaste}
        onClick={handleClick}
        dangerouslySetInnerHTML={htmlMemoRef.current.html}
      />
      {popoverAt && (
        <Popover title={t("Insert data")} hideTitle at={popoverAt} className="a7-insert-dialog" onClose={closePicker}>
          {pickerBody}
        </Popover>
      )}
      {openSheet && (
        <Sheet title={t("Insert data")} onClose={closePicker}>
          {pickerBody}
        </Sheet>
      )}
    </div>
  );
}
