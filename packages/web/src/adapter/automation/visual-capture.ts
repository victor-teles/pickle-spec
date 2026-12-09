import type { Page } from '@browserbasehq/stagehand'
import { z } from 'zod'
import { cropImage, decodePng, encodePng } from '../../visual/png'
import { withAbort } from './abort'
import type {
  WebVisualCapture,
  WebVisualCaptureRequest,
  WebVisualEnvironment,
} from './web-automation'

const captureAttempts = 5
const captureIntervalMs = 100

const environmentSchema = z.object({
  deviceScaleFactor: z.number().positive(),
  userAgent: z.string(),
  platform: z.string(),
})

const elementRectSchema = z.union([
  z.object({ found: z.literal(false), reason: z.string() }),
  z.object({
    found: z.literal(true),
    x: z.number(),
    y: z.number(),
    width: z.number(),
    height: z.number(),
    scrollX: z.number(),
    scrollY: z.number(),
    viewportWidth: z.number(),
    viewportHeight: z.number(),
  }),
])

type ElementRect = Extract<z.infer<typeof elementRectSchema>, { found: true }>

const environmentScript = `(() => ({
  deviceScaleFactor: window.devicePixelRatio,
  userAgent: navigator.userAgent,
  platform: (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || ''
}))()`

function fontsReadyScript(timeoutMs: number): string {
  return `(async () => {
    if (!document.fonts) return true;
    await Promise.race([
      document.fonts.ready,
      new Promise((resolve) => setTimeout(resolve, ${Math.max(0, Math.floor(timeoutMs))})),
    ]);
    return true;
  })()`
}

function elementRectScript(selector: string): string {
  return `(() => {
    let element;
    try { element = document.querySelector(${JSON.stringify(selector)}); }
    catch (error) { return { found: false, reason: 'is not a valid CSS selector' }; }
    if (!element) return { found: false, reason: 'matches no element' };
    element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const rect = element.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return { found: false, reason: 'matches an element with no visible size' };
    return {
      found: true,
      x: rect.left, y: rect.top, width: rect.width, height: rect.height,
      scrollX: window.scrollX, scrollY: window.scrollY,
      viewportWidth: window.innerWidth, viewportHeight: window.innerHeight,
    };
  })()`
}

function platformName(value: string): string {
  if (/^mac/i.test(value)) return 'macOS'
  if (/^win/i.test(value)) return 'Windows'
  if (/linux|x11|cros/i.test(value)) return 'Linux'
  return value.trim() || 'unknown'
}

function browserName(userAgent: string): string {
  const major = userAgent.match(
    /(?:HeadlessChrome|Chrome|Chromium)\/(\d+)/,
  )?.[1]
  return major ? `Chromium ${major}` : 'unknown'
}

async function readEnvironment(page: Page): Promise<WebVisualEnvironment> {
  const raw = environmentSchema.parse(
    await page.evaluate<z.infer<typeof environmentSchema>>(environmentScript),
  )
  return {
    deviceScaleFactor: raw.deviceScaleFactor,
    browser: browserName(raw.userAgent),
    platform: platformName(raw.platform),
  }
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false
  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index]) return false
  }
  return true
}

type ScreenshotOptions = NonNullable<Parameters<Page['screenshot']>[0]>

/** Repeats the capture until two consecutive screenshots are identical. */
async function stableScreenshot(
  page: Page,
  options: ScreenshotOptions,
  signal?: AbortSignal,
): Promise<{ png: Uint8Array; stable: boolean }> {
  let previous: Uint8Array | undefined
  for (let attempt = 0; attempt < captureAttempts; attempt++) {
    const current = new Uint8Array(
      await withAbort(page.screenshot(options), signal),
    )
    if (previous && sameBytes(previous, current)) {
      return { png: current, stable: true }
    }
    previous = current
    await withAbort(Bun.sleep(captureIntervalMs), signal)
  }
  return { png: previous ?? new Uint8Array(), stable: false }
}

function fitsViewport(rect: ElementRect): boolean {
  return (
    rect.x >= 0 &&
    rect.y >= 0 &&
    rect.x + rect.width <= rect.viewportWidth &&
    rect.y + rect.height <= rect.viewportHeight
  )
}

async function elementScreenshot(
  page: Page,
  rect: ElementRect,
  options: ScreenshotOptions,
  deviceScaleFactor: number,
  signal?: AbortSignal,
): Promise<{ png: Uint8Array; stable: boolean }> {
  if (fitsViewport(rect)) {
    return stableScreenshot(
      page,
      {
        ...options,
        clip: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      },
      signal,
    )
  }
  // An element larger than the viewport: capture the page and crop it.
  const full = await stableScreenshot(
    page,
    { ...options, fullPage: true },
    signal,
  )
  const cropped = cropImage(decodePng(full.png), {
    x: (rect.x + rect.scrollX) * deviceScaleFactor,
    y: (rect.y + rect.scrollY) * deviceScaleFactor,
    width: rect.width * deviceScaleFactor,
    height: rect.height * deviceScaleFactor,
  })
  return { png: encodePng(cropped), stable: full.stable }
}

/**
 * Captures a stable screenshot for visual comparison on a Stagehand page.
 * `extraMask` holds selectors of fields that received a secret value.
 */
export async function captureStagehandVisual(
  page: Page,
  request: WebVisualCaptureRequest,
  extraMask: readonly string[],
  signal?: AbortSignal,
): Promise<WebVisualCapture> {
  await withAbort(page.evaluate(fontsReadyScript(request.timeoutMs)), signal)
  const environment = await readEnvironment(page)
  const mask = [...new Set([...request.mask, ...extraMask])].map((selector) =>
    page.locator(selector),
  )
  const options: ScreenshotOptions = {
    type: 'png',
    animations: 'disabled',
    caret: 'hide',
    mask: mask.length > 0 ? mask : undefined,
  }
  if (request.scope !== 'element' || !request.element) {
    const captured = await stableScreenshot(
      page,
      { ...options, fullPage: request.scope === 'full-page' },
      signal,
    )
    return { kind: 'captured', environment, ...captured }
  }
  const rect = elementRectSchema.parse(
    await page.evaluate(elementRectScript(request.element)),
  )
  if (!rect.found) {
    return {
      kind: 'element-not-found',
      reason: `The CSS selector ${JSON.stringify(request.element)} ${rect.reason}`,
    }
  }
  const captured = await elementScreenshot(
    page,
    rect,
    options,
    environment.deviceScaleFactor,
    signal,
  )
  return { kind: 'captured', environment, ...captured }
}
