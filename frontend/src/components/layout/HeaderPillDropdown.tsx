import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'

export interface PillOption<T extends string> {
  value: T
  shortLabel: string
  menuLabel: string
  icon?: React.ReactNode
}

type Props<T extends string> = {
  ariaLabel: string
  value: T
  options: PillOption<T>[]
  onChange: (value: T) => void
  leadingIcon?: React.ReactNode
  align?: 'left' | 'right'
  menuMinWidth?: number
  showFullLabelOnTrigger?: boolean
}

/**
 * Shared accessible compact header pill dropdown used for Theme and Language selectors.
 * Wrapping icon, label, and chevron in one `<button>` makes 100% of the pill clickable
 * and anchors the menu directly to the outer pill container.
 */
export function HeaderPillDropdown<T extends string>({
  ariaLabel,
  value,
  options,
  onChange,
  leadingIcon,
  align = 'right',
  menuMinWidth = 156,
  showFullLabelOnTrigger = false,
}: Props<T>) {
  const [open, setOpen] = useState(false)
  const [focusedIndex, setFocusedIndex] = useState(-1)
  const wrapperRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([])

  const selectedIndex = Math.max(
    0,
    options.findIndex((opt) => opt.value === value),
  )
  const selected = options[selectedIndex] ?? options[0]
  const triggerLabel = showFullLabelOnTrigger
    ? selected.menuLabel
    : selected.shortLabel

  useEffect(() => {
    if (!open) {
      setFocusedIndex(-1)
      return
    }
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (
        wrapperRef.current &&
        target &&
        !wrapperRef.current.contains(target)
      ) {
        setOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  useEffect(() => {
    if (open && focusedIndex >= 0) {
      optionRefs.current[focusedIndex]?.focus()
    }
  }, [focusedIndex, open])

  function handleTriggerKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (options.length === 0) {
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const startIndex =
        event.key === 'ArrowDown' ? selectedIndex : options.length - 1
      setOpen(true)
      setFocusedIndex(startIndex)
    }
  }

  function handleListboxKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (options.length === 0) {
      return
    }
    const currentIdx = focusedIndex >= 0 ? focusedIndex : selectedIndex
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setFocusedIndex((currentIdx + 1) % options.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setFocusedIndex((currentIdx - 1 + options.length) % options.length)
    } else if (event.key === 'Home') {
      event.preventDefault()
      setFocusedIndex(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      setFocusedIndex(options.length - 1)
    }
  }

  return (
    <div ref={wrapperRef} className="relative inline-flex shrink-0">
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={handleTriggerKeyDown}
        className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--miro-hairline-strong)] bg-[var(--miro-canvas)] px-2.5 text-xs font-medium text-[var(--miro-ink)] transition-colors hover:bg-[var(--miro-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--miro-blue)] cursor-pointer select-none whitespace-nowrap"
      >
        {(selected.icon ?? leadingIcon) && (
          <span
            className="pointer-events-none inline-flex shrink-0 items-center justify-center text-[var(--miro-slate)]"
            aria-hidden="true"
          >
            {selected.icon ?? leadingIcon}
          </span>
        )}
        <span className="pointer-events-none leading-none">{triggerLabel}</span>
        <ChevronDown
          className={`pointer-events-none h-3.5 w-3.5 shrink-0 text-[var(--miro-slate)] transition-transform duration-150 motion-reduce:transition-none ${
            open ? 'rotate-180' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={ariaLabel}
          onKeyDown={handleListboxKeyDown}
          style={{ minWidth: menuMinWidth }}
          className={`absolute top-[calc(100%+6px)] z-50 flex flex-col gap-0.5 rounded-xl border border-[var(--miro-hairline)] bg-[var(--miro-canvas)] p-1.5 shadow-xl ${
            align === 'left' ? 'left-0' : 'right-0'
          }`}
        >
          {options.map((opt, idx) => {
            const isSelected = opt.value === value
            return (
              <button
                key={opt.value}
                ref={(el) => {
                  optionRefs.current[idx] = el
                }}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => {
                  onChange(opt.value)
                  setOpen(false)
                  triggerRef.current?.focus()
                }}
                className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer whitespace-nowrap ${
                  isSelected
                    ? 'bg-[var(--miro-surface-featured)] font-semibold text-[var(--miro-blue)]'
                    : 'font-medium text-[var(--miro-ink)] hover:bg-[var(--miro-surface)]'
                }`}
              >
                {opt.icon && (
                  <span
                    className="pointer-events-none inline-flex shrink-0 items-center justify-center"
                    aria-hidden="true"
                  >
                    {opt.icon}
                  </span>
                )}
                <span className="flex-1">{opt.menuLabel}</span>
                {isSelected && (
                  <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
