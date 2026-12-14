type Props = {
  hasValidLegs: boolean
  isDark: boolean
}

export default function MapLegend({ hasValidLegs, isDark }: Props) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--miro-slate)]">
      <div className="flex flex-wrap items-center gap-3">
        <span>🔵 Day Spot</span>
        <span>🏨 Hotel</span>
        <span>🟠 🍽 Restaurant</span>
        <span className="inline-flex items-center gap-1">
          <span className="inline-block w-4 border-t-2 border-dashed border-[#0fbcb0]" />
          Local Day Route
        </span>
        {hasValidLegs && (
          <>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block w-4 border-t-2 border-dashed border-[var(--miro-blue)]" />
              Flight Arc
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block w-4 border-t-2 border-[var(--miro-ink)]" />
              Train
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block w-4 border-t-2 border-[#fcb900]" />
              Car
            </span>
          </>
        )}
      </div>
      <span>{isDark ? 'CartoDB Dark Matter' : 'CartoDB Voyager'}</span>
    </div>
  )
}
