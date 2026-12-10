import { join, resolve } from 'node:path'
import type { Browser, Page } from 'playwright'

const studioDirectory = resolve(import.meta.dir, '../../../studio')

export type TerminalTheme = 'dark' | 'light'

type TerminalPalette = {
  canvas: string
  window: string
  border: string
  text: string
  muted: string
  passed: string
  failed: string
}

const terminalPalettes: Record<TerminalTheme, TerminalPalette> = {
  dark: {
    canvas: '#0b0b0c',
    window: '#161617',
    border: 'rgba(255,255,255,0.08)',
    text: '#ededed',
    muted: '#9a9a9a',
    passed: '#4ecb7c',
    failed: '#f2766b',
  },
  light: {
    canvas: '#f4f4f2',
    window: '#ffffff',
    border: 'rgba(0,0,0,0.1)',
    text: '#1b1b1c',
    muted: '#5f5f63',
    passed: '#1d7a3e',
    failed: '#b3261e',
  },
}

/** Fails when text that will be published contains a private path or name. */
export function assertPublishable(
  text: string,
  privateValues: readonly string[],
  label: string,
): void {
  const leaked = privateValues.filter((value) => text.includes(value))
  if (leaked.length > 0) {
    throw new Error(
      `${label} contains ${leaked.length} private path or name value(s); refusing to publish it.`,
    )
  }
}

/** Encodes a PNG as WebP with Chromium's encoder, so no image dependency is needed. */
export async function writeWebp(
  page: Page,
  png: Buffer,
  path: string,
): Promise<void> {
  const dataUrl = await page.evaluate(async (base64) => {
    const image = new Image()
    image.src = `data:image/png;base64,${base64}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    canvas.getContext('2d')?.drawImage(image, 0, 0)
    return canvas.toDataURL('image/webp', 0.9)
  }, png.toString('base64'))
  const prefix = 'data:image/webp;base64,'
  if (!dataUrl.startsWith(prefix)) {
    throw new Error(`Chromium could not encode WebP for ${path}`)
  }
  await Bun.write(path, Buffer.from(dataUrl.slice(prefix.length), 'base64'))
}

/** Renders the fixture application's checkout page used as failure evidence. */
export async function renderEvidenceScreenshot(
  browser: Browser,
  path: string,
): Promise<void> {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
  })
  await page.setContent(`<!doctype html>
<html><head><style>${await fontFaces()}
body { margin: 0; font-family: 'Inter Variable', sans-serif; color: #1f2328; background: #fff; }
header { background: #2f6f4f; color: #fff; padding: 18px 32px; font-weight: 600; font-size: 20px; }
main { padding: 28px 32px; max-width: 980px; }
h1 { font-size: 22px; font-weight: 600; margin: 0 0 20px; }
.alert { border: 1px solid #d1242f; background: #fff1f0; color: #a40e26; border-radius: 6px; padding: 12px 16px; margin-bottom: 24px; }
.row { display: flex; justify-content: space-between; padding: 12px 0; border-bottom: 1px solid #e6e6e6; }
.total { text-align: right; font-weight: 600; margin: 20px 0; }
button { float: right; background: #2f6f4f; color: #fff; border: 0; border-radius: 6px; padding: 12px 28px; font: inherit; }
</style></head><body>
<header>Storefront (fixture)</header>
<main>
<h1>Checkout: Overview</h1>
<div class="alert">Payment could not be processed. Please try again.</div>
<div class="row"><span>1 × Backpack</span><span>$29.99</span></div>
<div class="row"><span>Payment information</span><span>Test card</span></div>
<div class="row"><span>Shipping information</span><span>Standard delivery</span></div>
<p class="total">Total: $32.39</p>
<button type="button">Finish</button>
</main></body></html>`)
  await page.screenshot({ path, type: 'png' })
  await page.close()
}

/** Renders real CLI output in a terminal frame and returns a 2x PNG. */
export async function renderTerminal(
  browser: Browser,
  command: string,
  output: string,
  theme: TerminalTheme,
): Promise<Buffer> {
  const palette = terminalPalettes[theme]
  const page = await browser.newPage({
    viewport: { width: 1280, height: 400 },
    deviceScaleFactor: 2,
    colorScheme: theme,
  })
  await page.setContent(`<!doctype html>
<html><head><style>${await fontFaces()}
body { margin: 0; padding: 48px; background: ${palette.canvas}; width: fit-content; }
.window { background: ${palette.window}; border: 1px solid ${palette.border}; border-radius: 12px; overflow: hidden; }
.bar { display: flex; gap: 8px; padding: 14px 16px; border-bottom: 1px solid ${palette.border}; }
.bar span { width: 12px; height: 12px; border-radius: 50%; background: ${palette.border}; }
pre { margin: 0; padding: 20px 24px 24px; font: 15px/1.6 'JetBrains Mono Variable', monospace; color: ${palette.text}; white-space: pre; }
.prompt { color: ${palette.muted}; }
.passed { color: ${palette.passed}; }
.failed { color: ${palette.failed}; }
</style></head><body><div class="window"><div class="bar"><span></span><span></span><span></span></div>
<pre><span class="prompt">$</span> ${escapeHtml(command)}
${colorize(output)}</pre></div></body></html>`)
  await page.evaluate(() => document.fonts.ready)
  const png = await page.locator('body').screenshot({ type: 'png' })
  await page.close()
  return png
}

function colorize(output: string): string {
  return escapeHtml(output)
    .split('\n')
    .map((line) => {
      if (/^\s*✓/.test(line)) return `<span class="passed">${line}</span>`
      if (/^\s*×/.test(line)) return `<span class="failed">${line}</span>`
      return line
    })
    .join('\n')
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

async function fontFaces(): Promise<string> {
  const faces = [
    {
      family: 'Inter Variable',
      specifier:
        '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2',
    },
    {
      family: 'JetBrains Mono Variable',
      specifier:
        '@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2',
    },
  ]
  const rules = await Promise.all(
    faces.map(async ({ family, specifier }) => {
      const path = Bun.resolveSync(specifier, studioDirectory)
      const base64 = Buffer.from(await Bun.file(path).arrayBuffer()).toString(
        'base64',
      )
      return `@font-face { font-family: '${family}'; font-weight: 100 900; src: url(data:font/woff2;base64,${base64}) format('woff2'); }`
    }),
  )
  return rules.join('\n')
}

export function outputPath(directory: string, name: string): string {
  return join(directory, name)
}
