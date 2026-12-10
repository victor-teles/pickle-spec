import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { localBrowser, Stagehand } from '@browserbasehq/stagehand'
import {
  finalScenarioAttempt,
  runScenario,
  type TestStepResult,
} from '@pickle-spec/runner'
import { parseSpecification } from '@pickle-spec/spec'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createStagehandAutomation } from '../../../src/adapter/automation/stagehand-automation'
import type {
  WebAutomation,
  WebAutomationFactory,
} from '../../../src/adapter/automation/web-automation'
import { createWebAdapter } from '../../../src/adapter/web-adapter'
import { createWebEvidenceCollector } from '../../../src/evidence/web-evidence'
import { requiredValue } from '../../../src/required-value'
import {
  decodePng,
  encodePng,
  pngSize,
  withPngText,
} from '../../../src/visual/png'
import {
  readVisualMetadata,
  visualMetadataText,
} from '../../../src/visual/visual-baseline'
import type { VisualSnapshotMode } from '../../../src/visual/visual-comparison'
import { bundledChromium } from '../support/bundled-chromium'

type LaunchedBrowser = Awaited<ReturnType<typeof localBrowser.launch>>

const chromium = bundledChromium()

/** Mutable page content served by a local static server. */
const page = {
  clock: '10:00:00',
  buttonColor: '#1f6feb',
}

function checkoutHtml(): string {
  return `<!doctype html>
<html><head><style>
  body { margin: 0; font: 16px/1.4 sans-serif; background: #fff; }
  header { height: 60px; background: #222; color: #fff; padding: 12px; box-sizing: border-box; }
  #clock { position: absolute; top: 80px; right: 24px; width: 120px; height: 24px; }
  #cart { margin: 120px 24px 0; width: 320px; padding: 16px; border: 1px solid #ccc; }
  button { background: ${page.buttonColor}; color: #fff; border: 0; padding: 8px 16px; }
  .spinner { width: 24px; height: 24px; border: 4px solid #ccc; border-top-color: #333;
    border-radius: 50%; animation: spin 0.4s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
</style></head>
<body>
  <header>Checkout</header>
  <div id="clock">${page.clock}</div>
  <section id="cart">
    <p>2 items · Total $42.00</p>
    <div class="spinner"></div>
    <input id="coupon" autofocus value="SAVE10" />
    <button>Pay now</button>
  </section>
</body></html>`
}

const specification = parseSpecification({
  uri: 'features/checkout.feature',
  source: `
Feature: Checkout
  Scenario: Checkout looks right
    Given I am on "/checkout"
    Then the page matches the "checkout" screenshot
      | mask | #clock |
    And the "#cart" element matches the "cart" screenshot
`,
})

function visualOf(step: TestStepResult | undefined) {
  return step?.visual
}

describe.skipIf(chromium === undefined)(
  'visual comparison in bundled Chromium',
  () => {
    let browser: LaunchedBrowser
    let stagehand: Stagehand
    let automation: WebAutomation
    let server: ReturnType<typeof Bun.serve>
    let workspace: string

    beforeAll(async () => {
      workspace = await mkdtemp(join(tmpdir(), 'pickle-visual-browser-'))
      await mkdir(join(workspace, 'project'))
      server = Bun.serve({
        port: 0,
        fetch: () =>
          new Response(checkoutHtml(), {
            headers: { 'content-type': 'text/html; charset=utf-8' },
          }),
      })
      browser = await localBrowser.launch({
        executablePath: chromium,
        headless: true,
      })
      stagehand = await Stagehand.create({
        browser,
        logging: { level: 'off', format: 'json' },
        selfHeal: false,
        model: {
          async generate() {
            throw new Error('A visual comparison must never call the model')
          },
        },
      })
      automation = await createStagehandAutomation(
        browser,
        stagehand,
        {
          navigationTimeoutMs: 15_000,
          observeTimeoutMs: 15_000,
          actTimeoutMs: 15_000,
        },
        createWebEvidenceCollector(),
      )
    }, 120_000)

    afterAll(async () => {
      await stagehand?.close().catch(() => {})
      await browser?.close().catch(() => {})
      await server?.stop(true)
      await rm(workspace, { recursive: true, force: true })
    })

    const factory: WebAutomationFactory = {
      async launch() {
        return {
          async openContext() {
            // One real browser serves every Scenario; close() only stops recording.
            return automation
          },
          async close() {},
        }
      },
    }

    async function run(snapshots: VisualSnapshotMode) {
      const adapter = createWebAdapter(
        {
          baseUrl: server.url.toString(),
          screenshots: {
            outputDir: join(workspace, 'evidence', crypto.randomUUID()),
          },
        },
        factory,
        { visual: { snapshots, projectRoot: join(workspace, 'project') } },
      )
      try {
        const result = await runScenario({
          specification,
          scenario: requiredValue(specification.scenarios[0]),
          executionTargetProfile: { id: 'desktop' },
          adapter,
        })
        return finalScenarioAttempt(result.result)
      } finally {
        await adapter.dispose?.()
      }
    }

    const pageBaseline = () =>
      join(
        workspace,
        'project/features/checkout.feature-snapshots/checkout-desktop.png',
      )

    test('records baselines, matches identical pages, and ignores masked regions', async () => {
      const recorded = await run('update')
      expect(recorded.state).toBe('passed')
      expect(visualOf(recorded.steps[1])?.outcome).toBe('created')
      expect(visualOf(recorded.steps[2])?.outcome).toBe('created')
      const baselineDirectory = join(
        workspace,
        'project/features/checkout.feature-snapshots',
      )
      expect(
        (await readdir(baselineDirectory)).toSorted((left, right) =>
          left.localeCompare(right),
        ),
      ).toEqual(['cart-desktop.png', 'checkout-desktop.png'])
      const baseline = new Uint8Array(
        await Bun.file(
          join(baselineDirectory, 'checkout-desktop.png'),
        ).arrayBuffer(),
      )
      expect(readVisualMetadata(baseline)).toMatchObject({
        version: 1,
        profile: 'desktop',
        browser: expect.stringMatching(/^Chromium \d+$/),
      })

      // Same page, animation running, caret in a focused input: still identical.
      const identical = await run('compare')
      expect(identical.state).toBe('passed')
      expect(visualOf(identical.steps[1])).toMatchObject({
        outcome: 'matched',
        differentPixels: 0,
      })
      expect(visualOf(identical.steps[2])?.outcome).toBe('matched')

      page.clock = '23:59:59'
      const masked = await run('compare')
      expect(masked.state).toBe('passed')
      expect(visualOf(masked.steps[1])).toMatchObject({
        outcome: 'matched',
        differentPixels: 0,
      })
    }, 120_000)

    test('a changed region fails with expected, actual, and diff artifacts', async () => {
      page.buttonColor = '#d1242f'
      const changed = await run('compare')
      page.buttonColor = '#1f6feb'
      expect(changed.state).toBe('failed')
      const step = changed.steps[1]
      expect(step?.state).toBe('failed')
      expect(step?.message).toMatch(
        /^The "checkout" screenshot differs from its baseline: [\d,]+ of [\d,]+ pixels \(\d+\.\d\d%\) differ; 0 allowed\./,
      )
      expect(visualOf(step)).toMatchObject({
        outcome: 'different',
        artifacts: {
          expected: 'step-02-visual-expected.png',
          actual: 'step-02-visual-actual.png',
          diff: 'step-02-visual-diff.png',
        },
      })
      expect(visualOf(step)?.differentPixels).toBeGreaterThan(100)
      const diff = step?.artifacts?.find(
        (artifact) => artifact.name === 'step-02-visual-diff.png',
      )
      const diffImage = decodePng(
        new Uint8Array(await Bun.file(requiredValue(diff).path).arrayBuffer()),
      )
      let red = 0
      for (let pixel = 0; pixel < diffImage.width * diffImage.height; pixel++) {
        const offset = pixel * 4
        if (diffImage.data[offset] === 255 && diffImage.data[offset + 1] === 0)
          red++
      }
      expect(red).toBe(visualOf(step)?.differentPixels)
    }, 120_000)

    test('--ignore-snapshots skips the comparison', async () => {
      page.buttonColor = '#d1242f'
      const ignored = await run('ignore')
      page.buttonColor = '#1f6feb'
      expect(ignored.state).toBe('passed')
      expect(visualOf(ignored.steps[1])?.outcome).toBe('ignored')
      expect(ignored.steps[1]?.artifacts).toBeUndefined()
    }, 120_000)

    test('an incompatible baseline gives a clear message', async () => {
      const recorded = new Uint8Array(
        await Bun.file(pageBaseline()).arrayBuffer(),
      )
      const metadata = requiredValue(readVisualMetadata(recorded))
      const size = pngSize(recorded)
      const smaller = encodePng({
        width: size.width,
        height: size.height - 10,
        data: new Uint8Array(size.width * (size.height - 10) * 4).fill(255),
      })
      await Bun.write(
        pageBaseline(),
        withPngText(
          smaller,
          visualMetadataText(
            {
              deviceScaleFactor: metadata.deviceScaleFactor,
              browser: metadata.browser,
              platform: metadata.platform,
            },
            'desktop',
          ),
        ),
      )
      const sized = await run('compare')
      expect(sized.steps[1]?.message).toBe(
        `The "checkout" screenshot cannot be compared with its baseline: the baseline is ${size.width}×${size.height - 10} px ` +
          `and this screenshot is ${size.width}×${size.height} px. Record the baseline where this profile runs ` +
          '(pickle run --update-snapshots) or accept the actual screenshot in Studio. ' +
          'Baseline: features/checkout.feature-snapshots/checkout-desktop.png',
      )

      await Bun.write(
        pageBaseline(),
        withPngText(
          recorded,
          visualMetadataText(
            { ...metadata, deviceScaleFactor: metadata.deviceScaleFactor * 2 },
            'desktop',
          ),
        ),
      )
      const scaled = await run('compare')
      expect(visualOf(scaled.steps[1])).toMatchObject({
        outcome: 'incompatible',
        reason: `the baseline was recorded at device scale factor ${metadata.deviceScaleFactor * 2} and this screenshot is at ${metadata.deviceScaleFactor}`,
      })
      await Bun.write(pageBaseline(), recorded)
      expect((await run('compare')).state).toBe('passed')
    }, 120_000)
  },
)

test.runIf(chromium === undefined)(
  'Visual comparison browser evidence is skipped: Chromium not found',
  () => {
    // An environmental skip is not a pass; re-run with PICKLE_TEST_CHROMIUM
    // or a Playwright Chromium install.
    expect(chromium).toBeUndefined()
  },
)
