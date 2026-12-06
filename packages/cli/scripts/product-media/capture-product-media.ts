/**
 * Captures Studio screenshots, CLI frames, and a walkthrough recording for the
 * product site from a reproducible fixture. See `assets/product/README.md`.
 *
 *   bun run --cwd packages/cli capture:product [--skip-video | --video-only]
 */
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { type Browser, chromium, type Page } from 'playwright'
import {
  assertPublishable,
  renderEvidenceScreenshot,
  renderTerminal,
  type TerminalTheme,
  writeWebp,
} from './media-images'
import {
  createMediaProject,
  type MediaProject,
  publishableOutput,
} from './media-project'
import { planScenario, seedWebPlan } from './plan-fixture'
import {
  dismissFirstRunGuide,
  openSpecification,
  resizeBottomPanel,
  scrollToTop,
  setPanel,
  waitForRunToFinish,
} from './studio-actions'
import { recordWalkthrough } from './walkthrough'

const outputDirectory = resolve(import.meta.dir, '../../../../assets/product')
const terminalThemes: readonly TerminalTheme[] = ['dark', 'light']
const checkoutFeature = 'features/checkout.feature'
const checkoutSpecification = 'Backpack checkout 3'

/** Every file this script owns in `assets/product`. */
export const productMediaFiles = [
  'studio-specification.webp',
  'studio-live-run.webp',
  'studio-failure.webp',
  'studio-plan.webp',
  'cli-run-failure-dark.webp',
  'cli-run-failure-light.webp',
  'cli-replay-dark.webp',
  'cli-replay-light.webp',
  'demo-walkthrough.webm',
] as const

type ProductMediaFile = (typeof productMediaFiles)[number]

async function main(): Promise<void> {
  const skipVideo = process.argv.includes('--skip-video')
  const videoOnly = process.argv.includes('--video-only')
  const workspace = await realpath(
    await mkdtemp(join(tmpdir(), 'pickle-product-media-')),
  )
  let browser: Browser | undefined
  try {
    await mkdir(outputDirectory, { recursive: true })
    browser = await chromium.launch({
      channel: Bun.env.PICKLE_MEDIA_BROWSER_CHANNEL,
      headless: true,
    })
    if (!videoOnly) await captureStills(browser, join(workspace, 'stills'))
    if (!skipVideo) {
      const project = await createMediaProject(
        join(workspace, 'walkthrough'),
        220,
      )
      await renderEvidenceScreenshot(browser, project.evidencePath)
      await recordWalkthrough(
        browser,
        project,
        join(workspace, 'video'),
        output('demo-walkthrough.webm'),
      )
    }
  } finally {
    await browser?.close()
    await rm(workspace, { recursive: true, force: true })
  }
  const written = productMediaFiles.filter((file) =>
    file.endsWith('.webm') ? !skipVideo : !videoOnly,
  )
  console.log(`Wrote ${written.length} files to assets/product:`)
  for (const file of written) console.log(`  ${file}`)
}

async function captureStills(
  browser: Browser,
  workspace: string,
): Promise<void> {
  const project = await createMediaProject(workspace, 150)
  await renderEvidenceScreenshot(browser, project.evidencePath)
  await expectCli(project, ['run'], 1)
  await captureCli(
    browser,
    project,
    ['run', checkoutFeature],
    1,
    'cli-run-failure',
  )

  const studio = await project.startStudio()
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    reducedMotion: 'reduce',
    locale: 'en-US',
    timezoneId: 'UTC',
  })
  try {
    await page.goto(studio.url)
    await dismissFirstRunGuide(page)
    await openSpecification(page, checkoutSpecification)
    await setPanel(page, 'Bottom panel', false)
    await captureStudio(page, project, 'studio-specification.webp')

    await page
      .getByRole('list', { name: 'Needs attention' })
      .getByRole('button')
      .first()
      .click()
    await page.getByText('Why it failed', { exact: true }).first().waitFor()
    await scrollToTop(page.getByRole('heading', { name: 'Test results' }), 40)
    await captureStudio(page, project, 'studio-failure.webp')

    await openSpecification(page, checkoutSpecification)
    await setPanel(page, 'Bottom panel', false)
    await project.hold()
    await page.getByRole('button', { name: 'Run Specification' }).click()
    await project.waitUntilHeld(30_000)
    await setPanel(page, 'Bottom panel', true)
    await page.getByRole('tab', { name: 'Timeline', exact: true }).click()
    await resizeBottomPanel(page, 300)
    await page.waitForTimeout(800)
    await captureStudio(page, project, 'studio-live-run.webp')
    await project.release()
    await waitForRunToFinish(page)
  } catch (error) {
    await saveDebugScreenshot(page)
    throw error
  } finally {
    await page.close()
    await studio.stop()
  }

  await project.setPaymentFixed(true)
  await expectCli(project, ['run', checkoutFeature], 0)
  await captureCli(
    browser,
    project,
    ['run', checkoutFeature, '--cache-only'],
    0,
    'cli-replay',
  )
  await capturePlan(browser, join(workspace, 'plan'))
}

async function capturePlan(browser: Browser, workspace: string): Promise<void> {
  const project = await createMediaProject(workspace, 0)
  await seedWebPlan(project)
  const studio = await project.startStudio()
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    reducedMotion: 'reduce',
    locale: 'en-US',
    timezoneId: 'UTC',
  })
  try {
    await page.goto(studio.url)
    await dismissFirstRunGuide(page)
    await openSpecification(page, checkoutSpecification)
    await page.getByRole('button', { name: planScenario, exact: true }).click()
    await setPanel(page, 'Bottom panel', true)
    await page.getByRole('tab', { name: 'Plan', exact: true }).click()
    await page
      .getByText(/9 steps/)
      .first()
      .waitFor()
    await page.getByRole('button', { name: 'Expand', exact: true }).click()
    await page.waitForTimeout(500)
    await captureStudio(page, project, 'studio-plan.webp')
  } catch (error) {
    await saveDebugScreenshot(page)
    throw error
  } finally {
    await page.close()
    await studio.stop()
  }
}

async function captureStudio(
  page: Page,
  project: MediaProject,
  file: ProductMediaFile,
): Promise<void> {
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(300)
  assertPublishable(
    await page.locator('body').innerText(),
    project.privatePaths,
    file,
  )
  await writeWebp(page, await page.screenshot({ type: 'png' }), output(file))
}

async function captureCli(
  browser: Browser,
  project: MediaProject,
  args: string[],
  expectedExitCode: number,
  name: 'cli-run-failure' | 'cli-replay',
): Promise<void> {
  const result = await expectCli(project, args, expectedExitCode)
  const text = publishableOutput(result.output.trimEnd(), project)
  assertPublishable(text, project.privatePaths, name)
  const encoder = await browser.newPage()
  try {
    for (const theme of terminalThemes) {
      const png = await renderTerminal(
        browser,
        `pickle ${args.join(' ')}`,
        text,
        theme,
      )
      await writeWebp(encoder, png, output(`${name}-${theme}.webp`))
    }
  } finally {
    await encoder.close()
  }
}

async function expectCli(
  project: MediaProject,
  args: string[],
  expectedExitCode: number,
) {
  const result = await project.pickle(args)
  if (result.exitCode !== expectedExitCode) {
    throw new Error(
      `pickle ${args.join(' ')} exited ${result.exitCode}, expected ${expectedExitCode}.\n${publishableOutput(result.output, project)}`,
    )
  }
  return result
}

/** Set PICKLE_MEDIA_DEBUG_DIR to keep a screenshot of a failed capture. */
async function saveDebugScreenshot(page: Page): Promise<void> {
  const directory = Bun.env.PICKLE_MEDIA_DEBUG_DIR
  if (!directory) return
  await page
    .screenshot({ path: join(directory, 'capture-failure.png') })
    .catch(() => null)
}

function output(file: ProductMediaFile): string {
  return join(outputDirectory, file)
}

if (import.meta.main) {
  await main()
}
