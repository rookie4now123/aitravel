import { Calendar } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import '../../i18n'

type Props = {
  hasLegs: boolean
  saving: boolean
  isDirty: boolean
  exportingPdf: boolean
  exportingMarkdown: boolean
  exportingIcs: boolean
  onSave: () => void
  onExportPdf: () => void
  onExportMarkdown: () => void
  onExportIcs: () => void
  onBackHome: () => void
  onViewHistory: () => void
}

export default function ResultSidebar({
  hasLegs,
  saving,
  isDirty,
  exportingPdf,
  exportingMarkdown,
  exportingIcs,
  onSave,
  onExportPdf,
  onExportMarkdown,
  onExportIcs,
  onBackHome,
  onViewHistory,
}: Props) {
  const { t } = useTranslation()
  return (
    <>
      {/* Mobile / Tablet Compact Sticky Action Bar */}
      <div className="lg:hidden sticky top-[72px] z-20 rounded-2xl border border-[var(--miro-hairline)] bg-[var(--miro-canvas)]/95 backdrop-blur p-2.5 shadow-sm flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="outline" onClick={onBackHome}>
            ← Plan
          </Button>
          <Button size="sm" disabled={saving} onClick={onSave}>
            {saving
              ? t('common.saving')
              : isDirty
                ? `${t('common.save')}*`
                : `${t('common.saved')} ✓`}
          </Button>
          <Button size="sm" variant="outline" onClick={onViewHistory}>
            {t('nav.savedTrips')}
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
          <Button
            size="sm"
            variant="outline"
            disabled={exportingIcs}
            onClick={onExportIcs}
          >
            {exportingIcs ? 'ICS...' : 'ICS'}
          </Button>
        </div>
      </div>

      {/* Desktop Sticky Sidebar */}
      <aside className="hidden lg:block lg:sticky lg:top-20">
        <Card className="border-[var(--miro-hairline)]">
          <CardHeader className="pb-3 border-b border-[var(--miro-hairline-soft)]">
            <CardTitle className="flex items-center justify-between text-base font-medium">
              <span>{t('result.boardGuide')}</span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  isDirty
                    ? 'bg-[var(--miro-surface-yellow)] text-[var(--miro-yellow-dark)]'
                    : 'bg-[var(--miro-success)] text-white'
                }`}
              >
                {isDirty ? t('common.unsaved') : t('common.saved')}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 pt-4">
            <nav className="flex flex-col gap-1 text-sm text-[var(--miro-slate)]">
              <a
                href="#sec-overview"
                className="rounded-lg px-2.5 py-1.5 hover:bg-[var(--miro-surface)] hover:text-[var(--miro-ink)] transition-colors"
              >
                {t('result.sections.overviewTrust')}
              </a>
              {hasLegs && (
                <a
                  href="#sec-legs"
                  className="rounded-lg px-2.5 py-1.5 hover:bg-[var(--miro-surface)] hover:text-[var(--miro-ink)] transition-colors"
                >
                  {t('result.sections.intercityLegs')}
                </a>
              )}
              <a
                href="#sec-budget"
                className="rounded-lg px-2.5 py-1.5 hover:bg-[var(--miro-surface)] hover:text-[var(--miro-ink)] transition-colors"
              >
                {t('result.sections.budgetWeather')}
              </a>
              <a
                href="#sec-daily"
                className="rounded-lg px-2.5 py-1.5 hover:bg-[var(--miro-surface)] hover:text-[var(--miro-ink)] transition-colors"
              >
                {t('result.sections.dailyItineraryMap')}
              </a>
              <a
                href="#sec-adjust"
                className="rounded-lg px-2.5 py-1.5 hover:bg-[var(--miro-surface)] hover:text-[var(--miro-ink)] transition-colors"
              >
                {t('result.sections.aiAdjustmentQa')}
              </a>
              <a
                href="#sec-expenses"
                className="rounded-lg px-2.5 py-1.5 hover:bg-[var(--miro-surface)] hover:text-[var(--miro-ink)] transition-colors"
              >
                {t('result.sections.dayByDayExpenses')}
              </a>
            </nav>

            <div className="space-y-2 pt-3 border-t border-[var(--miro-hairline-soft)]">
              <Button disabled={saving} onClick={onSave} className="w-full">
                {saving
                  ? t('common.saving')
                  : isDirty
                    ? t('result.saveItinerary')
                    : t('result.saveUpdate')}
              </Button>
              <Button
                variant="blue"
                disabled={exportingPdf}
                onClick={onExportPdf}
                className="w-full"
              >
                {exportingPdf
                  ? t('result.preparingPdf')
                  : t('result.exportPdf')}
              </Button>
              <Button
                variant="outline"
                disabled={exportingMarkdown}
                onClick={onExportMarkdown}
                className="w-full"
              >
                {exportingMarkdown
                  ? t('result.preparingGeneric')
                  : t('result.exportMarkdown')}
              </Button>
              <Button
                variant="outline"
                disabled={exportingIcs}
                onClick={onExportIcs}
                className="w-full"
              >
                <Calendar className="h-4 w-4" />
                {exportingIcs
                  ? t('result.preparingIcs')
                  : t('result.exportIcs')}
              </Button>
              <Button
                variant="outline"
                onClick={onViewHistory}
                className="w-full"
              >
                {t('nav.savedTrips')}
              </Button>
              <Button variant="ghost" onClick={onBackHome} className="w-full">
                {t('result.returnToWorkspace')}
              </Button>
            </div>
          </CardContent>
        </Card>
      </aside>
    </>
  )
}
