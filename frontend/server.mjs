import { statSync } from 'node:fs'
import path from 'node:path'
import serverEntry from './dist/server/server.js'

const clientDir = path.resolve(import.meta.dir, 'dist', 'client')
const port = Number(process.env.PORT ?? 3000)

Bun.serve({
  port,
  hostname: '0.0.0.0',
  async fetch(request) {
    if (request.method === 'GET' || request.method === 'HEAD') {
      const url = new URL(request.url)
      const relPath = decodeURIComponent(url.pathname).replace(/^\/+/, '')
      if (relPath) {
        const candidate = path.resolve(clientDir, relPath)
        if (candidate.startsWith(clientDir + path.sep)) {
          try {
            if (statSync(candidate).isFile()) {
              const headers = relPath.startsWith('assets/')
                ? { 'Cache-Control': 'public, max-age=31536000, immutable' }
                : undefined
              return new Response(Bun.file(candidate), { headers })
            }
          } catch {
            // Fall through to TanStack Start SSR handler
          }
        }
      }
    }

    return serverEntry.fetch(request)
  },
})

console.log(`AI Travel frontend listening on http://0.0.0.0:${port}`)
