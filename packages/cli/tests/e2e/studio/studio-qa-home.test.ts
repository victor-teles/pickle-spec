import { AxeBuilder } from '@axe-core/playwright'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { openTestRunStore } from '@pickle-spec/runner'
import type { Browser, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { StudioBrowserFixture } from '../support/studio-browser-fixture'

const wcagTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

async function seriousViolations(page: Page) {
  await page.waitForFunction(() =>
    globalThis.document
      .getAnimations()
      .every((animation) => animation.playState !== 'running'),
  )
  const results = await new AxeBuilder({ page }).withTags(wcagTags).analyze()
  return results.violations
    .filter(
      (violation) =>
        violation.impact === 'serious' || violation.impact === 'critical',
    )
    .map((violation) => violation.id)
}

async function waitForFileText(path: string, expected: string) {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    const file = Bun.file(path)
    if ((await file.exists()) && (await file.text()).includes(expected)) return
    await Bun.sleep(50)
  }
  throw new Error(`Timed out waiting for ${expected} in ${path}`)
}

type MonacoHost = {
  monaco?: {
    editor: { getEditors: () => { setValue: (value: string) => void }[] }
  }
}

async function setEditorSource(page: Page, source: string): Promise<void> {
  await page.evaluate((next) => {
    const host = globalThis as MonacoHost
    host.monaco?.editor.getEditors()[0]?.setValue(next)
  }, source)
}

async function newPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext()
  return context.newPage()
}

async function hasNoPageScroll(page: Page): Promise<boolean> {
  return page.evaluate(
    () =>
      globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
  )
}

describe('Studio as the QA home', () => {
  const fixture = new StudioBrowserFixture()
  let browser: Browser

  beforeAll(async () => {
    await fixture.setup()
    browser = fixture.browser
  }, 120_000)

  afterAll(async () => {
    await fixture.teardown()
  }, 15_000)

  test('creates a Specification from a template in an empty project and runs it', async () => {
    const project = await fixture.createProject('qa-home-empty')
    await rm(join(project, 'features', 'checkout.feature'))
    const { child, url } = await fixture.start(project)
    const page = await newPage(browser)
    try {
      await page.goto(url)
      await page
        .getByRole('region', { name: 'Run your first green Scenario' })
        .getByRole('button', { name: 'New Specification' })
        .click()
      const dialog = page.getByRole('dialog', { name: 'New Specification' })
      await dialog.getByRole('textbox', { name: 'Name' }).fill('Home page')
      expect(
        await dialog.getByRole('textbox', { name: 'Path' }).inputValue(),
      ).toBe('features/home-page.feature')
      expect(await seriousViolations(page)).toEqual([])
      await dialog.getByRole('button', { name: 'Create Specification' }).click()
      await dialog.waitFor({ state: 'hidden' })

      const path = join(project, 'features', 'home-page.feature')
      await waitForFileText(path, 'Feature: Home page')
      expect(await Bun.file(path).text()).toContain('@pickle:state:active')
      await page.getByRole('heading', { name: 'Home page', level: 2 }).waitFor()
      await page.getByText('I am on the home page').waitFor()

      await page
        .getByRole('group', { name: 'Run controls' })
        .getByRole('button', { name: 'Run Specification' })
        .click()
      await page
        .getByRole('button', { name: /Visitor sees the page.*chrome.*passed/ })
        .first()
        .waitFor({ timeout: 20_000 })
    } finally {
      await page.context().close()
      child.kill()
      await child.exited
    }
  }, 90_000)

  test('shows stored results and steps for a Specification without editing', async () => {
    const project = await fixture.createProject('qa-home-results')
    const first = await fixture.start(project)
    const page = await newPage(browser)
    try {
      await page.goto(first.url)
      await page
        .getByRole('group', { name: 'Run controls' })
        .getByRole('button', { name: 'Run Specification' })
        .click()
      await page
        .getByRole('button', { name: 'Back to Specifications' })
        .waitFor({ timeout: 20_000 })
      await page.getByRole('button', { name: 'Back to Specifications' }).click()
      await page.reload()

      await page.getByRole('heading', { name: 'Checkout', level: 2 }).waitFor()
      const attention = page.getByRole('list', { name: 'Needs attention' })
      await attention.getByText('Pay for the order').waitFor()
      await page
        .getByRole('table', { name: 'Scenarios' })
        .getByRole('button', { name: 'Pay for the order chrome failed' })
        .waitFor()
      await page.getByText('payment is captured').waitFor()
      expect(await page.locator('.monaco-editor').count()).toBe(0)
      await page
        .getByRole('img', { name: 'Last result: failed' })
        .first()
        .waitFor()

      await page
        .getByRole('table', { name: 'Scenarios' })
        .getByRole('button', { name: 'Pay for the order chrome failed' })
        .click()
      await page.waitForURL(/\/runs\//)
    } finally {
      await page.context().close()
      first.child.kill()
      await first.child.exited
    }
  }, 90_000)

  test('offers run options from the always-visible Run control', async () => {
    const project = await fixture.createProject('qa-home-run-options')
    const { child, url } = await fixture.start(project)
    const page = await newPage(browser)
    try {
      await page.goto(url)
      const controls = page.getByRole('group', { name: 'Run controls' })
      await controls
        .getByRole('button', { name: 'Run Specification' })
        .waitFor()
      await page.getByRole('combobox', { name: 'Target' }).click()
      await page.getByRole('option', { name: 'chrome' }).click()

      await controls.getByRole('button', { name: 'More run options' }).click()
      const failedOnly = page.getByRole('menuitem', { name: /Run failed only/ })
      expect(await failedOnly.getAttribute('aria-disabled')).toBe('true')
      await page.getByRole('menuitem', { name: /Replay only/ }).click()

      await page
        .getByRole('button', { name: 'Back to Specifications' })
        .waitFor({ timeout: 20_000 })
      const store = openTestRunStore({ root: project })
      const [summary] = await store.list()
      expect(summary?.executionTargetProfileIds).toEqual(['chrome'])
      const manifest = await (
        await store.open(summary?.id ?? '')
      ).materialize({ finished: false })
      const attempts = manifest.results.flatMap((result) => result.attempts)
      expect(attempts.length).toBeGreaterThan(0)
      for (const attempt of attempts) {
        expect(attempt.inferenceCount ?? 0).toBe(0)
        expect(attempt.executionMode).not.toBe('adaptive')
      }
      expect(manifest.results.map((result) => result.state)).not.toContain(
        'passed',
      )
    } finally {
      await page.context().close()
      child.kill()
      await child.exited
    }
  }, 90_000)

  test('saves with the keyboard, marks Gherkin errors, and guards unsaved edits', async () => {
    const project = await fixture.createProject('qa-home-editor')
    const { child, url } = await fixture.start(project)
    const page = await newPage(browser)
    const path = join(project, 'features', 'checkout.feature')
    try {
      await page.goto(url)
      await page
        .getByRole('button', { name: 'Edit Specification' })
        .first()
        .click()
      await page.waitForURL(/\/edit$/)
      await page.reload()
      const editor = page.locator('.monaco-editor')
      await editor.waitFor()
      await page.getByRole('navigation', { name: 'Studio' }).waitFor()

      const original = await Bun.file(path).text()
      await setEditorSource(page, `${original}  this line is not Gherkin\n`)
      await page.locator('.squiggly-error').first().waitFor({ timeout: 5_000 })

      await setEditorSource(page, `${original}    # saved from the keyboard\n`)
      await editor.click()
      await page
        .locator('.squiggly-error')
        .first()
        .waitFor({ state: 'detached', timeout: 5_000 })
      await page.keyboard.press('ControlOrMeta+s')
      await waitForFileText(path, '# saved from the keyboard')

      await setEditorSource(
        page,
        `${original}    # saved from the keyboard\n    # not saved yet\n`,
      )
      await page.getByRole('button', { name: 'Runs', exact: true }).click()
      const guard = page.getByRole('dialog', {
        name: 'Discard unsaved Gherkin?',
      })
      await guard.waitFor()
      await guard.getByRole('button', { name: 'Keep editing' }).click()
      expect(new URL(page.url()).pathname).toMatch(/\/edit$/)
      await page.getByRole('button', { name: 'Runs', exact: true }).click()
      await guard.getByRole('button', { name: 'Discard edits' }).click()
      await page.waitForURL(/\/runs$/)
      expect(await Bun.file(path).text()).not.toContain('# not saved yet')
    } finally {
      await page.context().close()
      child.kill()
      await child.exited
    }
  }, 90_000)

  test('routes Settings and unknown pages, and reaches areas from the palette', async () => {
    const project = await fixture.createProject('qa-home-routes')
    const { child, url } = await fixture.start(project)
    const page = await newPage(browser)
    try {
      const origin = new URL(url).origin
      await page.goto(url)
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      await page.waitForURL(/\/settings$/)
      await page.reload()
      await page.getByRole('heading', { name: 'Project settings' }).waitFor()
      expect(await seriousViolations(page)).toEqual([])

      await page.goto(`${origin}/settings#credentials`)
      await page.getByRole('heading', { name: 'Credentials' }).waitFor()

      await page.goto(`${origin}/does-not-exist`)
      await page
        .getByRole('heading', { name: "This page doesn't exist in Studio" })
        .waitFor()
      await page.getByRole('button', { name: 'Go to Specifications' }).click()
      expect(new URL(page.url()).pathname).toBe('/')

      await page.getByRole('heading', { name: 'Checkout', level: 2 }).waitFor()
      await page.keyboard.press('ControlOrMeta+k')
      await page
        .getByRole('dialog', { name: 'Studio commands' })
        .getByRole('option', { name: 'Go to Settings' })
        .click()
      await page.waitForURL(/\/settings$/)
      await page
        .getByRole('dialog', { name: 'Studio commands' })
        .waitFor({ state: 'hidden' })

      await page.keyboard.press('?')
      const shortcuts = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
      await shortcuts.waitFor()
      await shortcuts.getByText('Show keyboard shortcuts').waitFor()
      expect(await seriousViolations(page)).toEqual([])
    } finally {
      await page.context().close()
      child.kill()
      await child.exited
    }
  }, 90_000)

  test('keeps the rail and overview usable on narrow screens', async () => {
    const project = await fixture.createProject('qa-home-narrow')
    const { child, url } = await fixture.start(project)
    const page = await newPage(browser)
    try {
      for (const viewport of [
        { width: 320, height: 640 },
        { width: 390, height: 844 },
      ]) {
        await page.setViewportSize(viewport)
        await page.goto(url)
        await page
          .getByRole('tablist', { name: 'Specifications workbench rail' })
          .waitFor()
        await page
          .getByRole('heading', { name: 'Checkout', level: 2 })
          .waitFor()
        const run = page
          .getByRole('group', { name: 'Run controls' })
          .getByRole('button', { name: 'Run Specification' })
        await run.focus()
        expect(
          await run.evaluate((node) => node === document.activeElement),
        ).toBe(true)
        expect(await hasNoPageScroll(page)).toBe(true)
        expect(await seriousViolations(page)).toEqual([])
      }
    } finally {
      await page.context().close()
      child.kill()
      await child.exited
    }
  }, 90_000)
})
