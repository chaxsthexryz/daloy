# 0165. Editor drawer as list cards, actions in menus, no breadcrumbs

## Context

The owner redesigned the step editor in Doop (canvas WSnChOZVTE, frames 12 to 24) and asked for it on main, in main's styling, working on every screen size. The frames show the step panel with an icon header, the step's settings in one bordered list card (label on the left, control on the right, like the Settings page), and Test this step beside Done in a footer. Link-style actions became buttons. The owner also asked for no breadcrumbs anywhere.

## Options

1. Restyle the existing panel only (CSS), keeping every control where it was.
2. Follow the frames: move controls into a header menu, a list card and a footer, and drop breadcrumbs.

## Decision

Option 2, using main's tokens and fonts.

- Step panel: app icon, "Step N · App" and the step name in the header; a ⋯ button opens the same menu as a right click on the step (now with Move up and Move down); an × closes it.
- "If this step fails" and "Note" sit in one list card. The note box opens from Add note, or shows when the step already has a note.
- "Test this step" moved to a footer pinned to the bottom of the panel, beside Done. "Try this step for real" stays with the last test result.
- Header: Test run and Publish stay as buttons. Explain this flow, Share and Save moved into a ⋯ menu (More actions). The phone layout keeps its own Save, Publish and More buttons.
- Under 1000px the selected step opens over the canvas as a drawer from the right (440px), full screen under 640px. Before, between 800px and 999px it stacked under the canvas.
- Panel width: 360px from 1000px, 420px from 1280px.
- Run page: "Explain in simpler words" and "Details for a technician" are rows with a button or a Show marker.
- Breadcrumbs are gone from every page, including the single run, Rooms and slots, and the office request preview. This replaces the "deeper pages keep theirs" rule in decision 0164; the sidebar and the page's own tabs are the way back.

## Consequences

- Save, Share and Explain take one more click on a wide screen.
- The editor never claims that changes save themselves: the draft still saves from Save or Publish.
- End-to-end tests open the More actions or Step actions menu where they used to click a header or panel button.
