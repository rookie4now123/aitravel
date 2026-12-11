import { useCallback } from 'react'
import { createFileRoute } from '@tanstack/react-router'

import TripPlannerApp, { parsePageView } from '#/App'
import type { PageView } from '#/components/layout/AppHeader'
import { Toaster } from '#/components/ui/sonner'

type IndexSearch = {
  view?: PageView
  trip_id?: string
}

export const Route = createFileRoute('/')({
  validateSearch: (search: Record<string, unknown>): IndexSearch => {
    const view = parsePageView(
      typeof search.view === 'string' ? search.view : null,
    )
    const trip_id =
      typeof search.trip_id === 'string' && search.trip_id.trim().length > 0
        ? search.trip_id
        : undefined
    return {
      view: view === 'home' ? undefined : view,
      trip_id,
    }
  },
  component: TripPlannerRoute,
})

function TripPlannerRoute() {
  const { view, trip_id } = Route.useSearch()
  const navigate = Route.useNavigate()

  const handleRouteChange = useCallback(
    (nextView: PageView, nextTripId?: string | null, replace = false) => {
      void navigate({
        search: {
          view: nextView === 'home' ? undefined : nextView,
          trip_id: nextView === 'result' && nextTripId ? nextTripId : undefined,
        },
        replace,
      })
    },
    [navigate],
  )

  return (
    <>
      <TripPlannerApp
        initialView={view ?? 'home'}
        initialTripId={trip_id ?? null}
        onRouteChange={handleRouteChange}
      />
      <Toaster />
    </>
  )
}
