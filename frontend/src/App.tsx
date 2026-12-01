import { useEffect, useState } from "react";
import AppHeader from "./components/layout/AppHeader";
import type { PageView } from "./components/layout/AppHeader";
import {
  getTripDetail,
  listUserMemories,
  readGuestMemories,
  readStoredUserId,
  writeGuestMemories,
  writeStoredUserId,
} from "./services/api";
import type { AgentRunMetrics, GuestMemoryItem, Itinerary } from "./types";
import History from "./views/History";
import Home from "./views/Home";
import MemoryMetrics from "./views/MemoryMetrics";
import Result from "./views/Result";

type RouteState = {
  view: PageView;
  tripId: string | null;
};

const viewValues: PageView[] = ["home", "result", "history", "memory"];
const CHAT_SESSION_STORAGE_KEY = "ai_travel_chat_session_id";
const canUseBrowser = typeof window !== "undefined";

function readRouteState(): RouteState {
  if (!canUseBrowser) {
    return { view: "home", tripId: null };
  }

  const params = new URLSearchParams(window.location.search);
  const requestedView = params.get("view");
  const view = viewValues.includes(requestedView as PageView)
    ? (requestedView as PageView)
    : "home";

  return {
    view,
    tripId: params.get("trip_id"),
  };
}

function writeRouteState(view: PageView, tripId?: string | null) {
  if (!canUseBrowser) {
    return;
  }

  const url = new URL(window.location.href);

  if (view === "home") {
    url.searchParams.delete("view");
    url.searchParams.delete("trip_id");
  } else {
    url.searchParams.set("view", view);
    if (view === "result" && tripId) {
      url.searchParams.set("trip_id", tripId);
    } else {
      url.searchParams.delete("trip_id");
    }
  }

  window.history.pushState({}, "", url);
}

function cacheItinerary(itinerary: Itinerary) {
  if (!canUseBrowser) {
    return;
  }

  try {
    sessionStorage.setItem(
      `trip:${itinerary.trip_id}`,
      JSON.stringify(itinerary)
    );
  } catch (error) {
    console.warn("Unable to cache itinerary in sessionStorage", error);
  }
}

function readCachedItinerary(tripId: string): Itinerary | null {
  if (!canUseBrowser) {
    return null;
  }

  try {
    const cached = sessionStorage.getItem(`trip:${tripId}`);
    return cached ? (JSON.parse(cached) as Itinerary) : null;
  } catch (error) {
    console.warn("Unable to read cached itinerary from sessionStorage", error);
    return null;
  }
}

function readStoredChatSessionId(): string | null {
  if (!canUseBrowser) {
    return null;
  }
  try {
    return sessionStorage.getItem(CHAT_SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredChatSessionId(sessionId: string | null) {
  if (!canUseBrowser) {
    return;
  }
  try {
    if (sessionId) {
      sessionStorage.setItem(CHAT_SESSION_STORAGE_KEY, sessionId);
    } else {
      sessionStorage.removeItem(CHAT_SESSION_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota / privacy errors
  }
}

function App() {
  const [currentView, setCurrentView] = useState<PageView>("home");
  const [routeTripId, setRouteTripId] = useState<string | null>(null);
  const [latestItinerary, setLatestItinerary] = useState<Itinerary | null>(
    null
  );
  const [isItineraryDirty, setIsItineraryDirty] = useState(false);
  const [latestRunMetrics, setLatestRunMetrics] =
    useState<AgentRunMetrics | null>(null);
  const [chatSessionId, setChatSessionId] = useState<string | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeError, setRouteError] = useState("");

  const [activeUserId, setActiveUserId] = useState<string | null>(null);
  const [guestMemories, setGuestMemories] = useState<GuestMemoryItem[]>([]);
  const [memberMemoryCount, setMemberMemoryCount] = useState(0);

  // Hydrate browser-local identity, guest memories & chat session on mount
  useEffect(() => {
    setActiveUserId(readStoredUserId());
    setGuestMemories(readGuestMemories());
    setChatSessionId(readStoredChatSessionId());
  }, []);

  // Keep member memory count fresh for header pill
  useEffect(() => {
    if (!activeUserId) {
      setMemberMemoryCount(0);
      return;
    }
    let cancelled = false;
    async function syncCount() {
      try {
        const res = await listUserMemories(activeUserId as string);
        if (!cancelled) {
          setMemberMemoryCount(res.total);
        }
      } catch {
        // Ignore network errors when backend is offline
      }
    }
    void syncCount();
    return () => {
      cancelled = true;
    };
  }, [activeUserId, latestItinerary?.trip_id]);

  function handleChatSessionChange(sessionId: string | null) {
    setChatSessionId(sessionId);
    writeStoredChatSessionId(sessionId);
  }

  function showHome() {
    setCurrentView("home");
    setRouteTripId(null);
    setRouteError("");
    writeRouteState("home");
  }

  function showHistory() {
    setCurrentView("history");
    setRouteTripId(null);
    setRouteError("");
    writeRouteState("history");
  }

  function showMemoryMetrics() {
    setCurrentView("memory");
    setRouteTripId(null);
    setRouteError("");
    writeRouteState("memory");
  }

  function showResult(itinerary: Itinerary) {
    cacheItinerary(itinerary);
    setLatestItinerary(itinerary);
    setCurrentView("result");
    setRouteTripId(itinerary.trip_id);
    setRouteError("");
    writeRouteState("result", itinerary.trip_id);
  }

  function handleGenerated(
    itinerary: Itinerary,
    metrics?: AgentRunMetrics | null,
    openResultPage = false
  ) {
    cacheItinerary(itinerary);
    setLatestItinerary(itinerary);
    setIsItineraryDirty(true);
    if (metrics !== undefined) {
      setLatestRunMetrics(metrics);
    }
    if (openResultPage) {
      showResult(itinerary);
    }
  }

  function openTrip(itinerary: Itinerary) {
    setLatestRunMetrics(null);
    setIsItineraryDirty(false);
    showResult(itinerary);
  }

  function updateCurrentItinerary(itinerary: Itinerary) {
    setIsItineraryDirty(true);
    showResult(itinerary);
  }

  function handleSwitchAccount(userId: string | null) {
    writeStoredUserId(userId);
    setActiveUserId(userId);
  }

  function handleUpdateGuestMemories(items: GuestMemoryItem[]) {
    const saved = writeGuestMemories(items);
    setGuestMemories(saved);
  }

  useEffect(() => {
    function handlePopState() {
      const nextRoute = readRouteState();
      setCurrentView(nextRoute.view);
      setRouteTripId(nextRoute.tripId);
      setRouteError("");
    }

    handlePopState();
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    if (currentView !== "result" || !routeTripId) {
      return;
    }

    if (latestItinerary?.trip_id === routeTripId) {
      return;
    }

    const tripId = routeTripId;
    const cached = readCachedItinerary(tripId);
    if (cached) {
      setLatestItinerary(cached);
    }

    let cancelled = false;
    async function loadRouteTrip() {
      setRouteLoading(true);
      setRouteError("");
      try {
        const response = await getTripDetail(tripId);
        if (!cancelled) {
          setLatestItinerary(response.itinerary);
          setIsItineraryDirty(false);
          cacheItinerary(response.itinerary);
        }
      } catch (error) {
        console.error(error);
        if (!cancelled && !cached) {
          setLatestItinerary(null);
          setRouteError(
            "Unable to load this itinerary from link; please open the saved trip from Saved Trips."
          );
        }
      } finally {
        if (!cancelled) {
          setRouteLoading(false);
        }
      }
    }

    void loadRouteTrip();
    return () => {
      cancelled = true;
    };
  }, [currentView, latestItinerary?.trip_id, routeTripId]);

  const activeMemCount = activeUserId
    ? memberMemoryCount
    : guestMemories.length;

  return (
    <div className="relative min-h-screen bg-slate-50 pb-16">
      <AppHeader
        currentView={currentView}
        hasTrip={Boolean(latestItinerary || routeTripId)}
        tripLabel={latestItinerary?.destination}
        activeUserId={activeUserId}
        activeMemCount={activeMemCount}
        isDirty={isItineraryDirty}
        onShowHome={showHome}
        onShowResult={() => {
          if (latestItinerary) {
            showResult(latestItinerary);
          }
        }}
        onShowHistory={showHistory}
        onShowMemory={showMemoryMetrics}
      />

      <main className="max-w-6xl mx-auto px-4">
        {currentView === "home" && (
          <Home
            activeUserId={activeUserId}
            guestMemories={guestMemories}
            chatSessionId={chatSessionId}
            latestItinerary={latestItinerary}
            onChatSessionChange={handleChatSessionChange}
            onGenerated={handleGenerated}
            onOpenResult={() => {
              if (latestItinerary) {
                showResult(latestItinerary);
              }
            }}
          />
        )}

        {currentView === "result" && routeLoading && (
          <div className="mb-4 rounded-md border bg-white px-4 py-3 text-sm text-slate-500">
            Loading itinerary from link...
          </div>
        )}
        {currentView === "result" && routeError && (
          <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {routeError}
          </div>
        )}
        {currentView === "result" && (
          <Result
            itinerary={latestItinerary}
            activeUserId={activeUserId}
            guestMemories={guestMemories}
            latestRunMetrics={latestRunMetrics}
            isDirty={isItineraryDirty}
            onBackHome={showHome}
            onViewHistory={showHistory}
            onUpdated={updateCurrentItinerary}
            onSaved={() => setIsItineraryDirty(false)}
          />
        )}

        {currentView === "history" && (
          <History
            active
            activeUserId={activeUserId}
            onOpenTrip={openTrip}
          />
        )}

        {currentView === "memory" && (
          <MemoryMetrics
            active
            activeUserId={activeUserId}
            guestMemories={guestMemories}
            onSwitchAccount={handleSwitchAccount}
            onUpdateGuestMemories={handleUpdateGuestMemories}
            onMemberMemoryCountChange={setMemberMemoryCount}
          />
        )}
      </main>
    </div>
  );
}

export default App;
