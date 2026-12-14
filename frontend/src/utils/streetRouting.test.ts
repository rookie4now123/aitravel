import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import {
  clearStreetRouteCache,
  fetchStreetRouteLegs,
  formatDistance,
  formatDuration,
  googleMapsDirectionsUrl,
  haversineKm,
  suggestLandMode,
} from './streetRouting'

function startFakeOsrmServer(
  handler: (url: string) => { status: number; body: unknown },
) {
  const requests: string[] = []
  const server = createServer((req, res) => {
    const reqUrl = req.url ?? ''
    requests.push(reqUrl)
    const { status, body } = handler(reqUrl)
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(body))
  })

  return new Promise<{
    baseUrl: string
    requests: string[]
    close: () => Promise<void>
  }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        requests,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done())
          }),
      })
    })
  })
}

afterEach(() => {
  clearStreetRouteCache()
})

describe('streetRouting utilities', () => {
  it('computes distances, recommends walk vs drive mode, and formats labels', () => {
    const closeKm = haversineKm([40.4168, -3.7038], [40.4153, -3.7074])
    expect(closeKm).toBeLessThan(1)
    expect(
      suggestLandMode([
        [40.4168, -3.7038],
        [40.4153, -3.7074],
      ]),
    ).toBe('foot')

    expect(
      suggestLandMode([
        [40.4168, -3.7038],
        [40.453, -3.6883],
      ]),
    ).toBe('car')

    expect(formatDistance(94)).toBe('90 m')
    expect(formatDistance(1460)).toBe('1.5 km')
    expect(formatDuration(45)).toBe('1 min')
    expect(formatDuration(3900)).toBe('1h 5m')
    expect(googleMapsDirectionsUrl([40.41, -3.7], [40.42, -3.71], 'car')).toBe(
      'https://www.google.com/maps/dir/?api=1&origin=40.41,-3.7&destination=40.42,-3.71&travelmode=driving',
    )
  })

  it('fetches OSRM legs, formats maneuvers, caches results, and degrades cleanly on HTTP error', async () => {
    let shouldFail = false
    const srv = await startFakeOsrmServer(() => {
      if (shouldFail) {
        return { status: 503, body: { code: 'TooManyRequests' } }
      }
      return {
        status: 200,
        body: {
          routes: [
            {
              legs: [
                {
                  distance: 650,
                  duration: 480,
                  steps: [
                    {
                      name: 'Calle Mayor',
                      distance: 400,
                      duration: 300,
                      maneuver: { type: 'depart' },
                      geometry: {
                        coordinates: [
                          [-3.7038, 40.4168],
                          [-3.706, 40.416],
                        ],
                      },
                    },
                    {
                      name: 'Plaza Mayor',
                      distance: 250,
                      duration: 180,
                      maneuver: { type: 'turn', modifier: 'left' },
                      geometry: {
                        coordinates: [
                          [-3.706, 40.416],
                          [-3.7074, 40.4153],
                        ],
                      },
                    },
                    {
                      name: 'Plaza Mayor',
                      distance: 0,
                      duration: 0,
                      maneuver: { type: 'arrive' },
                      geometry: { coordinates: [[-3.7074, 40.4153]] },
                    },
                  ],
                },
              ],
            },
          ],
        },
      }
    })

    try {
      const endpoints = {
        foot: `${srv.baseUrl}/routed-foot/route/v1/foot`,
        car: `${srv.baseUrl}/routed-car/route/v1/driving`,
      }

      const legs = await fetchStreetRouteLegs(
        [
          [40.4168, -3.7038],
          [40.4153, -3.7074],
        ],
        'foot',
        undefined,
        endpoints,
      )

      expect(legs).not.toBeNull()
      expect(legs).toHaveLength(1)
      expect(legs?.[0].path).toEqual([
        [40.4168, -3.7038],
        [40.416, -3.706],
        [40.4153, -3.7074],
      ])
      expect(legs?.[0].steps.map((s) => s.instruction)).toEqual([
        'Head along Calle Mayor',
        'Turn left onto Plaza Mayor',
        'Arrive near Plaza Mayor',
      ])
      expect(srv.requests[0]).toContain(
        '/routed-foot/route/v1/foot/-3.7038,40.4168;-3.7074,40.4153',
      )

      // Cache hit avoids a second HTTP request
      const cached = await fetchStreetRouteLegs(
        [
          [40.4168, -3.7038],
          [40.4153, -3.7074],
        ],
        'foot',
        undefined,
        endpoints,
      )
      expect(cached).toEqual(legs)
      expect(srv.requests).toHaveLength(1)

      // Error responses return null without throwing
      shouldFail = true
      const failed = await fetchStreetRouteLegs(
        [
          [40.4168, -3.7038],
          [40.42, -3.71],
        ],
        'car',
        undefined,
        endpoints,
      )
      expect(failed).toBeNull()
    } finally {
      await srv.close()
    }
  })
})
