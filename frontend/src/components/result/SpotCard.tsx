import { memo, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import '../../i18n'
import type { SpotItem } from '../../types'
import { googleMapsLink } from '../../utils/tripFormatters'

export function cleanDisplayAddress(
  rawAddress?: string | null,
  venueName?: string | null,
): string {
  if (!rawAddress) {
    return ''
  }
  const parts = rawAddress
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
  const venueLower = (venueName || '').trim().toLowerCase()
  const filtered: string[] = []
  const seen = new Set<string>()

  for (const part of parts) {
    const lower = part.toLowerCase()
    if (
      lower === 'metropolitan france' ||
      lower === 'france métropolitaine' ||
      lower.startsWith('quartier ') ||
      /\barrondissement\b/i.test(part)
    ) {
      continue
    }
    if (seen.has(lower)) {
      continue
    }
    if (
      filtered.length === 0 &&
      venueLower &&
      (lower === venueLower ||
        lower.includes(venueLower) ||
        venueLower.includes(lower))
    ) {
      seen.add(lower)
      continue
    }
    filtered.push(part)
    seen.add(lower)
  }

  return (filtered.length > 0 ? filtered.slice(0, 4) : parts.slice(0, 4)).join(
    ', ',
  )
}

type Props = {
  spot: SpotItem
  city?: string | null
  destination: string
  freeLabel: string
}

const SpotCard = memo(function SpotCard({
  spot,
  city,
  destination,
  freeLabel,
}: Props) {
  const { t } = useTranslation()
  const [imageFailed, setImageFailed] = useState(false)

  useEffect(() => {
    setImageFailed(false)
  }, [spot.image_url])

  const kind = spot.kind ?? 'sightseeing'
  const isSightseeing = kind === 'sightseeing'
  const hasPhoto = isSightseeing && Boolean(spot.image_url && !imageFailed)
  const cleanedAddress = cleanDisplayAddress(spot.address, spot.name)

  const blockIcon =
    kind === 'transit'
      ? '✈️'
      : kind === 'checkin'
        ? '🏨'
        : kind === 'rest'
          ? '🌙'
          : '📍'

  const kindLabel =
    kind === 'transit'
      ? t('result.transitBlock', 'Transit')
      : kind === 'checkin'
        ? t('result.checkinBlock', 'Check-in')
        : kind === 'rest'
          ? t('result.restBlock', 'Rest')
          : null

  const cardSurfaceClass =
    kind === 'transit'
      ? 'border-[var(--miro-blue)]/25 bg-[var(--miro-surface-featured)]/65'
      : kind === 'checkin' || kind === 'rest'
        ? 'border-[var(--miro-hairline)] bg-[var(--miro-surface-soft)]'
        : 'border-[var(--miro-hairline-soft)] bg-[var(--miro-surface)]'

  return (
    <div
      data-itinerary-block="true"
      className={`rounded-xl border p-3.5 ${cardSurfaceClass} ${
        hasPhoto
          ? 'grid grid-cols-1 md:grid-cols-[220px_1fr] gap-4 items-center'
          : 'space-y-2'
      }`}
    >
      {hasPhoto && spot.image_url && (
        <div className="h-44 md:h-40 w-full overflow-hidden rounded-xl border border-[var(--miro-hairline-soft)] bg-[var(--miro-surface-featured)]">
          <img
            src={spot.image_url}
            alt={spot.name}
            loading="lazy"
            onError={() => setImageFailed(true)}
            className="h-full w-full object-cover"
          />
        </div>
      )}

      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {spot.start_time && spot.end_time && (
              <span className="rounded-md border border-[var(--miro-blue)]/25 bg-[var(--miro-surface-featured)] px-2 py-0.5 text-[11px] font-semibold text-[var(--miro-blue)] tabular-nums">
                {spot.start_time} – {spot.end_time}
              </span>
            )}
            {kindLabel && (
              <span className="rounded-full border border-[var(--miro-hairline-strong)] bg-[var(--miro-canvas)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--miro-slate)]">
                {kindLabel}
              </span>
            )}
            <strong className="font-medium text-[var(--miro-ink-deep)]">
              {blockIcon} {spot.name}
            </strong>
            {kind === 'transit' && spot.is_estimated === true && (
              <span className="rounded-full border border-[var(--miro-yellow-deep)]/40 bg-[var(--miro-surface-yellow)] px-2 py-0.5 text-[10px] font-semibold text-[var(--miro-yellow-dark)]">
                {t('result.estimatedSchedule', 'Estimated window')}
              </span>
            )}
            {isSightseeing &&
              ((spot.estimated_cost ?? 0) > 0 ? (
                <span className="rounded-full bg-[var(--miro-surface-yellow)] px-2 py-0.5 text-[11px] font-semibold text-[var(--miro-yellow-dark)] tabular-nums">
                  ${spot.estimated_cost?.toFixed(0)}
                </span>
              ) : (
                <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                  {freeLabel}
                </span>
              ))}
          </div>
          {isSightseeing && (
            <a
              href={googleMapsLink(
                `${spot.name} ${cleanedAddress || city || destination}`,
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs font-medium text-[var(--miro-blue)] hover:underline"
            >
              Google Maps ↗
            </a>
          )}
        </div>

        {cleanedAddress && (
          <div className="text-xs text-[var(--miro-slate)]">
            📍 {cleanedAddress}
          </div>
        )}
        {spot.description && (
          <p className="text-xs text-[var(--miro-ink)]/85 leading-relaxed">
            {spot.description}
          </p>
        )}
      </div>
    </div>
  )
})

export default SpotCard
