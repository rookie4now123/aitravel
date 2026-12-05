# Continuous UI Animation Spec — Desktop Apps

Core Principle: When the interface changes state, the element acted upon morphs and moves into the next state instead of disappearing and reappearing. Preserve spatial orientation without changing resting layouts or existing functionality.

## 1. Scope and Process
1. **Scope:** Work within the existing codebase, tech stack, components, design tokens, and layout. Keep existing function, displayed content, and final resting positions—change only the transition. Never build demo setups or add third-party dependencies/alter routing without asking.
2. **Take stock:** Read windows, routes, split panes, panels, drawers, dialogs, command palettes, menus, and lists. Identify current animation approach, durations/curves, spring parameters, Reduce Motion handling, and mouse/trackpad/keyboard triggers. Summarize briefly.
3. **Diagnose and rank:** Output **at most 10** improvements ranked by frequency, disorientation, and implementation cost (frequent, disorienting, cheap first). For each entry include: location & trigger (click/keyboard/gesture), current behavior, pattern letter (`a`–`h`) & carryover elements, motion path with duration & curve, value rating, and scope/risk. **Stop and ask the user which items to implement.**
4. **Implement one at a time:** Explain your platform approach and list files to modify; write code only after confirmation. Implement one entry at a time, then list modified files and verify against Section 5.

## 2. Continuous Transition Patterns (`a`–`h`)
- **a. Page/view navigation:** Row title carries into view title; row image stretches into header image; previous title shrinks into back button. Scrolling tucks large titles into the top bar. Going back retraces the path.
- **b. Card expansion:** Card frame, corners, and image expand from the card's origin into a side panel or dialog (never scale the whole app window). Title stays one text element and scales; remaining content fades in once mostly expanded. Closing shrinks back to the original card.
- **c. Mini bar expansion:** Mini player, floating bubble, upload/download pill, or status bar expands into the full panel while cover, title, and main action move to new positions. Panel stays opaque; background content scales to `0.94` and darkens by `30%`.
- **d. Search and command palette:** Search bar moves up into the top bar, title leaves, Cancel/Close slides in. Matching items slide from original positions into results while non-matches fade out. Command palettes expand and filter with the same continuity.
- **e. Data summary expansion:** Data card expands into a chart, progress ring into a report, or thumbnail into an album. Sparklines become chart lines, small bars carry into large bars, labels move to title positions, and numbers scale proportionally (never redraw or swap).
- **f. Control opens a panel:** More button, `+` button, dropdown, or date field unfolds its popover/menu from the control's own corner. Once mostly open, items fade in staggered `25ms` apart; hover highlight slides with the pointer. Adding/removing/moving items drops targets into place and shifts neighbors smoothly.
- **g. Tab bar & sidebar switching:** Top tabs, segmented controls, and side nav share a single selection pill. Leading edge moves first, trailing edge follows, stretching mid-flight (losing ~`15%` height at peak) before settling. Labels collapse/expand, neighbors shift, and new content enters from the selected tab's side.
- **h. Layout reflow:** Switching grid/list, sorting, swapping, inserting, deleting, or expanding/collapsing moves every element from old to new coordinates. Items changing rows exit at the end of their old row and enter at the start of the next (no diagonal grid cutting).

## 3. Rendering, Timing, and Desktop Rules
1. **Single element & transforms:** Reuse the same element/view or matched shared ID. Measure start/end rectangles and animate **only transform/composited properties** (`transform` on web-based runtimes)—never animate layout-triggering size/position properties (`width`, `height`, `top`, `margin`).
2. **Fade timing:** Exit-only content fades out in the first `25%–35%` of progress; enter-only content fades in after `45%–55%` of movement is done. Scaling text scales directly—never crossfade duplicate nodes.
3. **Layers & corners:** Expanding panels stay opaque. Moving elements sit above neighbors in transit and return to their layer on landing. Corner radii transition smoothly; nested shapes preserve even padding and concentric corners.
4. **Desktop durations & curves:**
   - Curve: fast-start, slow-finish `cubic-bezier(.32, .72, 0, 1)` (or existing product spring) for expand/collapse; `ease-in-out` for in-screen movement; `20–50ms` list staggers.
   - Desktop speed: **`2/3` of mobile durations** (reference mobile baseline: `450–700ms` full expansion, `350–500ms` menus/drawers, `400–450ms` selection pill), and **even shorter for keyboard triggers**.
5. **Desktop interaction constraints:**
   - Hover states must **never** shift layout.
   - Click targets must stay **stationary** during animations so rapid repeated clicks still land.
   - In split views, animate **only inside the changing pane**.
   - Trackpad/drag interactions track `1:1` (dragged cards shrink to `0.82`) and preserve release velocity; mid-animation actions take over immediately from the current frame without locking input.
6. **Static exemptions:** Window resizing and responsive layout breakpoint switches are **not** transitions—never animate them.

## 4. Accessibility and Acceptance Checklist
- **Reduce Motion:** Respect OS Reduce Motion (`prefers-reduced-motion` or native OS setting)—strip movement and scaling, keeping only state change with a ~`150ms` fade.
- **Focus & screen readers:** On open, move focus to the new panel/dialog title or first control; on close, return focus to the triggering element. Preserve screen reader announcements.
- **Self-check:** Verify zero pixel jump on handoff; test long/short text, missing images, first/last item, empty/scrolled lists, rapid clicks, mid-animation Escape/Back, window edge bounds, light/dark modes, Reduce Motion, keyboard navigation, and screen readers. Resting screens look identical and existing tests pass.

## 5. Desktop Implementation Guidelines
- **Electron:** Follow Web standards—prefer View Transitions API (`view-transition-name`) or FLIP (`transform` measurement/inversion), or existing React/Vue/Svelte animation libraries (`Motion`, `TransitionGroup`, `flip`).
- **Tauri:** Follow the Web approach, but explicitly test View Transitions API support in the target OS WebView and always retain the direct-update fallback.
- **Native Desktop (macOS / Windows / Linux):** Apply the exact same start/end coordinate measurement and GPU-accelerated transform interpolation using the platform's native animation APIs.