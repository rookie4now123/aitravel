import { flushSync } from "react-dom";

export const MIRO_SPRING_CURVE = "cubic-bezier(.32, .72, 0, 1)";
export const REDUCED_MOTION_FADE_MS = 150;

export type MotionTrigger = "pointer" | "keyboard";

export function prefersReducedMotion(): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function isMobileViewport(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  return window.innerWidth < 768;
}

export function getTabTransitionTiming(trigger: MotionTrigger = "pointer"): {
  pillDurationMs: number;
  paneDurationMs: number;
  easing: string;
  reduced: boolean;
} {
  if (prefersReducedMotion()) {
    return {
      pillDurationMs: REDUCED_MOTION_FADE_MS,
      paneDurationMs: REDUCED_MOTION_FADE_MS,
      easing: "ease-out",
      reduced: true,
    };
  }

  const mobile = isMobileViewport();
  // Mobile: 420ms selection pill; Desktop: 2/3 duration (~280ms), shorter for keyboard
  const basePillMs = mobile ? 420 : trigger === "keyboard" ? 210 : 280;
  const basePaneMs = mobile ? 400 : trigger === "keyboard" ? 200 : 265;

  return {
    pillDurationMs: basePillMs,
    paneDurationMs: basePaneMs,
    easing: MIRO_SPRING_CURVE,
    reduced: false,
  };
}

let activePaneAnimation: Animation | null = null;

export type ViewTransitionTarget = "view" | "subtab" | "weather";

export interface DirectionalPaneTransitionOptions {
  direction: -1 | 0 | 1;
  trigger?: MotionTrigger;
  target?: ViewTransitionTarget;
  paneElement?: HTMLElement | null;
  update: () => void;
}

/**
 * Runs a synchronized directional tab-content transition inside the target pane
 * using GPU-composited transform and opacity (keeping sticky headers above
 * pane content and avoiding top-layer View Transition snapshot clipping/delay).
 */
export function runDirectionalPaneTransition({
  direction,
  trigger = "pointer",
  paneElement,
  update,
}: DirectionalPaneTransitionOptions): void {
  if (typeof document === "undefined") {
    update();
    return;
  }

  const { paneDurationMs, easing, reduced } = getTabTransitionTiming(trigger);

  if (activePaneAnimation) {
    activePaneAnimation.cancel();
    activePaneAnimation = null;
  }

  const root = document.documentElement;
  root.style.setProperty("--miro-vt-dir", String(direction));
  root.style.setProperty("--miro-vt-duration", `${paneDurationMs}ms`);
  root.style.setProperty("--miro-vt-easing", easing);

  flushSync(() => {
    update();
  });

  if (!paneElement || typeof paneElement.animate !== "function") {
    return;
  }

  const offsetPx = direction * 20;
  const anim =
    reduced || direction === 0
      ? paneElement.animate([{ opacity: 0.72 }, { opacity: 1 }], {
          duration: REDUCED_MOTION_FADE_MS,
          easing: "ease-out",
        })
      : paneElement.animate(
          [
            {
              opacity: 0,
              transform: `translate3d(${offsetPx}px, 0, 0)`,
            },
            {
              opacity: 1,
              transform: "translate3d(0, 0, 0)",
            },
          ],
          {
            duration: paneDurationMs,
            easing,
          }
        );

  activePaneAnimation = anim;
  const clearIfCurrent = () => {
    if (activePaneAnimation === anim) {
      activePaneAnimation = null;
    }
  };
  anim.onfinish = clearIfCurrent;
  anim.oncancel = clearIfCurrent;
}
