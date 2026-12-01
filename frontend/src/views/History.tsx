import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { deleteTrip, getTripDetail, listTrips } from "../services/api";
import type { Itinerary, TripSummaryItem } from "../types";
import { formatTimestamp } from "../utils/tripFormatters";

type Props = {
  active: boolean;
  activeUserId: string | null;
  onOpenTrip: (itinerary: Itinerary) => void;
};

export default function History({ active, activeUserId, onOpenTrip }: Props) {
  const [loading, setLoading] = useState(false);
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
    <div className="space-y-6">
      <div className="flex flex-wrap justify-between items-center gap-4">
        <div>
          <h2 className="text-2xl font-bold">Saved Trips</h2>
          <p className="text-sm text-slate-600">
            Browse, reopen, or remove your saved itineraries.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Input
            className="w-56"
            value={searchQuery}
            placeholder="Filter by destination..."
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {activeUserId && (
            <Button
              type="button"
              variant={onlyMyTrips ? "default" : "outline"}
              onClick={() => setOnlyMyTrips((prev) => !prev)}
            >
              {onlyMyTrips ? `Mine (${activeUserId})` : "All Users"}
            </Button>
          )}
          <Button type="button" variant="outline" onClick={loadTrips}>
            Refresh
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="text-center py-8 text-sm text-slate-500">
          Loading saved itineraries...
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="text-center py-10 rounded-xl border border-dashed text-sm text-slate-500">
          {items.length === 0
            ? "No saved trips available yet."
            : "No saved trips match your filter."}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredItems.map((item) => {
            const isConfirming = confirmDeleteId === item.trip_id;
            const isOpening = openingTripId === item.trip_id;
            const isDeleting = deletingTripId === item.trip_id;

            return (
              <Card key={item.trip_id} className="flex flex-col justify-between">
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-start justify-between gap-2 text-lg">
                    <span>{item.destination}</span>
                    {item.user_id && (
                      <span className="shrink-0 rounded-full bg-slate-100 border px-2 py-0.5 text-[11px] font-medium text-slate-700">
                        👤 {item.user_id}
                      </span>
                    )}
                  </CardTitle>
                  <p className="text-xs text-slate-500">
                    Updated {formatTimestamp(item.updated_at || item.created_at)}
                  </p>
                </CardHeader>
                <CardContent className="space-y-4">
                  <p className="text-sm text-slate-700 line-clamp-3">
                    {item.summary}
                  </p>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="flex-1"
                      disabled={isOpening || isDeleting}
                      onClick={() => void openTrip(item.trip_id)}
                    >
                      {isOpening ? "Opening..." : "View Details"}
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
                        className="text-red-600 hover:text-red-700 hover:bg-red-50"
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
