// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getTabTransitionTiming,
  MIRO_SPRING_CURVE,
  REDUCED_MOTION_FADE_MS,
  runDirectionalPaneTransition,
} from "./motion";

function stubMatchMedia(reduced: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockImplementation((query: string) => ({
      matches: query === "(prefers-reduced-motion: reduce)" ? reduced : false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Tab transition timing & pane transition orchestration", () => {
  it("computes desktop (2/3 of mobile) and mobile timings with Miro curve", () => {
    stubMatchMedia(false);
    Object.defineProperty(window, "innerWidth", {
      value: 1280,
      configurable: true,
    });

    const desktopPointer = getTabTransitionTiming("pointer");
    expect(desktopPointer.pillDurationMs).toBe(280);
    expect(desktopPointer.easing).toBe(MIRO_SPRING_CURVE);
    expect(desktopPointer.reduced).toBe(false);

    const desktopKeyboard = getTabTransitionTiming("keyboard");
    expect(desktopKeyboard.pillDurationMs).toBe(210);

    Object.defineProperty(window, "innerWidth", {
      value: 390,
      configurable: true,
    });
    const mobile = getTabTransitionTiming("pointer");
    expect(mobile.pillDurationMs).toBe(420);
    expect(mobile.paneDurationMs).toBe(400);
  });

  it("collapses durations to 150ms fade under prefers-reduced-motion", () => {
    stubMatchMedia(true);
    const timing = getTabTransitionTiming("pointer");
    expect(timing.reduced).toBe(true);
    expect(timing.pillDurationMs).toBe(REDUCED_MOTION_FADE_MS);
    expect(timing.paneDurationMs).toBe(REDUCED_MOTION_FADE_MS);
  });

  it("updates state synchronously and animates pane on GPU transform and opacity", () => {
    stubMatchMedia(false);
    Object.defineProperty(window, "innerWidth", {
      value: 1280,
      configurable: true,
    });
    const update = vi.fn();
    const cancel = vi.fn();
    const pane = document.createElement("div");
    const animate = vi.fn().mockReturnValue({
      cancel,
      onfinish: null,
      oncancel: null,
    });
    pane.animate = animate;

    runDirectionalPaneTransition({
      direction: 1,
      target: "subtab",
      paneElement: pane,
      update,
    });

    expect(update).toHaveBeenCalledTimes(1);
    expect(document.documentElement.style.getPropertyValue("--miro-vt-dir")).toBe("1");
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.calls[0][0]).toEqual([
      { opacity: 0, transform: "translate3d(20px, 0, 0)" },
      { opacity: 1, transform: "translate3d(0, 0, 0)" },
    ]);
    expect(animate.mock.calls[0][1]).toEqual({
      duration: 265,
      easing: MIRO_SPRING_CURVE,
    });

    // Interrupting mid-flight cancels the active animation cleanly
    runDirectionalPaneTransition({
      direction: -1,
      target: "subtab",
      paneElement: pane,
      update,
    });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(animate.mock.calls[1][0]).toEqual([
      { opacity: 0, transform: "translate3d(-20px, 0, 0)" },
      { opacity: 1, transform: "translate3d(0, 0, 0)" },
    ]);
  });

  it("uses opacity-only fade under prefers-reduced-motion or neutral direction", () => {
    stubMatchMedia(true);
    const update = vi.fn();
    const pane = document.createElement("div");
    const animate = vi.fn().mockReturnValue({
      cancel: vi.fn(),
      onfinish: null,
      oncancel: null,
    });
    pane.animate = animate;

    runDirectionalPaneTransition({
      direction: 1,
      target: "view",
      paneElement: pane,
      update,
    });

    expect(update).toHaveBeenCalledTimes(1);
    expect(animate).toHaveBeenCalledWith(
      [{ opacity: 0.72 }, { opacity: 1 }],
      { duration: REDUCED_MOTION_FADE_MS, easing: "ease-out" }
    );
  });
});
