import { useState } from "react";
import { Menu, Monitor, Moon, Sparkles, Sun, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  SegmentedPillGroup,
  useSegmentedPillItem,
} from "@/components/ui/SegmentedPillGroup";
import type { ThemeMode } from "../../utils/theme";

export type PageView = "home" | "result" | "history" | "memory";

type Props = {
  currentView: PageView;
  hasTrip: boolean;
  tripLabel?: string | null;
  activeUserId: string | null;
  activeMemCount: number;
  isDirty?: boolean;
  themeMode: ThemeMode;
  onChangeThemeMode: (mode: ThemeMode) => void;
  onShowHome: () => void;
  onShowResult: () => void;
  onShowHistory: () => void;
  onShowMemory: () => void;
};

function NavPillButton({
  value,
  label,
  dirtyDot,
  onClick,
}: {
  value: PageView;
  label: string;
  dirtyDot?: boolean;
  onClick: () => void;
}) {
  const { ref, isActive, onPointerDown, onKeyDown } =
    useSegmentedPillItem(value);

  return (
    <button
      ref={ref}
      type="button"
      aria-current={isActive ? "page" : undefined}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onClick={onClick}
      className={`relative z-10 inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors duration-150 cursor-pointer max-w-[220px] ${
        isActive
          ? "text-[var(--miro-on-primary)]"
          : "text-[var(--miro-slate)] hover:text-[var(--miro-ink)]"
      }`}
    >
      <span className="truncate">{label}</span>
      {dirtyDot && (
        <span
          title="Unsaved changes"
          className="h-2 w-2 shrink-0 rounded-full bg-[#ffd02f]"
        />
      )}
    </button>
  );
}

function ThemePillButton({
  mode,
  title,
  icon,
  label,
  hideLabelClass,
  onClick,
}: {
  mode: ThemeMode;
  title: string;
  icon: React.ReactNode;
  label: string;
  hideLabelClass: string;
  onClick: () => void;
}) {
  const { ref, isActive, onPointerDown, onKeyDown } =
    useSegmentedPillItem(mode);

  return (
    <button
      ref={ref}
      type="button"
      title={title}
      aria-pressed={isActive}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onClick={onClick}
      className={`relative z-10 inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium transition-colors duration-150 cursor-pointer ${
        isActive
          ? "text-[var(--miro-ink)]"
          : "text-[var(--miro-steel)] hover:text-[var(--miro-ink)]"
      }`}
    >
      {icon}
      <span className={hideLabelClass}>{label}</span>
    </button>
  );
}

export default function AppHeader({
  currentView,
  hasTrip,
  tripLabel,
  activeUserId,
  activeMemCount,
  isDirty = false,
  themeMode,
  onChangeThemeMode,
  onShowHome,
  onShowResult,
  onShowHistory,
  onShowMemory,
}: Props) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navItems: Array<{
    key: PageView;
    label: string;
    onClick: () => void;
    visible: boolean;
    dirtyDot?: boolean;
  }> = [
    {
      key: "home",
      label: "Workspace",
      onClick: () => {
        onShowHome();
        setMobileMenuOpen(false);
      },
      visible: true,
    },
    {
      key: "result",
      label: tripLabel ? `Board: ${tripLabel}` : "Trip Board",
      onClick: () => {
        onShowResult();
        setMobileMenuOpen(false);
      },
      visible: hasTrip,
      dirtyDot: isDirty,
    },
    {
      key: "history",
      label: "Saved Trips",
      onClick: () => {
        onShowHistory();
        setMobileMenuOpen(false);
      },
      visible: true,
    },
    {
      key: "memory",
      label: "Preferences & Metrics",
      onClick: () => {
        onShowMemory();
        setMobileMenuOpen(false);
      },
      visible: true,
    },
  ];

  return (
    <div className="sticky top-0 z-40">
      {/* Top Promo Strip (Miro signature: #1c1c1e bar + canary-yellow pill badge) */}
      <div className="bg-[#1c1c1e] text-white px-4 sm:px-8 py-2 text-xs sm:text-sm font-medium border-b border-white/10">
        <div className="max-w-[1280px] mx-auto flex flex-wrap items-center justify-center gap-2.5 text-center">
          <span className="inline-flex items-center gap-1 rounded-full bg-[#ffd02f] px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-[0.5px] text-[#1c1c1e]">
            <Sparkles className="h-3 w-3" />
            AI WORKSPACE
          </span>
          <span className="text-white/90 truncate max-w-[640px]">
            Plan multi-city trips visually with 5 live tools, Critic checks, and interactive route boards.
          </span>
          <button
            type="button"
            onClick={onShowHome}
            className="hidden sm:inline-flex items-center text-xs font-semibold text-[#ffd02f] hover:underline cursor-pointer"
          >
            Open board →
          </button>
        </div>
      </div>

      {/* Main Sticky Navigation */}
      <header className="border-b border-[var(--miro-hairline-soft)] bg-[var(--miro-canvas)]/95 backdrop-blur-md">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-4">
          {/* Left: Canary-Yellow Wordmark + Desktop Nav */}
          <div className="flex items-center gap-6 min-w-0">
            <button
              type="button"
              onClick={onShowHome}
              className="flex items-center gap-2.5 text-left group cursor-pointer shrink-0"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#ffd02f] text-[#1c1c1e] font-semibold shadow-xs transition-transform group-hover:-rotate-3">
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M4 19V5L9.5 13L15 5V19M15 11.5L20 5V19"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
              <div className="flex items-baseline gap-2">
                <span className="text-lg font-semibold tracking-tight text-[var(--miro-ink-deep)] leading-none">
                  ai.travel
                </span>
                <span className="hidden sm:inline-block rounded-full bg-[var(--miro-surface-yellow)] px-2 py-0.5 text-[11px] font-semibold text-[var(--miro-yellow-dark)]">
                  Visual Board
                </span>
              </div>
            </button>

            <nav className="hidden lg:block" aria-label="Primary navigation">
              <SegmentedPillGroup
                value={currentView}
                className="gap-1"
                pillClassName="bg-[var(--miro-primary)]"
              >
                {navItems
                  .filter((item) => item.visible)
                  .map((item) => (
                    <NavPillButton
                      key={item.key}
                      value={item.key}
                      label={item.label}
                      dirtyDot={item.dirtyDot}
                      onClick={item.onClick}
                    />
                  ))}
              </SegmentedPillGroup>
            </nav>
          </div>

          {/* Right: Theme Mode Toggle + Identity Pill + Primary CTA */}
          <div className="flex items-center gap-2.5 shrink-0">
            <SegmentedPillGroup
              value={themeMode}
              role="group"
              aria-label="Theme mode"
              className="hidden sm:inline-flex rounded-full border border-[var(--miro-hairline)] bg-[var(--miro-surface)] p-1 text-xs"
              pillClassName="bg-[var(--miro-canvas)] shadow-xs"
            >
              <ThemePillButton
                mode="light"
                title="Light Mode"
                icon={<Sun className="h-3.5 w-3.5" />}
                label="Light"
                hideLabelClass="hidden md:inline"
                onClick={() => onChangeThemeMode("light")}
              />
              <ThemePillButton
                mode="dark"
                title="Dark Mode"
                icon={<Moon className="h-3.5 w-3.5" />}
                label="Dark"
                hideLabelClass="hidden md:inline"
                onClick={() => onChangeThemeMode("dark")}
              />
              <ThemePillButton
                mode="auto"
                title="Follow System Theme"
                icon={<Monitor className="h-3.5 w-3.5" />}
                label="Auto"
                hideLabelClass="hidden xl:inline"
                onClick={() => onChangeThemeMode("auto")}
              />
            </SegmentedPillGroup>

            <button
              type="button"
              onClick={onShowMemory}
              title="Manage Visitor/Member Preferences & Agent Metrics"
              className="inline-flex items-center gap-2 rounded-full border border-[var(--miro-hairline-strong)] bg-[var(--miro-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--miro-ink)] hover:bg-[var(--miro-surface)] transition cursor-pointer"
            >
              <span className="truncate max-w-[110px]">
                {activeUserId ? activeUserId : "Visitor"}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  activeUserId
                    ? "bg-[var(--miro-surface-featured)] text-[var(--miro-blue)]"
                    : "bg-[var(--miro-teal-light)] text-[var(--miro-moss-dark)]"
                }`}
              >
                {activeMemCount} {activeUserId ? "mem" : "prefs"}
              </span>
            </button>

            {currentView !== "home" && (
              <Button
                size="sm"
                onClick={onShowHome}
                className="hidden md:inline-flex"
              >
                Plan new trip
              </Button>
            )}

            {/* Mobile Hamburger Button (< 1024px) */}
            <button
              type="button"
              aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              className="lg:hidden inline-flex h-10 w-10 items-center justify-center rounded-full border border-[var(--miro-hairline)] bg-[var(--miro-canvas)] text-[var(--miro-ink)] cursor-pointer"
            >
              {mobileMenuOpen ? (
                <X className="h-4 w-4" />
              ) : (
                <Menu className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>

        {/* Mobile Drawer Menu */}
        {mobileMenuOpen && (
          <div className="lg:hidden border-t border-[var(--miro-hairline-soft)] bg-[var(--miro-canvas)] px-4 py-4 space-y-3">
            <nav className="flex flex-col gap-1.5" aria-label="Mobile navigation">
              {navItems
                .filter((item) => item.visible)
                .map((item) => {
                  const isActive = currentView === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      aria-current={isActive ? "page" : undefined}
                      onClick={item.onClick}
                      className={`flex items-center justify-between rounded-full px-4 py-2.5 text-sm font-medium transition cursor-pointer ${
                        isActive
                          ? "bg-[var(--miro-primary)] text-[var(--miro-on-primary)]"
                          : "bg-[var(--miro-surface)] text-[var(--miro-ink)]"
                      }`}
                    >
                      <span>{item.label}</span>
                      {item.dirtyDot && (
                        <span className="h-2 w-2 rounded-full bg-[#ffd02f]" />
                      )}
                    </button>
                  );
                })}
            </nav>

            <div className="flex items-center justify-between pt-2 border-t border-[var(--miro-hairline-soft)]">
              <span className="text-xs font-medium text-[var(--miro-slate)]">
                Appearance
              </span>
              <SegmentedPillGroup
                value={themeMode}
                role="group"
                aria-label="Mobile theme mode"
                className="inline-flex rounded-full border border-[var(--miro-hairline)] bg-[var(--miro-surface)] p-1 text-xs"
                pillClassName="bg-[var(--miro-canvas)] shadow-xs"
              >
                {(["light", "dark", "auto"] as ThemeMode[]).map((mode) => (
                  <ThemePillButton
                    key={mode}
                    mode={mode}
                    title={`${mode} mode`}
                    icon={null}
                    label={mode.charAt(0).toUpperCase() + mode.slice(1)}
                    hideLabelClass=""
                    onClick={() => onChangeThemeMode(mode)}
                  />
                ))}
              </SegmentedPillGroup>
            </div>
          </div>
        )}
      </header>
    </div>
  );
}
