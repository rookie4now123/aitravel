import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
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
import type { GuestMemoryItem, Itinerary } from '../../types'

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
}

export default function AiAdjustmentCard({
  itinerary,
  activeUserId,
  guestMemories,
  onUpdated,
}: Props) {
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

  async function handleEditOrQuestion() {
    const instruction = editInstruction.trim()
    if (!instruction) {
      toast.warning('Please enter an adjustment instruction or question.')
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
        toast.success('Assistant replied.')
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
        toast.success('Itinerary adjusted!')
      }
    } catch (error) {
      console.error(error)
      toast.error(
        extractApiErrorMessage(
          error,
          'Failed to process request. Please try again.',
        ),
      )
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
            AI Co-Pilot
          </span>
          <span>Intelligent Adjustment &amp; Q&amp;A</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3.5 pt-5">
        <div className="flex flex-wrap gap-3 items-end">
          <div className="flex-1 min-w-[240px]">
            <label className="block text-xs font-medium mb-1.5 text-[var(--miro-slate)]">
              Target Day or Question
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
                  💬 Ask a Question or Full-Trip Chat Update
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
              ? 'Working...'
              : editScope === 'ask_question'
                ? 'Ask Assistant'
                : 'Apply Adjustment'}
          </Button>
        </div>

        <Textarea
          rows={2}
          value={editInstruction}
          placeholder={
            editScope === 'ask_question'
              ? "e.g., 'What should I pack for Miami?' or 'Swap Day 2 and Day 3'"
              : "e.g., 'Make this day more relaxed with indoor museums and a sunset dinner spot'"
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
                  You: {item.question}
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
