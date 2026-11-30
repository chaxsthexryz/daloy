# 0166. Doop layout for the automation editor and guided setup

Date: 2026-11-30
Status: Accepted (extends [0165](0165-editor-drawer-list-cards.md))

## Context

Commit `b50b11a` brought the right-hand step drawer structure from the Doop mock into `main`, but the rest of the editor and guided setup still reflected earlier screens: small flowchart nodes with a "Listening for live events" bar, split top toolbars, raw `{{trigger.*}}` text inside template fields, standalone Activity and Versions heads, modal Explain and Share dialogs, and a two-column template setup wizard.

## Decisions

1. **Hide technical step ids from the visible step drawer (1A):** Remove `.a7-lead` / `.a7-step-id` and the duplicate `.a7-describe` blurb from `.a7-inspector`, and place `data-step-id={step.id}` on `<section className="a7-inspector">` so automation and e2e selectors can target steps without showing internal ids to business owners.
2. **Apply the four-step vertical setup checklist to both guided flows (2B):** Use the same centered single-column checklist (`GuidedSteps.tsx`, `guided-pages.css`) across both generated-template setup (`GuidedWizard.tsx`) and office or purchase request setup (`OfficeRequests.tsx`), keeping the top-right save status and an `Edit steps` link with zero breadcrumbs anywhere.
3. **Calm canvas and unified right drawers (E1 to E5):**
   - Widen canvas cards to 300 px horizontal rows (`NODE_W = 300`, `ROW_GAP = 54`), show the bottom-left toolbar (`Undo`/`Redo`, inline zoom in Diagram mode, `Diagram` | `List`), and display only one active right drawer at a time (`inspector`, `ai`, `test`, or `explain`), sliding into an overlay sheet under 1000 px and fullscreen under 640 px.
   - Replace raw `{{...}}` inputs in `SchemaForm` and `GuidedWizard` Step 1 with `TemplateField`, rendering human-friendly data chips alongside a searchable `+ Insert data` popover while preserving underlying template strings and `[data-variable-target]` keyboard insertion.
   - Add the bottom-right `Ask kymavo` pill (plain chat icon, no brand mark) and chat drawer with plain-language step diffs (`lib/ai-diff.ts`) and canvas `New` / `Changed` badges.
   - Unify `Steps`, `Activity`, and `Versions` under the same three-column header shell (`WorkflowHead` and `Editor.tsx` header), with filterable Activity runs, collapsible draft history in Versions, centered `StepListCard` list view, grouped `AddStepPopover`, `TurnOnSheet` (`WHAT CHANGES`), and `ShareSheet`.
   - Keep `main`'s theme tokens, fonts, and light/dark colours, and keep truthful save messaging from [0165](0165-editor-drawer-list-cards.md) (never claim auto-save while draft changes require Save or Publish).

## Verification

- Unit tests (`pnpm vitest run apps/web`), `pnpm typecheck`, and `pnpm lint` cover template parsing (`variables.test.ts`, `TemplateField.test.tsx`), AI diffing (`ai-diff.test.ts`), graph layout (`graph.test.ts`), Activity/Versions helpers (`activity.test.ts`), setup checklists (`GuidedWizard.test.tsx`), and full Taglish key coverage (`locale-coverage.test.ts`).
- End-to-end Playwright specs and multi-viewport light/dark checks (`1440px`, `1024px`, `768px`, `375px`) verify desktop, tablet sheet, and phone layouts.
