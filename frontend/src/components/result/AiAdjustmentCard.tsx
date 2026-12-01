import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  editTrip,
  formatGuestMemoriesForApi,
  streamChatWithAgent,
} from "../../services/api";
import type { GuestMemoryItem, Itinerary } from "../../types";

type QaExchange = {
  id: string;
  question: string;
  answer: string;
};

type Props = {
  itinerary: Itinerary;
  activeUserId: string | null;
  guestMemories: GuestMemoryItem[];
  onUpdated: (itinerary: Itinerary) => void;
};

export default function AiAdjustmentCard({
  itinerary,
  activeUserId,
  guestMemories,
  onUpdated,
}: Props) {
  const [editing, setEditing] = useState(false);
  const [editScope, setEditScope] = useState(
    `day_${itinerary.days[0]?.day_index ?? 1}`
  );
  const [editInstruction, setEditInstruction] = useState("");
  const [qaHistory, setQaHistory] = useState<QaExchange[]>([]);

  useEffect(() => {
    setEditScope(`day_${itinerary.days[0]?.day_index ?? 1}`);
    setQaHistory([]);
  }, [itinerary.trip_id]);

  async function handleEditOrQuestion() {
    const instruction = editInstruction.trim();
    if (!instruction) {
      toast.warning("Please enter an adjustment instruction or question.");
      return;
    }

    setEditing(true);
    try {
      if (editScope === "ask_question") {
        const res = await streamChatWithAgent(
          {
            message: instruction,
            user_id: activeUserId,
            guest_memories: activeUserId
              ? []
              : formatGuestMemoriesForApi(guestMemories),
            current_itinerary: itinerary,
          },
          {}
        );
        setQaHistory((prev) => [
          ...prev,
          {
            id: `${Date.now()}`,
            question: instruction,
            answer: res.assistant_message,
          },
        ]);
        setEditInstruction("");
        if (res.itinerary) {
          onUpdated(res.itinerary);
        }
        toast.success("Assistant replied.");
      } else {
        const updatedItinerary = await editTrip({
          trip_id: itinerary.trip_id,
          current_itinerary: itinerary,
          user_instruction: instruction,
          edit_scope: editScope,
          preserve_constraints: [
            "Preserve budget structure",
            "Preserve destinations and dates",
          ],
        });
        setEditInstruction("");
        onUpdated(updatedItinerary);
        toast.success("Itinerary adjusted!");
      }
    } catch (error) {
      console.error(error);
      toast.error("Failed to process request. Please try again.");
    } finally {
      setEditing(false);
    }
  }

  return (
    <Card id="sec-adjust">
      <CardHeader>
        <CardTitle>✨ Intelligent Adjustment &amp; Q&amp;A</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-3 items-end">
          <div className="flex-1 min-w-[240px]">
            <label className="block text-xs font-medium mb-1.5 text-slate-600">
              Target Day or Question
            </label>
            <Select value={editScope} onValueChange={setEditScope}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {itinerary.days.map((day) => (
                  <SelectItem key={day.day_index} value={`day_${day.day_index}`}>
                    Day {day.day_index}
                    {day.city ? ` (${day.city})` : ""} ·{" "}
                    {day.theme || "Explore"}
                  </SelectItem>
                ))}
                <SelectItem value="ask_question">
                  💬 Ask a Question or Full-Trip Chat Update
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Button disabled={editing} onClick={handleEditOrQuestion}>
            {editing
              ? "Working..."
              : editScope === "ask_question"
                ? "Ask Assistant"
                : "Apply Adjustment"}
          </Button>
        </div>

        <Textarea
          rows={2}
          value={editInstruction}
          placeholder={
            editScope === "ask_question"
              ? "e.g., 'What should I pack for Miami?' or 'Swap Day 2 and Day 3'"
              : "e.g., 'Make this day more relaxed with indoor museums and a sunset dinner spot'"
          }
          onChange={(e) => setEditInstruction(e.target.value)}
        />

        {qaHistory.length > 0 && (
          <div className="space-y-2 max-h-64 overflow-y-auto pt-1">
            {qaHistory.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-blue-200 bg-blue-50/70 p-3 text-sm space-y-1"
              >
                <div className="text-xs font-semibold text-blue-900">
                  You: {item.question}
                </div>
                <div className="text-slate-800 whitespace-pre-wrap">
                  {item.answer}
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
