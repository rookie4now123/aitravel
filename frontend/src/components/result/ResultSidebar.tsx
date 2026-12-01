import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type Props = {
  hasLegs: boolean;
  saving: boolean;
  isDirty: boolean;
  exportingPdf: boolean;
  exportingMarkdown: boolean;
  onSave: () => void;
  onExportPdf: () => void;
  onExportMarkdown: () => void;
  onBackHome: () => void;
  onViewHistory: () => void;
};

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
      <div className="lg:hidden sticky top-[62px] z-20 rounded-xl border border-slate-200 bg-white/95 backdrop-blur p-2.5 shadow-xs flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="outline" onClick={onBackHome}>
            ← Plan
          </Button>
          <Button size="sm" disabled={saving} onClick={onSave}>
            {saving ? "Saving..." : isDirty ? "Save*" : "Saved ✓"}
          </Button>
          <Button size="sm" variant="outline" onClick={onViewHistory}>
            Saved Trips
          </Button>
        </div>
        <div className="flex items-center gap-1.5">
          <Button size="sm" disabled={exportingPdf} onClick={onExportPdf}>
            {exportingPdf ? "PDF..." : "PDF"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={exportingMarkdown}
            onClick={onExportMarkdown}
          >
            {exportingMarkdown ? "MD..." : "MD"}
          </Button>
        </div>
      </div>

      {/* Desktop Sticky Sidebar */}
      <aside className="hidden lg:block lg:sticky lg:top-20">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center justify-between text-base">
              <span>Itinerary Guide</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold border ${
                  isDirty
                    ? "bg-amber-50 text-amber-800 border-amber-200"
                    : "bg-emerald-50 text-emerald-700 border-emerald-200"
                }`}
              >
                {isDirty ? "Unsaved" : "Saved"}
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <nav className="flex flex-col gap-1.5 text-sm text-slate-600">
              <a href="#sec-overview" className="hover:text-slate-900">
                Overview &amp; Trust
              </a>
              {hasLegs && (
                <a href="#sec-legs" className="hover:text-slate-900">
                  Inter-City Travel Legs
                </a>
              )}
              <a href="#sec-budget" className="hover:text-slate-900">
                Budget &amp; Weather
              </a>
              <a href="#sec-daily" className="hover:text-slate-900">
                Daily Itinerary &amp; Map
              </a>
              <a href="#sec-adjust" className="hover:text-slate-900">
                AI Adjustment &amp; Q&amp;A
              </a>
              <a href="#sec-expenses" className="hover:text-slate-900">
                Day-by-Day Expenses
              </a>
            </nav>

            <div className="space-y-2 pt-2 border-t">
              <Button variant="outline" onClick={onBackHome} className="w-full">
                ← Return to Plan
              </Button>
              <Button disabled={saving} onClick={onSave} className="w-full">
                {saving
                  ? "Saving..."
                  : isDirty
                    ? "Save Itinerary"
                    : "Save Update"}
              </Button>
              <Button
                variant="outline"
                onClick={onViewHistory}
                className="w-full"
              >
                Saved Trips
              </Button>
              <Button
                disabled={exportingPdf}
                onClick={onExportPdf}
                className="w-full"
              >
                {exportingPdf ? "Preparing PDF..." : "Export PDF"}
              </Button>
              <Button
                variant="outline"
                disabled={exportingMarkdown}
                onClick={onExportMarkdown}
                className="w-full"
              >
                {exportingMarkdown ? "Preparing..." : "Export Markdown"}
              </Button>
            </div>
          </CardContent>
        </Card>
      </aside>
    </>
  );
}
