# Continuous UI Animation Spec — iOS (SwiftUI & UIKit)

Core Principle: When the interface changes state, the element acted upon morphs and moves into the next state instead of disappearing and reappearing. Preserve spatial orientation without changing resting layouts or existing functionality.

## 1. Scope and Process
1. **Scope:** Work within the existing codebase, tech stack, components, design tokens, and layout. Keep existing function, displayed content, and final resting positions—change only the transition. Never build demo setups or add third-party dependencies/alter navigation architecture without asking.
2. **Take stock:** Read views, view controllers, navigation stacks, sheets, popovers, menus, and lists/grids. Identify existing animation methods, durations/springs, Reduce Motion handling, and touch/gesture triggers. Summarize briefly.
3. **Diagnose and rank:** Output **at most 10** improvements ranked by frequency, disorientation, and implementation cost (frequent, disorienting, cheap first). For each entry include: location, current behavior, pattern letter (`a`–`h`) & carryover elements, motion path with duration & curve/spring, value rating, and scope/risk. **Stop and ask the user which items to implement.**
4. **Implement one at a time:** Explain your SwiftUI/UIKit approach and list files to modify; write code only after confirmation. Implement one entry at a time, then list modified files and verify against Section 5.

## 2. Continuous Transition Patterns (`a`–`h`)
- **a. Page navigation:** List row title carries over into navigation title; row image stretches into header image; previous title shrinks into the back button. Scrolling tucks large titles centered into the navigation bar. Going back retraces the exact path.
- **b. Card expansion:** Card's frame, corners, and image expand into the detail screen or sheet. Title remains the same text view and scales smoothly; remaining content fades in once mostly expanded. Pulling down or closing shrinks back to the card's original position.
- **c. Mini bar expansion:** Mini player, floating bubble, upload/download pill, or notification bar expands into the full sheet/panel while cover, title, and primary button move to new positions. Panel stays opaque; background view scales to `0.94` and darkens by `30%`.
- **d. Search and filter:** Search field moves up into the top bar, page title exits, and Cancel slides in. As the user types, matching rows slide from original positions into results while non-matches fade out.
- **e. Data summary expansion:** Data card expands into a chart, progress ring into a report, or thumbnail into an album. Sparklines morph into chart lines, small bars carry into large bars, labels move to title positions, and numbers scale proportionally (never redraw or swap).
- **f. Control opens a panel:** More button, `+` button, menu, or date field unfolds its panel from the control's own corner. Once mostly open, items fade in staggered `25ms` apart; highlight slides with the finger. Adding/removing/moving items drops targets into place and shifts neighbors smoothly.
- **g. Tab bar switching:** Top tabs, segmented controls, and tab bars share a single selection pill. Leading edge moves first, trailing edge follows, stretching mid-flight (losing ~`15%` height at peak) before settling. Labels collapse/expand, neighbors shift, and new content enters from the selected tab's side.
- **h. Layout reflow:** Switching grid/list, sorting, swapping, inserting, deleting, or expanding/collapsing moves every element from old to new coordinates. Items changing rows exit at the end of their old row and enter at the start of the next (no diagonal grid cutting).

## 3. Rendering, Timing, and Gestures
1. **Single element & GPU rendering:** Reuse the same view or a matched shared element ID. Measure start/end frames and animate transforms/interpolated geometry rather than triggering repeated layout passes. Keep every frame strictly within **safe areas**.
2. **Fade timing:** Exit-only content fades out in the first `25%–35%` of progress; enter-only content fades in after `45%–55%` of movement is done. Scaling text scales directly—never duplicate text views to crossfade.
3. **Layers & corners:** Expanding panels stay opaque (no bleed-through). Moving elements sit above neighbors during transit and return to their layer on landing. Corner radii transition along the product's curve; nested shapes preserve even padding and concentric corners.
4. **Durations & curves:**
   - Curve: fast-start, slow-finish (`cubic-bezier(.32, .72, 0, 1)` equivalent) or the app's existing spring parameters for expand/collapse; `ease-in-out` for in-screen movement; `20–50ms` list staggers.
   - iPhone durations: full-screen expansion `450–700ms`, menus/drawers `350–500ms`, selection pill `400–450ms`. (Use ~`2/3` of these on iPad/Mac Catalyst desktop-style layouts.)
5. **Gestures & interruption:** Swipe-back, pull-down-to-close, and button taps must all drive the **same animation**. Finger drags track `1:1` (dragged cards shrink to `0.82`); on release, preserve velocity and glide to the nearer end. Mid-animation taps/gestures take over immediately from the current frame—never lock input.

## 4. Accessibility and Acceptance Checklist
- **Reduce Motion:** When iOS Reduce Motion is enabled, remove movement and scaling and keep only the state change with a ~`150ms` fade.
- **VoiceOver & focus:** On open, move accessibility focus to the new screen's title or first control; on close, return focus to the trigger element. Preserve VoiceOver announcements.
- **Self-check:** Verify zero 1px jump on handoff; test Dynamic Type/long & short text, missing images, first/last item, empty/scrolled lists, rapid taps, mid-animation swipe-back, half-cancelled pull-to-dismiss gestures, light/dark modes, Reduce Motion, and VoiceOver. Resting views look unchanged and existing tests pass.

## 5. iOS Implementation Guidelines
- **SwiftUI:**
  - Within a single view hierarchy: use `matchedGeometryEffect`.
  - Cross-screen pushes and sheets (iOS 18+): use `navigationTransition(.zoom(sourceID:in:))` paired with `matchedTransitionSource`.
- **UIKit:**
  - iOS 18+ zoom transitions: use `preferredTransition = .zoom`.
  - Custom gesture-interruptible transitions: implement `UIViewControllerAnimatedTransitioning` driven by `UIViewPropertyAnimator`.