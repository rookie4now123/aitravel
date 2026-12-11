import { Plane } from 'lucide-react'

type Props = {
  percent: number
  ariaLabel?: string
  isCompleted?: boolean
  isError?: boolean
}

export default function PlaneRouteProgressBar({
  percent,
  ariaLabel = 'Itinerary generation progress',
  isCompleted = false,
  isError = false,
}: Props) {
  const clamped = Math.max(0, Math.min(100, percent))

  return (
    <div className="relative py-2">
      <div
        role="progressbar"
        aria-label={ariaLabel}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clamped}
        className="h-3 w-full overflow-hidden rounded-full border border-[var(--miro-hairline-soft)] bg-[var(--miro-surface)]"
      >
        <div
          className={`h-full rounded-full transition-all duration-500 ease-out motion-reduce:transition-none ${
            isError
              ? 'bg-[var(--miro-coral)]'
              : isCompleted
                ? 'bg-[var(--miro-success)]'
                : 'bg-gradient-to-r from-[#4262ff] via-[#0fbcb0] to-[#00b473]'
          }`}
          style={{ width: `${clamped}%` }}
        />
      </div>

      {!isError && (
        <div
          aria-hidden="true"
          data-plane-progress-indicator="true"
          className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 transition-all duration-500 ease-out motion-reduce:transition-none"
          style={{ left: `${Math.max(3, Math.min(97, clamped))}%` }}
        >
          <span
            className={`flex h-7 w-7 items-center justify-center rounded-full border-2 bg-[var(--miro-canvas)] shadow-sm ${
              isCompleted
                ? 'border-[var(--miro-success)] text-[var(--miro-success)]'
                : 'border-[var(--miro-blue)] text-[var(--miro-blue)]'
            }`}
          >
            <Plane className="h-3.5 w-3.5 rotate-45" />
          </span>
        </div>
      )}
    </div>
  )
}
