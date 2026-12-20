import type { TFunction } from 'i18next'
import i18n from '../../i18n'
import type { TripSlots } from '../../types'

export type SlotChip = {
  key: string
  label: string
  className: string
}

export function buildSlotChips(
  chatSlots: TripSlots | null,
  missingMandatory: string[],
  translate?: TFunction,
): SlotChip[] {
  if (!chatSlots) {
    return []
  }

  const t = translate ?? i18n.t.bind(i18n)
  const chips: SlotChip[] = []

  if (chatSlots.origin) {
    chips.push({
      key: 'origin',
      label: t('slots.origin', { origin: chatSlots.origin }),
      className:
        'rounded-full bg-[var(--miro-teal-light)] px-3 py-1 text-xs font-semibold text-[var(--miro-moss-dark)]',
    })
  }

  if (chatSlots.destinations.length > 0) {
    const stops = chatSlots.destinations
      .map((s) =>
        s.days
          ? `${s.city} (${t('common.daysShort', { count: s.days })})`
          : s.city,
      )
      .join(' → ')
    chips.push({
      key: 'destination',
      label: t('slots.stops', { stops }),
      className:
        'rounded-full bg-[var(--miro-teal-light)] px-3 py-1 text-xs font-semibold text-[var(--miro-moss-dark)]',
    })
  } else if (chatSlots.destination) {
    chips.push({
      key: 'destination',
      label: t('slots.destination', { destination: chatSlots.destination }),
      className:
        'rounded-full bg-[var(--miro-teal-light)] px-3 py-1 text-xs font-semibold text-[var(--miro-moss-dark)]',
    })
  }

  if (chatSlots.start_date && chatSlots.end_date) {
    chips.push({
      key: 'dates',
      label: t('slots.dates', {
        start: chatSlots.start_date,
        end: chatSlots.end_date,
      }),
      className:
        'rounded-full bg-[var(--miro-teal-light)] px-3 py-1 text-xs font-semibold text-[var(--miro-moss-dark)]',
    })
  }

  if (chatSlots.intercity_transport !== 'auto') {
    chips.push({
      key: 'transport',
      label: `🚆 ${t('slots.mode', { mode: chatSlots.intercity_transport })}`,
      className:
        'rounded-full bg-[var(--miro-surface-featured)] px-3 py-1 text-xs font-semibold text-[var(--miro-blue)]',
    })
  }

  if (chatSlots.origin) {
    chips.push({
      key: 'trip_direction',
      label: chatSlots.return_to_origin
        ? `🔄 ${t('slots.roundTrip')}`
        : `➡ ${t('slots.oneWay')}`,
      className:
        'rounded-full border border-[var(--miro-hairline)] bg-[var(--miro-surface)] px-3 py-1 text-xs font-semibold text-[var(--miro-ink)]',
    })
  }

  if (chatSlots.travelers) {
    chips.push({
      key: 'travelers',
      label: `👥 ${t('slots.travelers', { count: chatSlots.travelers })}`,
      className:
        'rounded-full border border-[var(--miro-hairline)] bg-[var(--miro-surface)] px-3 py-1 text-xs font-semibold text-[var(--miro-ink)]',
    })
  }

  if (chatSlots.budget != null) {
    chips.push({
      key: 'budget',
      label: `💰 ${t('slots.budget', { amount: chatSlots.budget })}`,
      className:
        'rounded-full bg-[var(--miro-orange-light)] px-3 py-1 text-xs font-semibold text-[var(--miro-orange-dark)]',
    })
  }

  if (chatSlots.pace) {
    chips.push({
      key: 'pace',
      label: `⚡ ${t('slots.pace', { pace: chatSlots.pace })}`,
      className:
        'rounded-full bg-[var(--miro-rose-light)] px-3 py-1 text-xs font-semibold text-[#1c1c1e] dark:text-[var(--miro-ink)]',
    })
  }

  if (chatSlots.hotel_level) {
    chips.push({
      key: 'hotel_level',
      label: `🏨 ${chatSlots.hotel_level}`,
      className:
        'rounded-full border border-[var(--miro-hairline)] bg-[var(--miro-surface)] px-3 py-1 text-xs font-semibold text-[var(--miro-ink)]',
    })
  }

  for (const field of missingMandatory) {
    const localizedField = t(`slots.fields.${field}`, { defaultValue: field })
    chips.push({
      key: `missing:${field}`,
      label: t('slots.missing', { field: localizedField }),
      className:
        'rounded-full bg-[var(--miro-surface-yellow)] px-3 py-1 text-xs font-semibold text-[var(--miro-yellow-dark)]',
    })
  }

  return chips
}
