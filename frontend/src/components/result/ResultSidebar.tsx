import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

type Props = {
  hasLegs: boolean
  saving: boolean
  isDirty: boolean
  exportingPdf: boolean
  exportingMarkdown: boolean
  onSave: () => void
  onExportPdf: () => void
  onExportMarkdown: () => void
  onBackHome: () => void
  onViewHistory: () => void
}

export default function ResultSidebar({
  hasLegs,
  saving,
  isDirty,
  exportingPdf,
  exportingMarkdown,
  onSave,
  onExportPdf,
  onExportMarkdown,
  onBackHome,
  onViewHistory,
}: Props) {
  return (
    <>
      {/* Mobile / Tablet Compact Sticky Action Bar */}
      <div className="lg:hidden sticky top-[104px] z-20 rounded-2xl border border-[var(--miro-hairline)] bg-[var(--miro-canvas)]/95 backdrop-blur p-2.5 shadow-sm flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="outline" onClick={onBackHome}>
            ← Plan
          </Button>
          <Button size="sm" disabled={saving} onClick={onSave}>
            {saving ? 'Saving...' : isDirty ? 'Save*' : 'Saved ✓'}
          </Button>
          <Button size="sm" variant="outline" onClick={onViewHistory}>
            Saved Trips
          </Button>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            size="sm"
            variant="blue"
            disabled={exportingPdf}
            onClick={onExportPdf}
          >
            {exportingPdf ? 'PDF...' : 'PDF'}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={exportingMarkdown}
            onClick={onExportMarkdown}
          >
            {exportingMarkdown ? 'MD...' : 'MD'}
          </Button>
        </div>
      </div>

      {/* Desktop Sticky Sidebar */}
      <aside className="hidden lg:block lg:sticky lg:top-28">
        <Card className="border-[var(--miro-hairline)]">
          <CardHeader className="pb-3 border-b border-[var(--miro-hairline-soft)]">
            <CardTitle className="flex items-center justify-between text-base font-medium">
              <span>Board Guide</span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  isDirty
                    ? 'bg-[var(--miro-surface-yellow)] text-[var(--miro-yellow-dark)]'
                    : 'bg-[var(--miro-success)] text-white'
                }`}
              >
                {isDirty ? 'Unsaved' : 'Saved'}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 pt-4">
            <nav className="flex flex-col gap-1 text-sm text-[var(--miro-slate)]">
              <a
                href="#sec-overview"
                className="rounded-lg px-2.5 py-1.5 hover:bg-[var(--miro-surface)] hover:text-[var(--miro-ink)] transition-colors"
              >
                Overview &amp; Trust
              </a>
              {hasLegs && (
                <a
                  href="#sec-legs"
                  className="rounded-lg px-2.5 py-1.5 hover:bg-[var(--miro-surface)] hover:text-[var(--miro-ink)] transition-colors"
                >
                  Inter-City Travel Legs
                </a>
              )}
              <a
                href="#sec-budget"
                className="rounded-lg px-2.5 py-1.5 hover:bg-[var(--miro-surface)] hover:text-[var(--miro-ink)] transition-colors"
              >
                Budget &amp; Weather
              </a>
              <a
                href="#sec-daily"
                className="rounded-lg px-2.5 py-1.5 hover:bg-[var(--miro-surface)] hover:text-[var(--miro-ink)] transition-colors"
              >
                Daily Itinerary &amp; Map
              </a>
              <a
                href="#sec-adjust"
                className="rounded-lg px-2.5 py-1.5 hover:bg-[var(--miro-surface)] hover:text-[var(--miro-ink)] transition-colors"
              >
                AI Adjustment &amp; Q&amp;A
              </a>
              <a
                href="#sec-expenses"
                className="rounded-lg px-2.5 py-1.5 hover:bg-[var(--miro-surface)] hover:text-[var(--miro-ink)] transition-colors"
              >
                Day-by-Day Expenses
              </a>
            </nav>

            <div className="space-y-2 pt-3 border-t border-[var(--miro-hairline-soft)]">
              <Button disabled={saving} onClick={onSave} className="w-full">
                {saving
                  ? 'Saving...'
                  : isDirty
                    ? 'Save Itinerary'
                    : 'Save Update'}
              </Button>
              <Button
                variant="blue"
                disabled={exportingPdf}
                onClick={onExportPdf}
                className="w-full"
              >
                {exportingPdf ? 'Preparing PDF...' : 'Export PDF'}
              </Button>
              <Button
                variant="outline"
                disabled={exportingMarkdown}
                onClick={onExportMarkdown}
                className="w-full"
              >
                {exportingMarkdown ? 'Preparing...' : 'Export Markdown'}
              </Button>
              <Button
                variant="outline"
                onClick={onViewHistory}
                className="w-full"
              >
                Saved Trips
              </Button>
              <Button variant="ghost" onClick={onBackHome} className="w-full">
                ← Return to Workspace
              </Button>
            </div>
          </CardContent>
        </Card>
      </aside>
    </>
  )
}
