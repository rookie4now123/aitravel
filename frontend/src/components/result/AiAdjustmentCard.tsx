import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import '../../i18n'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import {
  editTrip,
  extractApiErrorMessage,
  formatGuestMemoriesForApi,
  streamChatWithAgent,
} from '../../services/api'
import type {
  GuestMemoryItem,
  Itinerary,
  WeatherConflictDay,
  WeatherReplanResponse,
  WeatherSwapSuggestion,
} from '../../types'
import WeatherSwapPreviewPanel from './WeatherSwapPreviewPanel'

type QaExchange = {
  id: string
  question: string
  answer: string
}

type Props = {
  itinerary: Itinerary
  activeUserId: string | null
  guestMemories: GuestMemoryItem[]
  onUpdated: (itinerary: Itinerary, editedDayIndex?: number | null) => void
  weatherConflicts?: WeatherConflictDay[]
  replanPreview?: WeatherReplanResponse | null
  loadingSwapDayIndex?: number | null
  applyingSwaps?: boolean
  onPreviewWeatherSwaps?: (dayIndex: number) => void
  onApplyWeatherSwaps?: (
    dayIndex: number,
    acceptedSwaps: WeatherSwapSuggestion[],
  ) => void
  onDismissWeatherSwaps?: () => void
}

export default function AiAdjustmentCard({
  itinerary,
  activeUserId,
  guestMemories,
  onUpdated,
  weatherConflicts = [],
  replanPreview = null,
  loadingSwapDayIndex = null,
  applyingSwaps = false,
  onPreviewWeatherSwaps,
  onApplyWeatherSwaps,
  onDismissWeatherSwaps,
}: Props) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  const [editScope, setEditScope] = useState(
    `day_${itinerary.days[0]?.day_index ?? 1}`,
  )
  const [editInstruction, setEditInstruction] = useState('')
  const [qaHistory, setQaHistory] = useState<QaExchange[]>([])
  const [qaSessionId, setQaSessionId] = useState<string | null>(null)

  useEffect(() => {
    setEditScope(`day_${itinerary.days[0]?.day_index ?? 1}`)
    setQaHistory([])
    setQaSessionId(null)
  }, [itinerary.trip_id])

  useEffect(() => {
    if (editScope === 'ask_question') {
      return
    }
    const exists = itinerary.days.some(
      (d) => `day_${d.day_index}` === editScope,
    )
    if (!exists) {
      setEditScope(`day_${itinerary.days[0]?.day_index ?? 1}`)
    }
  }, [editScope, itinerary.days])

  async function handleEditOrQuestion() {
    const instruction = editInstruction.trim()
    if (!instruction) {
      toast.warning(t('result.enterAdjustmentWarning'))
      return
    }

    setEditing(true)
    try {
      if (editScope === 'ask_question') {
        const res = await streamChatWithAgent(
          {
            message: instruction,
            session_id: qaSessionId,
            user_id: activeUserId,
            guest_memories: activeUserId
              ? []
              : formatGuestMemoriesForApi(guestMemories),
            current_itinerary: itinerary,
          },
          {},
        )
        setQaSessionId(res.session_id)
        setQaHistory((prev) => [
          ...prev,
          {
            id: `${Date.now()}`,
            question: instruction,
            answer: res.assistant_message,
          },
        ])
        setEditInstruction('')
        if (res.itinerary) {
          const changedDay = res.itinerary.days.find(
            (d, i) => JSON.stringify(d) !== JSON.stringify(itinerary.days[i]),
          )
          onUpdated(res.itinerary, changedDay?.day_index ?? null)
        }
        toast.success(t('result.assistantReplied'))
      } else {
        const updatedItinerary = await editTrip({
          trip_id: itinerary.trip_id,
          current_itinerary: itinerary,
          user_instruction: instruction,
          edit_scope: editScope,
          preserve_constraints: [
            'Preserve budget structure',
            'Preserve destinations and dates',
          ],
        })
        setEditInstruction('')
        const match = /^day_(\d+)$/.exec(editScope)
        const editedDayIndex = match ? Number(match[1]) : null
        onUpdated(updatedItinerary, editedDayIndex)
        toast.success(t('result.itineraryAdjusted'))
      }
    } catch (error) {
      console.error(error)
      toast.error(extractApiErrorMessage(error, t('result.adjustmentFailed')))
    } finally {
      setEditing(false)
    }
  }

  return (
    <Card
      id="sec-adjust"
      className="border-2 border-[var(--miro-blue)] bg-[var(--miro-surface-featured)]"
    >
      <CardHeader className="border-b border-[var(--miro-blue)]/15 pb-4">
        <CardTitle className="flex items-center gap-2.5">
          <span className="rounded-full bg-[var(--miro-blue)] px-3 py-0.5 text-xs font-semibold text-white">
            {t('result.aiCopilot')}
          </span>
          <span>{t('result.aiAdjustmentTitle')}</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3.5 pt-5">
        {(weatherConflicts.length > 0 || replanPreview !== null) &&
          onPreviewWeatherSwaps &&
          onApplyWeatherSwaps &&
          onDismissWeatherSwaps && (
            <WeatherSwapPreviewPanel
              conflicts={weatherConflicts}
              replanPreview={replanPreview}
              loadingSwapDayIndex={loadingSwapDayIndex}
              applyingSwaps={applyingSwaps}
              onPreviewWeatherSwaps={onPreviewWeatherSwaps}
              onApplyWeatherSwaps={onApplyWeatherSwaps}
              onDismissWeatherSwaps={onDismissWeatherSwaps}
            />
          )}
        <div className="flex flex-wrap gap-3 items-end">
          <div className="flex-1 min-w-[240px]">
            <label className="block text-xs font-medium mb-1.5 text-[var(--miro-slate)]">
              {t('result.targetDayOrQuestion')}
            </label>
            <Select value={editScope} onValueChange={setEditScope}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {itinerary.days.map((day) => (
                  <SelectItem
                    key={day.day_index}
                    value={`day_${day.day_index}`}
                  >
                    Day {day.day_index}
                    {day.city ? ` (${day.city})` : ''} ·{' '}
                    {day.theme || 'Explore'}
                  </SelectItem>
                ))}
                <SelectItem value="ask_question">
                  💬 {t('result.askQuestionOption')}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Button
            variant="blue"
            disabled={editing}
            onClick={handleEditOrQuestion}
          >
            {editing
              ? t('result.working')
              : editScope === 'ask_question'
                ? t('result.askAssistant')
                : t('result.applyAdjustment')}
          </Button>
        </div>

        <Textarea
          rows={2}
          value={editInstruction}
          placeholder={
            editScope === 'ask_question'
              ? t('result.questionPlaceholder')
              : t('result.adjustmentPlaceholder')
          }
          onChange={(e) => setEditInstruction(e.target.value)}
        />

        {qaHistory.length > 0 && (
          <div className="space-y-2.5 max-h-64 overflow-y-auto pt-1">
            {qaHistory.map((item) => (
              <div
                key={item.id}
                className="rounded-2xl border border-[var(--miro-hairline)] bg-[var(--miro-canvas)] p-3.5 text-sm space-y-1.5"
              >
                <div className="text-xs font-semibold text-[var(--miro-blue)]">
                  {t('result.youPrefix')} {item.question}
                </div>
                <div className="text-[var(--miro-ink)] whitespace-pre-wrap leading-relaxed">
                  {item.answer}
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
