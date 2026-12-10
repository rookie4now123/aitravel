import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { Menu, Monitor, Moon, Sun, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import '../../i18n'
import LanguageSwitcher from './LanguageSwitcher'
import {
  SegmentedPillGroup,
  useSegmentedPillItem,
} from '@/components/ui/SegmentedPillGroup'
import { getPanelUnfoldTiming } from '../../utils/motion'
import type { ThemeMode } from '../../utils/theme'

export type PageView = 'home' | 'result' | 'history' | 'memory'

type Props = {
  currentView: PageView
  hasTrip: boolean
  tripLabel?: string | null
  activeUserId: string | null
  activeMemCount: number
  isDirty?: boolean
  themeMode: ThemeMode
  onChangeThemeMode: (mode: ThemeMode) => void
  onShowHome: () => void
  onShowResult: () => void
  onShowHistory: () => void
  onShowMemory: () => void
}

function NavPillButton({
  value,
  label,
  dirtyDot,
  onClick,
}: {
  value: PageView
  label: string
  dirtyDot?: boolean
  onClick: () => void
}) {
  const { ref, isActive, fallbackClassName, onPointerDown, onKeyDown } =
    useSegmentedPillItem(value)

  return (
    <button
      ref={ref}
      type="button"
      aria-current={isActive ? 'page' : undefined}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onClick={onClick}
      className={`relative z-10 inline-flex items-center gap-1.5 rounded-full px-3 xl:px-3.5 py-1.5 text-sm font-medium transition-colors duration-150 cursor-pointer max-w-[165px] xl:max-w-[220px] ${
        isActive
          ? 'text-[var(--miro-on-primary)]'
          : 'text-[var(--miro-slate)] hover:text-[var(--miro-ink)]'
      } ${fallbackClassName}`}
    >
      <span className="truncate">{label}</span>
      {dirtyDot && (
        <span
          title="Unsaved changes"
          className="h-2 w-2 shrink-0 rounded-full bg-[#ffd02f]"
        />
      )}
    </button>
  )
}

function ThemePillButton({
  mode,
  title,
  icon,
  label,
  hideLabelClass,
  onClick,
}: {
  mode: ThemeMode
  title: string
  icon: React.ReactNode
  label: string
  hideLabelClass: string
  onClick: () => void
}) {
  const { ref, isActive, fallbackClassName, onPointerDown, onKeyDown } =
    useSegmentedPillItem(mode)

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
          ? 'text-[var(--miro-ink)]'
          : 'text-[var(--miro-steel)] hover:text-[var(--miro-ink)]'
      } ${fallbackClassName}`}
    >
      {icon}
      <span className={hideLabelClass}>{label}</span>
    </button>
  )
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
  const { t } = useTranslation()
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [drawerMounted, setDrawerMounted] = useState(false)
  const headerRef = useRef<HTMLElement | null>(null)
  const hamburgerRef = useRef<HTMLButtonElement | null>(null)
  const drawerRef = useRef<HTMLDivElement | null>(null)
  const drawerAnimationsRef = useRef<Set<Animation>>(new Set())
  const closeTimerRef = useRef<number | null>(null)
  const keyboardOpenedRef = useRef(false)
  const prevOpenRef = useRef(false)

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }, [])

  const cancelDrawerAnimations = useCallback(() => {
    clearCloseTimer()
    for (const anim of drawerAnimationsRef.current) {
      anim.cancel()
    }
    drawerAnimationsRef.current.clear()
  }, [clearCloseTimer])

  useEffect(() => cancelDrawerAnimations, [cancelDrawerAnimations])

  function toggleMobileDrawer(viaKeyboard = false) {
    setMobileMenuOpen((prev) => {
      const next = !prev
      if (next) {
        keyboardOpenedRef.current = viaKeyboard
        setDrawerMounted(true)
      }
      return next
    })
  }

  useEffect(() => {
    if (!mobileMenuOpen) {
      return
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileMenuOpen(false)
        hamburgerRef.current?.focus()
      }
    }
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (target && headerRef.current && !headerRef.current.contains(target)) {
        setMobileMenuOpen(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    document.addEventListener('pointerdown', handlePointerDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      document.removeEventListener('pointerdown', handlePointerDown)
    }
  }, [mobileMenuOpen])

  useLayoutEffect(() => {
    const wasOpen = prevOpenRef.current
    prevOpenRef.current = mobileMenuOpen

    const drawerEl = drawerRef.current
    if (!drawerMounted || !drawerEl) {
      return
    }

    cancelDrawerAnimations()

    function trackAnim(anim: Animation, onDone?: () => void) {
      drawerAnimationsRef.current.add(anim)
      const cleanup = () => {
        drawerAnimationsRef.current.delete(anim)
        onDone?.()
      }
      anim.onfinish = cleanup
      anim.oncancel = cleanup
    }

    const { durationMs, staggerMs, easing, reduced } =
      getPanelUnfoldTiming('drawer')

    const triggerRect = hamburgerRef.current?.getBoundingClientRect()
    const drawerRect = drawerEl.getBoundingClientRect()
    const originX =
      triggerRect && drawerRect.width > 0
        ? Math.max(
            0,
            Math.min(
              drawerRect.width,
              triggerRect.left + triggerRect.width / 2 - drawerRect.left,
            ),
          )
        : null
    drawerEl.style.transformOrigin =
      originX !== null ? `${Math.round(originX)}px 0px` : 'top right'

    if (mobileMenuOpen) {
      if (typeof drawerEl.animate === 'function') {
        if (reduced) {
          trackAnim(
            drawerEl.animate([{ opacity: 0 }, { opacity: 1 }], {
              duration: durationMs,
              easing,
            }),
            () => {
              drawerEl.style.transformOrigin = ''
            },
          )
        } else {
          // Expanding panel stays opaque while unfolding from trigger corner
          trackAnim(
            drawerEl.animate(
              [
                {
                  transform: 'translate3d(0, -8px, 0) scale(0.94, 0.78)',
                },
                {
                  transform: 'translate3d(0, 0, 0) scale(1, 1)',
                },
              ],
              { duration: durationMs, easing },
            ),
            () => {
              drawerEl.style.transformOrigin = ''
            },
          )

          const baseDelay = Math.round(durationMs * 0.4)
          const items = drawerEl.querySelectorAll<HTMLElement>(
            "[data-drawer-item='true']",
          )
          items.forEach((itemEl, idx) => {
            if (typeof itemEl.animate !== 'function') {
              return
            }
            trackAnim(
              itemEl.animate(
                [
                  { opacity: 0, transform: 'translate3d(0, 6px, 0)' },
                  { opacity: 1, transform: 'translate3d(0, 0, 0)' },
                ],
                {
                  duration: Math.max(160, Math.round(durationMs * 0.65)),
                  delay: baseDelay + idx * staggerMs,
                  easing,
                  fill: 'backwards',
                },
              ),
            )
          })
        }
      }

      if (keyboardOpenedRef.current) {
        keyboardOpenedRef.current = false
        const activeOrFirst =
          drawerEl.querySelector<HTMLButtonElement>(
            "button[aria-current='page']",
          ) ?? drawerEl.querySelector<HTMLButtonElement>('nav button')
        activeOrFirst?.focus()
      }
      return
    }

    if (wasOpen && typeof drawerEl.animate === 'function') {
      let finished = false
      const finishClose = () => {
        if (finished) {
          return
        }
        finished = true
        clearCloseTimer()
        drawerEl.style.transformOrigin = ''
        setDrawerMounted(false)
      }
      const closeDuration = reduced
        ? durationMs
        : Math.max(160, Math.round(durationMs * 0.72))
      const anim = drawerEl.animate(
        reduced
          ? [{ opacity: 1 }, { opacity: 0 }]
          : [
              { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1, 1)' },
              {
                opacity: 0,
                transform: 'translate3d(0, -6px, 0) scale(0.95, 0.84)',
              },
            ],
        { duration: closeDuration, easing, fill: 'forwards' },
      )
      drawerAnimationsRef.current.add(anim)
      anim.onfinish = () => {
        drawerAnimationsRef.current.delete(anim)
        finishClose()
      }
      anim.oncancel = () => {
        drawerAnimationsRef.current.delete(anim)
        drawerEl.style.transformOrigin = ''
      }
      closeTimerRef.current = window.setTimeout(finishClose, closeDuration + 40)
      return
    }

    setDrawerMounted(false)
  }, [cancelDrawerAnimations, clearCloseTimer, drawerMounted, mobileMenuOpen])

  const navItems: Array<{
    key: PageView
    label: string
    onClick: () => void
    visible: boolean
    dirtyDot?: boolean
  }> = [
    {
      key: 'home',
      label: t('nav.workspace'),
      onClick: () => {
        onShowHome()
        setMobileMenuOpen(false)
      },
      visible: true,
    },
    {
      key: 'result',
      label: tripLabel
        ? t('nav.boardLabel', { destination: tripLabel })
        : t('nav.tripBoard'),
      onClick: () => {
        onShowResult()
        setMobileMenuOpen(false)
      },
      visible: hasTrip,
      dirtyDot: isDirty,
    },
    {
      key: 'history',
      label: t('nav.savedTrips'),
      onClick: () => {
        onShowHistory()
        setMobileMenuOpen(false)
      },
      visible: true,
    },
    {
      key: 'memory',
      label: t('nav.preferencesMetrics'),
      onClick: () => {
        onShowMemory()
        setMobileMenuOpen(false)
      },
      visible: true,
    },
  ]

  return (
    <div className="miro-site-header sticky top-0 z-40">
      {/* Main Sticky Navigation */}
      <header
        ref={headerRef}
        className="relative border-b border-[var(--miro-hairline-soft)] bg-[var(--miro-canvas)]/95 backdrop-blur-md"
      >
        <div className="max-w-[1280px] mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-4">
          {/* Left: Canary-Yellow Wordmark + Desktop Nav */}
          <div className="flex items-center gap-3 xl:gap-6 min-w-0">
            <button
              type="button"
              onClick={onShowHome}
              className="flex items-center gap-2.5 text-left group cursor-pointer shrink-0"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#ffd02f] text-[#1c1c1e] font-semibold shadow-xs transition-transform group-hover:-rotate-3 motion-reduce:transform-none motion-reduce:transition-none">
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
                  {t('common.brandName')}
                </span>
                <span className="hidden sm:inline-block lg:hidden xl:inline-block rounded-full bg-[var(--miro-surface-yellow)] px-2 py-0.5 text-[11px] font-semibold text-[var(--miro-yellow-dark)]">
                  {t('common.visualBoard')}
                </span>
              </div>
            </button>

            <nav
              className="hidden lg:block min-w-0"
              aria-label="Primary navigation"
            >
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
                title={t('nav.themeLight')}
                icon={<Sun className="h-3.5 w-3.5" />}
                label={t('nav.themeLight')}
                hideLabelClass="hidden md:inline lg:hidden xl:inline"
                onClick={() => onChangeThemeMode('light')}
              />
              <ThemePillButton
                mode="dark"
                title={t('nav.themeDark')}
                icon={<Moon className="h-3.5 w-3.5" />}
                label={t('nav.themeDark')}
                hideLabelClass="hidden md:inline lg:hidden xl:inline"
                onClick={() => onChangeThemeMode('dark')}
              />
              <ThemePillButton
                mode="auto"
                title={t('nav.themeAuto')}
                icon={<Monitor className="h-3.5 w-3.5" />}
                label={t('nav.themeAuto')}
                hideLabelClass="hidden xl:inline"
                onClick={() => onChangeThemeMode('auto')}
              />
            </SegmentedPillGroup>

            <div className="hidden sm:block">
              <LanguageSwitcher compact />
            </div>

            <button
              type="button"
              onClick={onShowMemory}
              title={t('nav.preferencesMetrics')}
              className="inline-flex items-center gap-2 rounded-full border border-[var(--miro-hairline-strong)] bg-[var(--miro-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--miro-ink)] hover:bg-[var(--miro-surface)] transition cursor-pointer"
            >
              <span className="truncate max-w-[110px]">
                {activeUserId ? activeUserId : t('nav.visitor')}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  activeUserId
                    ? 'bg-[var(--miro-surface-featured)] text-[var(--miro-blue)]'
                    : 'bg-[var(--miro-teal-light)] text-[var(--miro-moss-dark)]'
                }`}
              >
                {activeMemCount}{' '}
                {activeUserId ? t('nav.memSuffix') : t('nav.prefsSuffix')}
              </span>
            </button>

            {currentView !== 'home' && (
              <Button
                size="sm"
                onClick={onShowHome}
                className="hidden md:inline-flex lg:hidden xl:inline-flex"
              >
                {t('nav.planNewTrip')}
              </Button>
            )}

            {/* Mobile Hamburger Button (< 1024px) */}
            <button
              ref={hamburgerRef}
              type="button"
              aria-label={
                mobileMenuOpen ? t('nav.closeMenu') : t('nav.openMenu')
              }
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-nav-drawer"
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  keyboardOpenedRef.current = true
                }
              }}
              onClick={() => toggleMobileDrawer(keyboardOpenedRef.current)}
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

        {/* Mobile Drawer Menu (floating overlay so opening does not push page content down) */}
        {drawerMounted && (
          <div
            ref={drawerRef}
            id="mobile-nav-drawer"
            data-drawer-state={mobileMenuOpen ? 'open' : 'closed'}
            className={`lg:hidden absolute right-4 sm:right-8 top-[calc(100%+0.5rem)] z-50 w-[min(calc(100vw-2rem),20rem)] rounded-2xl border border-[var(--miro-hairline)] bg-[var(--miro-canvas)] p-4 shadow-xl space-y-3 ${
              mobileMenuOpen ? '' : 'pointer-events-none'
            }`}
          >
            <nav
              className="flex flex-col gap-1.5"
              aria-label="Mobile navigation"
            >
              {navItems
                .filter((item) => item.visible)
                .map((item) => {
                  const isActive = currentView === item.key
                  return (
                    <button
                      key={item.key}
                      type="button"
                      data-drawer-item="true"
                      aria-current={isActive ? 'page' : undefined}
                      onClick={item.onClick}
                      className={`flex items-center justify-between rounded-full px-4 py-2.5 text-sm font-medium transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-[var(--miro-primary)] text-[var(--miro-on-primary)]'
                          : 'bg-[var(--miro-surface)] text-[var(--miro-ink)]'
                      }`}
                    >
                      <span>{item.label}</span>
                      {item.dirtyDot && (
                        <span className="h-2 w-2 rounded-full bg-[#ffd02f]" />
                      )}
                    </button>
                  )
                })}
            </nav>

            <div
              data-drawer-item="true"
              className="space-y-2.5 pt-2 border-t border-[var(--miro-hairline-soft)]"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[var(--miro-slate)]">
                  {t('nav.appearance')}
                </span>
                <SegmentedPillGroup
                  value={themeMode}
                  role="group"
                  aria-label="Mobile theme mode"
                  className="inline-flex rounded-full border border-[var(--miro-hairline)] bg-[var(--miro-surface)] p-1 text-xs"
                  pillClassName="bg-[var(--miro-canvas)] shadow-xs"
                >
                  {(
                    [
                      ['light', t('nav.themeLight')],
                      ['dark', t('nav.themeDark')],
                      ['auto', t('nav.themeAuto')],
                    ] as Array<[ThemeMode, string]>
                  ).map(([mode, modeLabel]) => (
                    <ThemePillButton
                      key={mode}
                      mode={mode}
                      title={modeLabel}
                      icon={null}
                      label={modeLabel}
                      hideLabelClass=""
                      onClick={() => onChangeThemeMode(mode)}
                    />
                  ))}
                </SegmentedPillGroup>
              </div>

              <div className="flex items-center justify-end sm:hidden">
                <LanguageSwitcher />
              </div>
            </div>
          </div>
        )}
      </header>
    </div>
  )
}
