import { memo, useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import type { ChatMessageItem, Itinerary, TripSlots } from '../../types'
import type { MiniBarExpansionOrigin } from '../../utils/motion'
import { useCompactReflow } from '../../utils/useCompactReflow'
import { buildSlotChips } from './slotChips'

type Props = {
  chatSlots: TripSlots | null
  missingMandatory: string[]
  chatHistory: ChatMessageItem[]
  isChatStreaming: boolean
  chatItineraryReady: boolean
  latestItinerary: Itinerary | null
  onOpenResult: (transitionOrigin?: MiniBarExpansionOrigin) => void
}

const LandingDialogueFeed = memo(function LandingDialogueFeed({
  chatSlots,
  missingMandatory,
  chatHistory,
  isChatStreaming,
  chatItineraryReady,
  latestItinerary,
  onOpenResult,
}: Props) {
  const { t } = useTranslation()
  const chatFeedRef = useRef<HTMLDivElement | null>(null)
  const slotsContainerRef = useRef<HTMLDivElement | null>(null)
  const readyBarRef = useRef<HTMLDivElement | null>(null)
  const readyBadgeRef = useRef<HTMLDivElement | null>(null)
  const readyTitleRef = useRef<HTMLDivElement | null>(null)
  const readyMetaRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (chatFeedRef.current) {
      chatFeedRef.current.scrollTop = chatFeedRef.current.scrollHeight
    }
  }, [chatHistory, isChatStreaming, chatItineraryReady])

  const slotChips = useMemo(
    () => buildSlotChips(chatSlots, missingMandatory, t),
    [chatSlots, missingMandatory, t],
  )
  const slotKeys = useMemo(() => slotChips.map((c) => c.key), [slotChips])
  const slotLayoutSignature = useMemo(
    () => slotChips.map((c) => `${c.key}:${c.label}`).join('\u0000'),
    [slotChips],
  )

  const { setItemRef: setSlotRef } = useCompactReflow({
    keys: slotKeys,
    layoutSignature: slotLayoutSignature,
    axis: 'xy',
    containerRef: slotsContainerRef,
  })

  function handleOpenBoardFromReadyBar() {
    const barElement = readyBarRef.current
    if (!barElement) {
      onOpenResult()
      return
    }
    onOpenResult({
      barElement,
      badgeElement: readyBadgeRef.current,
      titleElement: readyTitleRef.current,
      metaElement: readyMetaRef.current,
    })
  }

  return (
    <div className="w-full mt-5 space-y-3 text-left animate-in fade-in slide-in-from-bottom-2 duration-200">
      {chatSlots && slotChips.length > 0 && (
        <div
          ref={slotsContainerRef}
          className="flex flex-wrap items-center gap-2"
        >
          {slotChips.map((chip) => (
            <span
              key={chip.key}
              ref={(el) => setSlotRef(chip.key, el)}
              data-slot-key={chip.key}
              className={chip.className}
            >
              {chip.label}
            </span>
          ))}
        </div>
      )}

      <div
        ref={chatFeedRef}
        className="flex flex-col gap-2.5 max-h-[44vh] overflow-y-auto pr-1"
      >
        {chatHistory.map((item, idx) => (
          <div
            key={`${item.created_at}_${idx}`}
            className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
              item.role === 'user'
                ? 'self-end rounded-br-sm bg-[var(--miro-primary)] text-[var(--miro-on-primary)] shadow-2xs'
                : 'self-start rounded-bl-sm bg-[var(--miro-canvas)] border border-[var(--miro-hairline)] text-[var(--miro-ink)] shadow-xs'
            }`}
          >
            {item.content}
          </div>
        ))}

        {isChatStreaming && (
          <div className="self-start inline-flex items-center gap-2.5 rounded-full border border-[var(--miro-blue)]/30 bg-[var(--miro-surface-featured)] px-4 py-2 text-xs font-medium text-[var(--miro-blue)]">
            <span className="h-2 w-2 rounded-full bg-[var(--miro-blue)] animate-pulse motion-reduce:animate-none" />
            <span>{t('landing.understandingRequest')}</span>
          </div>
        )}

        {!isChatStreaming && chatItineraryReady && latestItinerary && (
          <div
            ref={readyBarRef}
            className="self-start w-full rounded-2xl border border-[var(--miro-teal)]/40 bg-[var(--miro-teal-light)] p-4 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="space-y-1">
              <div
                ref={readyBadgeRef}
                className="inline-block rounded-full bg-[var(--miro-success)] px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-white"
              >
                {t('landing.itineraryReady')}
              </div>
              <div
                ref={readyTitleRef}
                className="w-fit text-base font-medium text-[var(--miro-ink-deep)]"
              >
                {latestItinerary.origin
                  ? `${latestItinerary.origin} → ${latestItinerary.destination}`
                  : latestItinerary.destination}
              </div>
              <div
                ref={readyMetaRef}
                className="w-fit text-xs text-[var(--miro-moss-dark)] font-medium"
              >
                {t('common.daysCount', {
                  count: latestItinerary.days.length,
                })}{' '}
                ·{' '}
                {t('common.estBudget', {
                  amount: latestItinerary.estimated_budget.toFixed(0),
                })}
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              onClick={handleOpenBoardFromReadyBar}
            >
              {t('landing.viewFullBoardMap')}
            </Button>
          </div>
        )}
      </div>
    </div>
  )
})

export default LandingDialogueFeed
