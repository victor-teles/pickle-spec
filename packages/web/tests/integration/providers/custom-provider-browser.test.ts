import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { createStagehandFactory } from '../../../src/adapter/automation/stagehand-factory'
import { defineBrowserProvider } from '../../../src/adapter/providers/browser-provider'
import { bundledChromium } from '../support/bundled-chromium'
import { type CdpChromium, startCdpChromium } from '../support/cdp-chromium'

const chromium = bundledChromium()

describe.skipIf(chromium === undefined)(
  'a custom browser provider in bundled Chromium',
  () => {
    let server: ReturnType<typeof Bun.serve>

    beforeAll(() => {
      server = Bun.serve({
        port: 0,
        fetch: () =>
          new Response(
            '<!doctype html><title>Provider home</title><h1>Hello from the provider</h1>',
            { headers: { 'content-type': 'text/html; charset=utf-8' } },
          ),
      })
    })

    afterAll(async () => {
      await server?.stop(true)
    })

    test('attaches over CDP, drives the page, and releases the session', async () => {
      let started: CdpChromium | undefined
      const release = vi.fn(async () => started?.close())
      const factory = createStagehandFactory({
        providers: {
          'local-grid': defineBrowserProvider({
            credentials: ['LOCAL_GRID_TOKEN'],
            async connect({ credentials }) {
              started = await startCdpChromium(chromium ?? '')
              return {
                // Vendors put a session token in the URL; Chromium ignores it.
                cdpUrl: `${started.webSocketUrl}?token=${credentials.LOCAL_GRID_TOKEN}`,
                close: release,
              }
            },
          }),
        },
        credential: async () => 'grid-token-canary',
      })
      const browser = { provider: 'local-grid' }

      const process = await factory.launch({ browser })
      try {
        const automation = await process.openContext({
          browser,
          mode: 'replay',
        })
        await automation.navigate(server.url.toString())
        const snapshot = await automation.accessibilitySnapshot?.()
        expect(snapshot?.title).toBe('Provider home')
        expect(snapshot?.tree).toContain('Hello from the provider')
        await automation.close()
      } finally {
        await process.close()
      }

      expect(release).toHaveBeenCalledTimes(1)
    }, 60_000)
  },
)
