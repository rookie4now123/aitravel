import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { deleteTrip, getTripDetail, listTrips } from "../services/api";
import type { Itinerary, TripSummaryItem } from "../types";
import { formatTimestamp } from "../utils/tripFormatters";

const CARD_PASTEL_ACCENTS = [
  "bg-[#ffd02f]",
  "bg-[#0fbcb0]",
  "bg-[#ffd8f4]",
  "bg-[#ff9999]",
  "bg-[#4262ff]",
];

type Props = {
  active: boolean;
  activeUserId: string | null;
  onOpenTrip: (itinerary: Itinerary) => void;
};

export default function History({ active, activeUserId, onOpenTrip }: Props) {
  const [loading, setLoading] = useState(active);
  const [items, setItems] = useState<TripSummaryItem[]>([]);
  const [openingTripId, setOpeningTripId] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState("");
  const [deletingTripId, setDeletingTripId] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [onlyMyTrips, setOnlyMyTrips] = useState(Boolean(activeUserId));

  useEffect(() => {
    setOnlyMyTrips(Boolean(activeUserId));
  }, [activeUserId]);

  async function loadTrips() {
    setLoading(true);
    try {
      const response = await listTrips(
        onlyMyTrips && activeUserId ? activeUserId : null
      );
      setItems(response.items);
    } catch (error) {
      console.error(error);
      toast.error("Failed to load history list.");
    } finally {
      setLoading(false);
    }
  }

  async function openTrip(tripId: string) {
    setOpeningTripId(tripId);
    try {
      const response = await getTripDetail(tripId);
      onOpenTrip(response.itinerary);
      toast.success("Loaded saved trip itinerary.");
    } catch (error) {
      console.error(error);
      toast.error("Failed to read trip details.");
    } finally {
      setOpeningTripId("");
    }
  }

  async function removeTrip(tripId: string) {
    setDeletingTripId(tripId);
    try {
      await deleteTrip(tripId);
      setItems((prev) => prev.filter((item) => item.trip_id !== tripId));
      setConfirmDeleteId("");
      toast.success("Trip deleted from history.");
    } catch (error) {
      console.error(error);
      toast.error("Failed to delete trip.");
    } finally {
      setDeletingTripId("");
    }
  }

  useEffect(() => {
    if (active) {
      void loadTrips();
    }
  }, [active, activeUserId, onlyMyTrips]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      return items;
    }
    return items.filter(
      (item) =>
        item.destination.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.trip_id.toLowerCase().includes(q)
    );
  }, [items, searchQuery]);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap justify-between items-end gap-4 pb-6 border-b border-[var(--miro-hairline-soft)]">
        <div className="space-y-1.5">
          <span className="inline-block rounded-full bg-[var(--miro-teal-light)] px-3 py-1 text-xs font-semibold text-[var(--miro-moss-dark)]">
            Trip Boards
          </span>
          <h1 className="text-3xl sm:text-[36px] font-medium tracking-[-0.5px] leading-[1.2] text-[var(--miro-ink-deep)]">
            Saved Trips
          </h1>
          <p className="text-sm text-[var(--miro-slate)]">
            Browse, reopen, or clean up your saved multi-city boards.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Input
            className="w-60 h-10 bg-[var(--miro-surface)] border-[var(--miro-hairline)]"
            value={searchQuery}
            placeholder="Filter by destination..."
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {activeUserId && (
            <Button
              type="button"
              size="sm"
              variant={onlyMyTrips ? "default" : "outline"}
              onClick={() => setOnlyMyTrips((prev) => !prev)}
            >
              {onlyMyTrips ? `Mine (${activeUserId})` : "All Users"}
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" onClick={loadTrips}>
            Refresh
          </Button>
        </div>
      </div>

      {loading ? (
        <div
          aria-busy="true"
          aria-label="Loading saved itineraries"
          className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6"
        >
          {[0, 1, 2].map((idx) => (
            <Card
              key={idx}
              className="flex flex-col justify-between overflow-hidden border-[var(--miro-hairline)] rounded-2xl min-h-[236px]"
            >
              <div>
                <div className={`h-2 w-full ${CARD_PASTEL_ACCENTS[idx]}`} />
                <div className="p-6 pb-2 space-y-2.5">
                  <div className="h-6 w-2/3 rounded-lg bg-[var(--miro-surface)]" />
                  <div className="h-3.5 w-1/2 rounded-md bg-[var(--miro-surface)]" />
                </div>
              </div>
              <div className="p-6 pt-3 space-y-4">
                <div className="space-y-2">
                  <div className="h-3.5 w-full rounded bg-[var(--miro-surface)]" />
                  <div className="h-3.5 w-5/6 rounded bg-[var(--miro-surface)]" />
                </div>
                <div className="flex items-center gap-2 pt-1">
                  <div className="h-9 flex-1 rounded-full bg-[var(--miro-surface)]" />
                  <div className="h-9 w-20 rounded-full bg-[var(--miro-surface)]" />
                </div>
              </div>
            </Card>
          ))}
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="text-center py-14 rounded-[28px] border border-dashed border-[var(--miro-hairline-strong)] bg-[var(--miro-surface-soft)] text-sm text-[var(--miro-slate)]">
          {items.length === 0
            ? "No saved trips available yet."
            : "No saved trips match your filter."}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredItems.map((item, idx) => {
            const isConfirming = confirmDeleteId === item.trip_id;
            const isOpening = openingTripId === item.trip_id;
            const isDeleting = deletingTripId === item.trip_id;
            const accentBar =
              CARD_PASTEL_ACCENTS[idx % CARD_PASTEL_ACCENTS.length];

            return (
              <Card
                key={item.trip_id}
                className="flex flex-col justify-between overflow-hidden border-[var(--miro-hairline)] rounded-2xl"
              >
                <div>
                  <div className={`h-2 w-full ${accentBar}`} />
                  <CardHeader className="pb-2 pt-5">
                    <CardTitle className="flex items-start justify-between gap-2 text-xl font-medium">
                      <span className="text-[var(--miro-ink-deep)]">
                        {item.destination}
                      </span>
                      {item.user_id && (
                        <span className="shrink-0 rounded-full bg-[var(--miro-surface)] border border-[var(--miro-hairline)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--miro-slate)]">
                          👤 {item.user_id}
                        </span>
                      )}
                    </CardTitle>
                    <p className="text-xs text-[var(--miro-stone)]">
                      Updated {formatTimestamp(item.updated_at || item.created_at)}
                    </p>
                  </CardHeader>
                </div>

                <CardContent className="space-y-4">
                  <p className="text-sm text-[var(--miro-slate)] line-clamp-3 leading-relaxed">
                    {item.summary}
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <Button
                      size="sm"
                      className="flex-1"
                      disabled={isOpening || isDeleting}
                      onClick={() => void openTrip(item.trip_id)}
                    >
                      {isOpening ? "Opening..." : "Open Board"}
                    </Button>
                    {isConfirming ? (
                      <>
                        <Button
                          variant="destructive"
                          size="sm"
                          disabled={isDeleting}
                          onClick={() => void removeTrip(item.trip_id)}
                        >
                          {isDeleting ? "Deleting..." : "Confirm"}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={isDeleting}
                          onClick={() => setConfirmDeleteId("")}
                        >
                          Cancel
                        </Button>
                      </>
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        className="text-[var(--miro-coral-dark)] border-[var(--miro-red-border)] hover:bg-[var(--miro-red-bg)]"
                        disabled={isOpening}
                        onClick={() => setConfirmDeleteId(item.trip_id)}
                      >
                        Delete
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
