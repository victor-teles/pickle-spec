import { join } from 'node:path'
import type { Browser, Page } from 'playwright'
import { assertPublishable } from './media-images'
import type { MediaProject } from './media-project'
import {
  dismissFirstRunGuide,
  openSpecification,
  scrollToTop,
  setPanel,
  waitForRunToFinish,
} from './studio-actions'

const viewport = { width: 1280, height: 800 }
const fixtureNotice =
  'Demo fixture: a scripted adapter stands in for the browser and the model. Run states, cache, and evidence come from Pickle Spec.'

/**
 * Records Gherkin → run → failure → fix → Replay in Studio. Captions are an
 * overlay added for the recording; they are not part of Studio.
 */
export async function recordWalkthrough(
  browser: Browser,
  project: MediaProject,
  videoDirectory: string,
  path: string,
): Promise<void> {
  const studio = await project.startStudio()
  const context = await browser.newContext({
    viewport,
    locale: 'en-US',
    timezoneId: 'UTC',
    recordVideo: { dir: videoDirectory, size: viewport },
  })
  await context.addInitScript(installCaptionOverlay, fixtureNotice)
  const page = await context.newPage()
  const video = page.video()
  try {
    await page.goto(studio.url)
    await dismissFirstRunGuide(page)
    await openSpecification(page, 'Backpack checkout 3')
    await setPanel(page, 'Bottom panel', false)
    await caption(
      page,
      project,
      '1 / 5 · The Specification is plain Gherkin in Git.',
    )
    await page.waitForTimeout(2_500)
    await page.getByRole('heading', { name: 'Steps', level: 3 }).hover()
    await page.mouse.wheel(0, 420)
    await page.waitForTimeout(3_000)
    await page.mouse.wheel(0, -420)

    await caption(
      page,
      project,
      '2 / 5 · Run it. Studio shows each Scenario live.',
    )
    await page.waitForTimeout(1_200)
    await page.getByRole('button', { name: 'Run Specification' }).click()
    await page.waitForTimeout(1_500)
    await setPanel(page, 'Bottom panel', true)
    await page.getByRole('tab', { name: 'Timeline', exact: true }).click()
    await waitForRunToFinish(page)
    await page.waitForTimeout(1_500)

    await caption(
      page,
      project,
      '3 / 5 · One Scenario failed. Studio shows why, with evidence.',
    )
    await setPanel(page, 'Bottom panel', false)
    await page.getByText('Why it failed', { exact: true }).first().waitFor()
    await page.waitForTimeout(6_000)

    await caption(
      page,
      project,
      '4 / 5 · The application is fixed. Rerun the failed Scenario.',
    )
    await project.setPaymentFixed(true)
    await page.waitForTimeout(1_500)
    await page
      .getByRole('button', { name: 'Rerun failed', exact: true })
      .click()
    await waitForRunToFinish(page)
    await page.waitForTimeout(1_500)
    await openSpecification(page, 'Backpack checkout 3')
    await page.waitForTimeout(2_000)

    await caption(
      page,
      project,
      '5 / 5 · Replay only: cached steps, no model calls.',
    )
    await page.waitForTimeout(1_200)
    await page.getByRole('button', { name: 'More run options' }).click()
    await page.waitForTimeout(800)
    await page.getByRole('menuitem', { name: /Replay only/ }).click()
    await waitForRunToFinish(page)
    await page.waitForTimeout(1_000)
    await page.getByRole('button', { name: 'Runs', exact: true }).click()
    await page.waitForTimeout(1_500)
    await page
      .getByRole('button', { name: /^Open run / })
      .first()
      .click()
    await page.getByText('Test results', { exact: true }).first().waitFor()
    await scrollToTop(page.getByRole('heading', { name: 'Test results' }), 40)
    await page.waitForTimeout(6_000)
  } catch (error) {
    const directory = Bun.env.PICKLE_MEDIA_DEBUG_DIR
    if (directory) {
      await page
        .screenshot({ path: join(directory, 'walkthrough-failure.png') })
        .catch(() => null)
    }
    throw error
  } finally {
    await context.close()
    await studio.stop()
  }
  await video?.saveAs(path)
}

/** Shows the next caption after checking the page is safe to record. */
async function caption(
  page: Page,
  project: MediaProject,
  text: string,
): Promise<void> {
  assertPublishable(
    await page.locator('body').innerText(),
    project.privatePaths,
    `Walkthrough scene "${text}"`,
  )
  await page.evaluate((value) => {
    const element = document.querySelector('[data-media-caption]')
    if (element) element.textContent = value
  }, text)
}

/** Runs in the page: a fixed caption bar that never takes pointer input. */
function installCaptionOverlay(notice: string): void {
  const install = () => {
    const bar = document.createElement('div')
    bar.setAttribute('aria-hidden', 'true')
    bar.style.cssText =
      'position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:2147483647;pointer-events:none;max-width:1040px;padding:12px 18px;border-radius:12px;background:rgba(12,12,13,0.92);border:1px solid rgba(255,255,255,0.14);color:#f5f5f5;font:500 15px/1.45 "Inter Variable",Inter,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,0.4);text-align:center'
    const text = document.createElement('div')
    text.setAttribute('data-media-caption', '')
    const fixture = document.createElement('div')
    fixture.textContent = notice
    fixture.style.cssText = 'margin-top:4px;font-size:12px;color:#b5b5b5'
    bar.append(text, fixture)
    document.body.append(bar)
  }
  if (document.body) install()
  else document.addEventListener('DOMContentLoaded', install)
}
