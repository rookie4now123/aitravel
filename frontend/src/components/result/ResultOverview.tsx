import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import '../../i18n'
import type { AgentRunMetrics, Itinerary } from '../../types'
import {
  TECHNICAL_NOTE_PREFIXES,
  extractTrustSignals,
} from '../../utils/tripFormatters'

type Props = {
  itinerary: Itinerary
  latestRunMetrics: AgentRunMetrics | null
  accentBarClass?: string | null
}

export default function ResultOverview({
  itinerary,
  latestRunMetrics,
  accentBarClass,
}: Props) {
  const { t } = useTranslation()
  const [heroFailed, setHeroFailed] = useState(false)

  useEffect(() => {
    setHeroFailed(false)
  }, [itinerary.trip_id, itinerary.hero_image_url])

  const showHero = Boolean(itinerary.hero_image_url && !heroFailed)

  const displayTips = useMemo(
    () =>
      Array.from(
        new Set(
          itinerary.tips
            .map((tip) => tip.trim())
            .filter(Boolean)
            .filter(
              (tip) =>
                !TECHNICAL_NOTE_PREFIXES.some((prefix) => tip.includes(prefix)),
            ),
        ),
      ),
    [itinerary.tips],
  )

  const trustSignals = useMemo(
    () => extractTrustSignals(itinerary, latestRunMetrics),
    [itinerary, latestRunMetrics],
  )

  const titleLabel = itinerary.origin
    ? `${itinerary.origin} → ${itinerary.destination}`
    : itinerary.destination

  return (
    <Card
      id="sec-overview"
      data-vt-card="true"
      className="rounded-[28px] border-[var(--miro-hairline)] overflow-hidden"
    >
      {showHero ? (
        <div
          data-vt-accent="true"
          className="relative h-48 sm:h-60 w-full overflow-hidden bg-[var(--miro-surface)]"
        >
          <img
            src={itinerary.hero_image_url as string}
            alt={titleLabel}
            onError={() => setHeroFailed(true)}
            className="h-full w-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#050038]/85 via-[#050038]/30 to-transparent" />
          <div className="absolute inset-x-0 bottom-0 p-5 sm:p-6 flex flex-wrap items-end justify-between gap-3">
            <div className="space-y-1.5">
              <span
                data-vt-badge="true"
                className="inline-block rounded-full bg-[#ffd02f] px-3 py-0.5 text-[11px] font-semibold uppercase tracking-[0.5px] text-[#1c1c1e] shadow-xs"
              >
                {t('result.tripBoard')}
              </span>
              <h2
                data-vt-title="true"
                className="w-fit text-2xl sm:text-[34px] font-medium tracking-[-0.5px] leading-[1.15] text-white drop-shadow-xs"
              >
                {titleLabel}
              </h2>
            </div>
            <code className="text-xs font-normal px-2.5 py-1 rounded-full bg-black/45 text-white/90 border-white/20 backdrop-blur-sm">
              {itinerary.trip_id}
            </code>
          </div>
        </div>
      ) : (
        <>
          <div
            data-vt-accent="true"
            className={`h-2 w-full ${accentBarClass || 'bg-[#ffd02f]'}`}
          />
          <CardHeader className="pb-4 border-b border-[var(--miro-hairline-soft)]">
            <CardTitle className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <span
                  data-vt-badge="true"
                  className="inline-block rounded-full bg-[#ffd02f] px-3 py-0.5 text-[11px] font-semibold uppercase tracking-[0.5px] text-[#1c1c1e]"
                >
                  {t('result.tripBoard')}
                </span>
                <h2
                  data-vt-title="true"
                  className="w-fit text-2xl sm:text-[32px] font-medium tracking-[-0.5px] leading-[1.2] text-[var(--miro-ink-deep)]"
                >
                  {titleLabel}
                </h2>
              </div>
              <code className="text-xs font-normal px-2.5 py-1 rounded-full">
                {itinerary.trip_id}
              </code>
            </CardTitle>
          </CardHeader>
        </>
      )}

      <CardContent className="space-y-5 pt-5">
        <div
          data-vt-meta="true"
          className="flex flex-wrap gap-2 text-xs font-medium w-fit max-w-full"
        >
          <span className="rounded-full border border-[var(--miro-hairline)] bg-[var(--miro-surface)] px-3 py-1 text-[var(--miro-ink)]">
            📅 {itinerary.days[0]?.date || t('common.tba')} →{' '}
            {itinerary.days[itinerary.days.length - 1]?.date || t('common.tba')}{' '}
            ({t('common.daysCount', { count: itinerary.days.length })})
          </span>
          {itinerary.origin && (
            <span className="rounded-full border border-[var(--miro-hairline)] bg-[var(--miro-surface)] px-3 py-1 text-[var(--miro-ink)]">
              🛫 Origin: {itinerary.origin}
            </span>
          )}
          {itinerary.destinations.length > 1 && (
            <span className="rounded-full bg-[var(--miro-teal-light)] px-3 py-1 font-semibold text-[var(--miro-moss-dark)]">
              📍 {itinerary.destinations.join(' → ')}
            </span>
          )}
        </div>

        <p className="text-base text-[var(--miro-ink)]/90 leading-relaxed">
          {itinerary.summary}
        </p>

        {displayTips.length > 0 && (
          <div className="rounded-2xl border border-[var(--miro-hairline-soft)] bg-[var(--miro-surface)] p-4">
            <h4 className="text-sm font-semibold text-[var(--miro-ink-deep)] mb-2">
              {t('result.travelTips')}
            </h4>
            <ul className="list-disc list-inside space-y-1 text-sm text-[var(--miro-slate)]">
              {displayTips.map((tip) => (
                <li key={tip}>{tip}</li>
              ))}
            </ul>
          </div>
        )}

        {itinerary.packing_tips.length > 0 && (
          <div className="rounded-2xl border border-[var(--miro-yellow-deep)]/30 bg-[var(--miro-yellow-light)] p-4">
            <h4 className="text-sm font-semibold text-[var(--miro-yellow-dark)] mb-2">
              🧳 {t('result.packingTips')}
            </h4>
            <ul className="list-disc list-inside space-y-1 text-xs sm:text-sm text-[var(--miro-yellow-dark)]">
              {itinerary.packing_tips.map((tip) => (
                <li key={tip}>{tip}</li>
              ))}
            </ul>
          </div>
        )}

        {(trustSignals.badges.length > 0 ||
          trustSignals.criticText ||
          trustSignals.metricText) && (
          <div className="flex flex-wrap gap-2 pt-4 border-t border-[var(--miro-hairline-soft)]">
            {trustSignals.badges.map((badge) => (
              <span
                key={badge}
                className="rounded-full bg-[var(--miro-teal-light)] px-3 py-1 text-xs font-semibold text-[var(--miro-moss-dark)]"
              >
                {badge}
              </span>
            ))}
            {trustSignals.criticText && (
              <span className="rounded-full bg-[var(--miro-surface-featured)] px-3 py-1 text-xs font-semibold text-[var(--miro-blue)]">
                ✅ Critic: {trustSignals.criticText}
              </span>
            )}
            {trustSignals.metricText && (
              <span className="rounded-full border border-[var(--miro-hairline)] bg-[var(--miro-surface)] px-3 py-1 text-xs font-mono text-[var(--miro-slate)]">
                {trustSignals.metricText}
              </span>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
