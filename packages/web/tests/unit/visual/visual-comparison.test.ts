import { mkdir, mkdtemp, readdir, rm, stat, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import type { WebVisualEnvironment } from '../../../src/adapter/automation/web-automation'
import type { WebVisualInstruction } from '../../../src/execution-cache/web-cache-schema'
import {
  encodePng,
  pngTextEntries,
  type RgbaImage,
  withPngText,
} from '../../../src/visual/png'
import {
  readVisualMetadata,
  visualMetadataText,
} from '../../../src/visual/visual-baseline'
import {
  runVisualComparison,
  type VisualComparisonInput,
  type VisualSnapshotMode,
} from '../../../src/visual/visual-comparison'
import { writeProjectFile } from '../../../src/visual/visual-files'

const environment: WebVisualEnvironment = {
  deviceScaleFactor: 1,
  browser: 'Chromium 151',
  platform: 'macOS',
}
const baselinePath = 'features/checkout.feature-snapshots/checkout-web.png'

function image(width: number, height: number, rgba: number[]): RgbaImage {
  const data = new Uint8Array(width * height * 4)
  for (let pixel = 0; pixel < width * height; pixel++) data.set(rgba, pixel * 4)
  return { width, height, data }
}

function png(source: RgbaImage): Uint8Array {
  return encodePng(source)
}

function changed(source: RgbaImage, pixels: number): RgbaImage {
  const copy = structuredClone(source)
  for (let pixel = 0; pixel < pixels; pixel++)
    copy.data.set([0, 0, 0, 255], pixel * 4)
  return copy
}

const white = image(10, 10, [255, 255, 255, 255])

function instruction(
  overrides: Partial<WebVisualInstruction> = {},
): WebVisualInstruction {
  return {
    kind: 'match-screenshot',
    name: 'checkout',
    scope: 'viewport',
    mask: [],
    threshold: 0.2,
    maxDiffPixels: 0,
    ...overrides,
  }
}

let root: string
let captures: number

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pickle-visual-'))
  await mkdir(join(root, 'project'))
  captures = 0
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function input(
  actual: Uint8Array,
  mode: VisualSnapshotMode = 'compare',
  overrides: Partial<VisualComparisonInput> = {},
): VisualComparisonInput {
  return {
    instruction: instruction(),
    stepNumber: 3,
    specificationUri: 'features/checkout.feature',
    profileId: 'web',
    mode,
    projectRoot: join(root, 'project'),
    evidenceDirectory: join(root, 'evidence'),
    timeoutMs: 1_000,
    async capture() {
      captures++
      return { kind: 'captured', png: actual, environment, stable: true }
    },
    ...overrides,
  }
}

async function writeBaseline(
  bytes: Uint8Array,
  baselineEnvironment: WebVisualEnvironment | undefined = environment,
) {
  await writeProjectFile(
    join(root, 'project'),
    baselinePath,
    baselineEnvironment
      ? withPngText(bytes, visualMetadataText(baselineEnvironment, 'web'))
      : bytes,
  )
}

async function evidenceFiles(): Promise<string[]> {
  return (await readdir(join(root, 'evidence')).catch(() => [])).toSorted(
    (left, right) => left.localeCompare(right),
  )
}

describe('runVisualComparison', () => {
  test('a pixel-identical screenshot passes without artifacts', async () => {
    await writeBaseline(png(white))
    const result = await runVisualComparison(input(png(white)))
    expect(result).toMatchObject({
      state: 'passed',
      visual: {
        name: 'checkout',
        baseline: baselinePath,
        outcome: 'matched',
        differentPixels: 0,
        totalPixels: 100,
      },
    })
    expect(result.artifacts).toBeUndefined()
    expect(result.replayDiverged).toBeUndefined()
    expect(await evidenceFiles()).toEqual([])
  })

  test('a changed region fails with expected, actual, and diff artifacts', async () => {
    await writeBaseline(png(white))
    const result = await runVisualComparison(input(png(changed(white, 4))))
    expect(result.state).toBe('failed')
    expect(result.replayDiverged).toBeUndefined()
    expect(result.message).toBe(
      'The "checkout" screenshot differs from its baseline: 4 of 100 pixels (4.00%) differ; 0 allowed. ' +
        `Baseline: ${baselinePath}.`,
    )
    expect(result.visual).toMatchObject({
      outcome: 'different',
      differentPixels: 4,
      artifacts: {
        expected: 'step-03-visual-expected.png',
        actual: 'step-03-visual-actual.png',
        diff: 'step-03-visual-diff.png',
      },
    })
    expect(result.artifacts?.map((artifact) => artifact.kind)).toEqual([
      'screenshot',
      'screenshot',
      'screenshot',
    ])
    expect(await evidenceFiles()).toEqual([
      'step-03-visual-actual.png',
      'step-03-visual-diff.png',
      'step-03-visual-expected.png',
    ])
    const actual = new Uint8Array(
      await Bun.file(
        join(root, 'evidence', 'step-03-visual-actual.png'),
      ).arrayBuffer(),
    )
    expect(readVisualMetadata(actual)).toEqual({
      version: 1,
      ...environment,
      profile: 'web',
    })
  })

  test('max diff pixels and threshold tolerate small differences', async () => {
    await writeBaseline(png(white))
    const tolerated = await runVisualComparison(
      input(png(changed(white, 4)), 'compare', {
        instruction: instruction({ maxDiffPixels: 4 }),
      }),
    )
    expect(tolerated).toMatchObject({
      state: 'passed',
      visual: { outcome: 'matched', differentPixels: 4 },
    })
    const nearWhite = image(10, 10, [250, 250, 250, 255])
    const threshold = await runVisualComparison(
      input(png(nearWhite), 'compare', {
        instruction: instruction({ threshold: 0.1 }),
      }),
    )
    expect(threshold.state).toBe('passed')
  })

  test('a missing baseline fails, keeps the actual screenshot, and writes nothing', async () => {
    const result = await runVisualComparison(input(png(white)))
    expect(result).toMatchObject({
      state: 'failed',
      visual: {
        outcome: 'missing-baseline',
        artifacts: { actual: 'step-03-visual-actual.png' },
      },
    })
    expect(result.message).toContain('pickle run --update-snapshots')
    expect(await Bun.file(join(root, 'project', baselinePath)).exists()).toBe(
      false,
    )
  })

  test.each([
    [
      'size',
      png(image(10, 12, [255, 255, 255, 255])),
      environment,
      'the baseline is 10×12 px and this screenshot is 10×10 px',
    ],
    [
      'device scale factor',
      png(white),
      { ...environment, deviceScaleFactor: 2 },
      'the baseline was recorded at device scale factor 2 and this screenshot is at 1',
    ],
    [
      'platform',
      png(white),
      { ...environment, platform: 'Linux' },
      'the baseline was recorded on Linux and this screenshot on macOS',
    ],
  ])(
    'an incompatible %s is explained, not compared',
    async (_label, bytes, recorded, reason) => {
      await writeBaseline(bytes, recorded)
      const result = await runVisualComparison(input(png(white)))
      expect(result.state).toBe('failed')
      expect(result.visual?.outcome).toBe('incompatible')
      expect(result.visual?.reason).toContain(reason)
      expect(result.message).toContain('cannot be compared with its baseline')
      expect(result.message).toContain('pickle run --update-snapshots')
      expect(result.visual?.artifacts).toEqual({
        expected: 'step-03-visual-expected.png',
        actual: 'step-03-visual-actual.png',
      })
    },
  )

  test('an unreadable baseline is incompatible with its reason', async () => {
    await writeProjectFile(
      join(root, 'project'),
      baselinePath,
      new TextEncoder().encode('not a png'),
    )
    const result = await runVisualComparison(input(png(white)))
    expect(result.visual).toMatchObject({
      outcome: 'incompatible',
      reason: 'the baseline cannot be read: The file is not a PNG image',
    })
  })

  test('a different browser version is a note on a difference, not an incompatibility', async () => {
    await writeBaseline(png(white), { ...environment, browser: 'Chromium 150' })
    const result = await runVisualComparison(input(png(changed(white, 1))))
    expect(result.visual?.outcome).toBe('different')
    expect(result.message).toContain(
      'The baseline was recorded with Chromium 150; this run uses Chromium 151.',
    )
  })

  test('update mode writes missing and changed baselines and leaves matches untouched', async () => {
    const created = await runVisualComparison(input(png(white), 'update'))
    expect(created).toMatchObject({
      state: 'passed',
      visual: { outcome: 'created' },
    })
    const written = new Uint8Array(
      await Bun.file(join(root, 'project', baselinePath)).arrayBuffer(),
    )
    expect(pngTextEntries(written).map((entry) => entry.keyword)).toEqual([
      'pickle-spec:visual',
    ])

    const before = await stat(join(root, 'project', baselinePath))
    const matched = await runVisualComparison(input(png(white), 'update'))
    expect(matched.visual?.outcome).toBe('matched')
    expect((await stat(join(root, 'project', baselinePath))).mtimeMs).toBe(
      before.mtimeMs,
    )

    const updated = await runVisualComparison(
      input(png(changed(white, 2)), 'update'),
    )
    expect(updated).toMatchObject({
      state: 'passed',
      visual: { outcome: 'updated' },
      message: `Recorded the "checkout" baseline at ${baselinePath}`,
    })
    const compared = await runVisualComparison(input(png(changed(white, 2))))
    expect(compared.visual?.outcome).toBe('matched')
  })

  test('ignore mode skips the capture', async () => {
    const result = await runVisualComparison(input(png(white), 'ignore'))
    expect(result).toMatchObject({
      state: 'passed',
      visual: { outcome: 'ignored' },
    })
    expect(captures).toBe(0)
  })

  test('a missing element fails with the selector', async () => {
    const result = await runVisualComparison(
      input(png(white), 'compare', {
        instruction: instruction({ scope: 'element', element: '#cart' }),
        async capture() {
          return {
            kind: 'element-not-found',
            reason: 'The CSS selector "#cart" matches no element',
          }
        },
      }),
    )
    expect(result).toMatchObject({
      state: 'failed',
      message:
        'The CSS selector "#cart" matches no element; the "checkout" screenshot cannot be captured.',
    })
  })

  test('baselines are never written outside the project', async () => {
    await expect(
      writeProjectFile(join(root, 'project'), '../outside.png', png(white)),
    ).rejects.toThrow('outside the project')
    await mkdir(join(root, 'elsewhere'))
    await symlink(join(root, 'elsewhere'), join(root, 'project', 'linked'))
    await expect(
      writeProjectFile(join(root, 'project'), 'linked/escape.png', png(white)),
    ).rejects.toThrow('outside the project through a symbolic link')
  })
})
