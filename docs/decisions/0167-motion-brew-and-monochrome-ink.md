# 0167. Motion Brew integration and monochrome black ink theme

Date: 2026-12-01
Status: Accepted (extends [0166](0166-editor-doop-design.md))

## Context

kymavo combines operational dashboards, a visual automation editor, onboarding, and setup pages that benefit from consistent physical motion and deliberate safety feedback, while moving away from saturated blue accents toward a monochrome black ink aesthetic across primary actions and navigation links.

## Decisions

1. **Adopt `motion` (`motion/react`) with restrained Motion Brew primitives (`apps/web/src/motion-brew/`):**
   - Install `motion` only in `@daloy/web` (no Tailwind CSS, Three.js, GSAP, or icon pack dependencies), retaining MIT attribution for primitives adapted from Motion Brew (`Copyright (c) 2026 Md Eftakher`).
   - Honour `useReducedMotion()` (`prefers-reduced-motion: reduce`) across every animated primitive, using crisp soft-shadow surface elevation (`--shadow-card`, `--shadow-overlay`) matching the Today dashboard.
   - Components implemented under `apps/web/src/motion-brew/`:
     - `ContourLines`: 2D marching-squares monochrome black & white contour canvas with `IntersectionObserver` pause and static fallback when reduced motion is preferred. Replaces `WireTorusCanvas` in `AuthLayout.tsx` and the animated blue sky gradient plus `LiquidBlueCanvas` in `Onboarding.tsx` Steps 2 and 3.
     - `PillTabs`: critically-damped two-spring sliding pill (`stretch={0.2}`, `blur={0}` default) with `ResizeObserver` and row-top tracking across wrapped/vertical layouts, applied to `Automations.tsx`, `NewAutomation.tsx`, `Inbox.tsx`, `Conversations.tsx`, `AskRequest.tsx`, `AdminFeedback.tsx`, `Editor.tsx` (header tabs and `Diagram` / `List` switch), and `Runs.tsx` (`WorkflowHead`).
     - `ShimmerText`: linear-gradient text sheen (`useReducedMotion()` static fallback) applied to loading, checking, and AI thinking states across the console.
     - `HoldToConfirm`: pointer and keyboard (`Space`/`Enter`) press-and-hold confirmation (`duration={850}`, early-release spring drain, drawn check) integrated into `ConfirmSheet` danger prompts (`Automations.tsx`, `Knowledge.tsx`, `Apps.tsx` Lalamove, `BusinessSetup.tsx` Gmail sender, `Secrets.tsx`, `Tokens.tsx`, `Editor.tsx` delete) as well as final `DELETE`-gated actions in `Receipts.tsx` and `Conversations.tsx`.
     - `SpringAccordion` & `SpringReveal`: smooth spring disclosure controls applied to Support FAQs (`Feedback.tsx`), the active guided checklist step (`GuidedSteps.tsx`), and unpublished drafts in `Versions.tsx`.
     - `UsageRing` & `GitHubActivity`: 36-segment radial health ring using semantic ok/warning/bad tokens and interactive diagonal wave reveal, crosshair hover, and legend filtering on the `Home.tsx` Today dashboard.
     - `ToastHost` (`Toast.tsx`) & sliding highlight rows: top-center stack (up to 3 toasts) that fans on hover/focus and supports swipe-to-dismiss while starting near `top: 16px` (`y: -4`), plus shared `layoutId` row highlights inside `CommandPalette.tsx` and `Editor.tsx`'s `ContextMenu`, and `CopyMorphButton` for clipboard copy actions in `SharePanel.tsx`, `FormEmbed.tsx`, `Tokens.tsx`, and `Team.tsx`.

2. **Onboarding visual cleanup and monogram fill:**
   - Update `VectorMonogram.tsx` with hollow inner counter polygons using `fillRule="evenodd"` and fill the monogram body with translucent light blue (`rgba(59, 130, 246, 0.18)`) in `onboarding.css`.
   - Remove the decorative `New automation` and `Build with AI` preview buttons from the Onboarding identity preview card while keeping live buttons on the Today dashboard header.

3. **Monochrome black ink theme across light and dark modes:**
   - Replace blue primary buttons (`#0b66ff` / `#2563eb`) and blue UI text/links with crisp monochrome ink (`#0f131a` light / `#fafafa` dark) across `styles.css`, `home.css`, `onboarding.css`, `auth.css`, `console-shell.css`, `automations-ops.css`, `library.css`, `activity.css`, `editor.css`, `editor-overlays.css`, `workspace-admin.css`, `workspace.css`, `breadcrumb.css`, and `ai-workspace.css`.
   - Preserve third-party app logos, semantic status colors (`ok`, `warn`, `danger`/`bad`), and the Step 1 monogram tint.

## Verification

- `pnpm typecheck`, `pnpm lint`, `pnpm vitest run apps/web` (74 files, 582 tests including `motion-brew.test.tsx`, `locale-coverage.test.ts`, and `run-flow.test.ts` WCAG contrast checks), and `pnpm --filter @daloy/web build`.
- Playwright e2e verification suite updated with `holdButton` (`e2e/workspace.ts`) for real press-and-hold confirmation on destructive sheets.
