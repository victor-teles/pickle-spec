import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export interface CdpChromium {
  /** The browser's DevTools WebSocket URL. */
  webSocketUrl: string
  close(): Promise<void>
}

/**
 * Starts Chromium with remote debugging, like a cloud browser vendor does,
 * with the flags Stagehand needs to load its extension over CDP.
 */
export async function startCdpChromium(
  executable: string,
): Promise<CdpChromium> {
  const profile = await mkdtemp(join(tmpdir(), 'pickle-cdp-chromium-'))
  const browser = Bun.spawn(
    [
      executable,
      '--headless',
      '--enable-features=WebMCPTesting,DevToolsWebMCPSupport',
      '--window-size=1280,800',
      '--no-default-browser-check',
      '--use-mock-keychain',
      '--password-store=basic',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-sync',
      '--remote-debugging-port=0',
      '--enable-unsafe-extension-debugging',
      '--remote-allow-origins=*',
      '--no-first-run',
      `--user-data-dir=${profile}`,
      'about:blank',
    ],
    { stdout: 'ignore', stderr: 'pipe' },
  )
  const close = async () => {
    browser.kill()
    await browser.exited
    await rm(profile, { recursive: true, force: true })
  }
  const reader = browser.stderr.getReader()
  const decoder = new TextDecoder()
  let output = ''
  try {
    for (;;) {
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(output)
      if (match?.[1]) {
        // Keep draining stderr so Chromium never blocks on a full pipe.
        void (async () => {
          while (!(await reader.read()).done) {}
        })().catch(() => {})
        return { webSocketUrl: match[1], close }
      }
      const { value, done } = await reader.read()
      if (done) throw new Error(`Chromium exited before listening: ${output}`)
      output += decoder.decode(value)
    }
  } catch (error) {
    await close()
    throw error
  }
}
