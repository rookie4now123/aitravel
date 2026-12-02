// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyThemeMode, readStoredThemeMode } from "./theme";

afterEach(() => {
  window.localStorage.clear();
  document.documentElement.classList.remove("light", "dark");
  document.documentElement.removeAttribute("data-theme");
  vi.restoreAllMocks();
});

describe("Theme mode persistence and DOM updates", () => {
  it("applies light and dark classes and stores mode under localStorage 'theme'", () => {
    expect(readStoredThemeMode()).toBe("auto");

    expect(applyThemeMode("dark")).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(readStoredThemeMode()).toBe("dark");

    expect(applyThemeMode("light")).toBe("light");
    expect(document.documentElement.classList.contains("light")).toBe(true);
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(readStoredThemeMode()).toBe("light");
  });
});
