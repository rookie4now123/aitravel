# Continuous UI Animation Spec — Web

Core Principle: When the interface changes state, the element acted upon morphs and moves into the next state instead of disappearing and reappearing. Preserve spatial orientation without changing resting layouts or existing functionality.

## 1. Scope and Process
1. **Scope:** Work within the existing codebase, tech stack, components, design tokens, and layout. Keep existing function, displayed content, and final resting positions—change only the transition. Never build demo setups (no phone frames, fake backdrops, fake data, or extra fonts). Do not add third-party dependencies or alter routing architecture without asking.
2. **Take stock:** Read pages, routes, panels, drawers, dialogs, menus, and lists. Identify the current animation approach, durations/curves, spring parameters, Reduce Motion handling, and mobile/desktop input methods. Summarize briefly.
3. **Diagnose and rank:** Output **at most 10** improvements ranked by frequency, disorientation, and implementation cost (frequent, disorienting, cheap first). For each entry include: location & viewport (mobile/desktop), current behavior, pattern letter (`a`–`h`) & carryover elements, motion path with duration & curve, value rating, and scope/risk. **Stop and ask the user which items to implement.**
4. **Implement one at a time:** Explain your web approach and list files to modify; write code only after confirmation. Implement one entry at a time, then list modified files and verify against Section 5.

## 2. Continuous Transition Patterns (`a`–`h`)
- **a. Page navigation:** List row title carries over into page title; row image stretches into header image; previous page title shrinks into the back button. On scroll, large titles tuck centered into the top bar. Going back retraces the path.
- **b. Card expansion:** Card frame, corners, and image expand into the detail view/dialog. Title stays the same text element and scales in size; remaining content fades in once mostly expanded. Closing or pulling down shrinks back to the card's original position.
- **c. Mini bar expansion:** Mini player, floating chat bubble, upload/download pill, or notification bar expands into the full panel while cover, title, and main button move to new positions. Panel stays opaque; background page scales to `0.94` and darkens by `30%`.
- **d. Search and filter:** Search input moves up into the top bar, page title leaves, and Cancel/Close slides in. As the user types, matching items slide from original positions into results while non-matches fade out. Desktop command palettes behave identically.
- **e. Data summary expansion:** Data card expands into a chart, progress ring into a report, or thumbnail into an album. Sparklines become chart lines, small bars carry into large bars, labels move to title positions, and numbers scale proportionally (never redraw or swap).
- **f. Control opens a panel:** More button, `+` button, dropdown, or date field unfolds its panel from the control's own corner. Once mostly open, items fade in staggered `25ms` apart; hover/active highlight slides with pointer/finger. Adding/removing/moving items drops targets into place and shifts neighbors smoothly.
- **g. Tab bar switching:** Top tabs, segmented controls, bottom bars, and side nav share a single selection pill. Leading edge moves first, trailing edge follows, stretching mid-flight (losing ~`15%` height at peak) before settling. Labels collapse/expand, neighbors shift, and new content enters from the selected tab's side.
- **h. Layout reflow:** Switching grid/list, sorting, swapping, inserting, deleting, or expanding/collapsing moves every element from old to new coordinates. Items changing rows exit at the end of their old row and enter at the start of the next (no diagonal grid cutting).

## 3. Rendering and Timing
1. **Single element & GPU properties:** Reuse the same DOM element or matched shared element ID. Measure start/end rectangles and animate **only `transform`** to move/scale. Never animate `width`, `height`, `top`, or `margin` on layout-triggering elements.
2. **Fade timing:** Exit-only content fades out in the first `25%–35%` of progress; enter-only content fades in after `45%–55%` of movement is done. Scaling text scales directly—never duplicate text nodes to crossfade.
3. **Layers & corners:** Expanding panels stay opaque (no bleed-through). Moving elements elevate above neighbors during transit and return to their original layer on landing. Corner radii transition along the product's radius curve; nested shapes preserve even padding and concentric corners.
4. **Durations & curves:**
   - Curve: `cubic-bezier(.32, .72, 0, 1)` (or existing product spring) for expand/collapse; `ease-in-out` for in-screen movement; `20–50ms` for list staggers.
   - Mobile viewport: full-screen expansion `450–700ms`, menus/drawers `350–500ms`, selection pill `400–450ms`.
   - Desktop viewport: `2/3` of mobile durations (shorter for keyboard triggers).
5. **Gestures & interruption:** Pointer/touch drags track `1:1` (dragged cards shrink to `0.82`); on release, preserve velocity and glide to the nearer end. Mid-animation clicks/back actions must take over immediately from the current frame—never lock input or wait for completion.

## 4. Mobile Web vs. Desktop Web
- **Mobile:** Swipe back, pull-down-to-close, and button taps drive the same animation; keep every frame within safe areas.
- **Desktop:** Smaller and faster. Cards/rows expand into side panels or dialogs from their origin—never scale the whole page/window. Hover must never shift layout. Click targets must stay stationary during animation so rapid clicks still land. Split views animate only inside the changing pane.
- **Static exemptions:** Browser window resizing and responsive breakpoint switches are not transitions—do not animate them.

## 5. Accessibility and Acceptance Checklist
- **Reduce Motion (`prefers-reduced-motion: reduce`):** Remove movement and scaling; keep only the state change with a ~`150ms` fade.
- **Focus & screen readers:** On open, move focus to the new state's title or first control; on close, return focus to the trigger element. Preserve ARIA/screen reader announcements.
- **Self-check:** Verify zero 1px jump on handoff; test long/short text, missing images, first/last item, empty/scrolled lists, rapid clicks, mid-animation back, half-cancelled gestures, mobile & desktop viewports, light/dark modes, Reduce Motion, keyboard navigation, and screen readers. Resting layouts must look unchanged and existing tests must pass.

## 6. Web Implementation Guidelines
- Check browser/framework versions first. Prefer the **View Transitions API** (`view-transition-name` on shared elements for same-document and cross-document transitions), keeping a direct-update fallback where unsupported.
- Otherwise use **FLIP** (measure First, apply change, measure Last, invert and play via `transform`), or reuse existing library primitives such as Motion (`layout` / `layoutId`), Svelte (`flip` / `crossfade`), or Vue (`TransitionGroup`).
- Trigger routed page transitions from the router's navigation hook.