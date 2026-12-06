import type { TripSlots } from '../../types'

export type SlotChip = {
  key: string
  label: string
  className: string
}

export function buildSlotChips(
  chatSlots: TripSlots | null,
  missingMandatory: string[],
): SlotChip[] {
  if (!chatSlots) {
    return []
  }

  const chips: SlotChip[] = []

  if (chatSlots.origin) {
    chips.push({
      key: 'origin',
      label: `✓ Origin: ${chatSlots.origin}`,
      className:
        'rounded-full bg-[var(--miro-teal-light)] px-3 py-1 text-xs font-semibold text-[var(--miro-moss-dark)]',
    })
  }

  if (chatSlots.destinations.length > 0) {
    chips.push({
      key: 'destination',
      label: `✓ Stops: ${chatSlots.destinations
        .map((s) => (s.days ? `${s.city} (${s.days}d)` : s.city))
        .join(' → ')}`,
      className:
        'rounded-full bg-[var(--miro-teal-light)] px-3 py-1 text-xs font-semibold text-[var(--miro-moss-dark)]',
    })
  } else if (chatSlots.destination) {
    chips.push({
      key: 'destination',
      label: `✓ Destination: ${chatSlots.destination}`,
      className:
        'rounded-full bg-[var(--miro-teal-light)] px-3 py-1 text-xs font-semibold text-[var(--miro-moss-dark)]',
    })
  }

  if (chatSlots.start_date && chatSlots.end_date) {
    chips.push({
      key: 'dates',
      label: `✓ Dates: ${chatSlots.start_date} → ${chatSlots.end_date}`,
      className:
        'rounded-full bg-[var(--miro-teal-light)] px-3 py-1 text-xs font-semibold text-[var(--miro-moss-dark)]',
    })
  }

  if (chatSlots.intercity_transport !== 'auto') {
    chips.push({
      key: 'transport',
      label: `🚆 Mode: ${chatSlots.intercity_transport}`,
      className:
        'rounded-full bg-[var(--miro-surface-featured)] px-3 py-1 text-xs font-semibold text-[var(--miro-blue)]',
    })
  }

  if (chatSlots.origin) {
    chips.push({
      key: 'trip_direction',
      label: chatSlots.return_to_origin ? '🔄 Round-trip' : '➡ One-way',
      className:
        'rounded-full border border-[var(--miro-hairline)] bg-[var(--miro-surface)] px-3 py-1 text-xs font-semibold text-[var(--miro-ink)]',
    })
  }

  if (chatSlots.travelers) {
    chips.push({
      key: 'travelers',
      label: `👥 ${chatSlots.travelers} Travelers`,
      className:
        'rounded-full border border-[var(--miro-hairline)] bg-[var(--miro-surface)] px-3 py-1 text-xs font-semibold text-[var(--miro-ink)]',
    })
  }

  if (chatSlots.budget != null) {
    chips.push({
      key: 'budget',
      label: `💰 Budget: $${chatSlots.budget}`,
      className:
        'rounded-full bg-[var(--miro-orange-light)] px-3 py-1 text-xs font-semibold text-[var(--miro-orange-dark)]',
    })
  }

  if (chatSlots.pace) {
    chips.push({
      key: 'pace',
      label: `⚡ Pace: ${chatSlots.pace}`,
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
    chips.push({
      key: `missing:${field}`,
      label: `Missing: ${field}`,
      className:
        'rounded-full bg-[var(--miro-surface-yellow)] px-3 py-1 text-xs font-semibold text-[var(--miro-yellow-dark)]',
    })
  }

  return chips
}
