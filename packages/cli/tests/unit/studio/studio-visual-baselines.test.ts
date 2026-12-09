import { mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  openTestRunStore,
  resolveLocalProjectStorage,
  type RunEventPayload,
  type TestArtifact,
  type TestStepResult,
  type VisualComparison,
} from '@pickle-spec/runner'
import {
  type StudioVisualBaselineAcceptRequest,
  StudioVisualBaselineRefusedError,
} from '@pickle-spec/studio'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { loadPersistedRun } from '../../../src/run/execute-run'
import { createStudioVisualBaselineGateway } from '../../../src/studio/studio-visual-baselines'

/** A 4×4 white PNG. */
const screenshot = Uint8Array.fromBase64(
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAFElEQVR42mP8DwQMSICJAQ0QFgAABl0EBO+zbqYAAAAASUVORK5CYII=',
)
const baseline = 'features/checkout.feature-snapshots/checkout-web.png'
const actualName = 'step-02-visual-actual.png'

const originalPickleHome = process.env.PICKLE_HOME
let directories: string[] = []
let root: string
let sources: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'pickle-visual-accept-root-'))
  const pickleHome = await mkdtemp(join(tmpdir(), 'pickle-visual-accept-home-'))
  sources = await mkdtemp(join(tmpdir(), 'pickle-visual-accept-sources-'))
  directories = [root, pickleHome, sources]
  process.env.PICKLE_HOME = pickleHome
})

afterEach(async () => {
  if (originalPickleHome === undefined) delete process.env.PICKLE_HOME
  else process.env.PICKLE_HOME = originalPickleHome
  await Promise.all(
    directories.map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  )
})

function visualStep(
  visual: VisualComparison,
  artifacts: TestArtifact[],
): TestStepResult {
  return {
    index: 1,
    startedAt: '2026-12-01T12:00:00.000Z',
    finishedAt: '2026-12-01T12:00:01.000Z',
    durationMs: 1_000,
    step: {
      keyword: 'Then ',
      text: 'the page matches the "checkout" screenshot',
      type: 'outcome',
    },
    state: visual.outcome === 'matched' ? 'passed' : 'failed',
    resolvedActions: [{ description: 'Compare the "checkout" screenshot' }],
    artifacts,
    visual,
  }
}

function scenarioFinished(step: TestStepResult, uri: string): RunEventPayload {
  return {
    type: 'scenario-finished',
    specification: { name: 'Checkout', uri },
    scenario: { id: 'scenario-checkout', name: 'Checkout looks right' },
    executionTargetProfile: { id: 'web', adapter: 'web' },
    scope: {
      scenarioId: 'scenario-checkout',
      executionTargetProfileId: 'web',
      attempt: 1,
    },
    attempt: {
      attempt: 1,
      startedAt: '2026-12-01T12:00:00.000Z',
      finishedAt: '2026-12-01T12:00:01.000Z',
      durationMs: 1_000,
      state: step.state,
      steps: [step],
      evidenceAvailability: [
        { kind: 'screenshot', state: 'available' },
        { kind: 'trace', state: 'not-requested' },
        { kind: 'recording', state: 'not-supported' },
        { kind: 'device-log', state: 'not-supported' },
        { kind: 'diagnostics', state: 'not-requested' },
      ],
    },
  }
}

async function sourceScreenshot(bytes: Uint8Array = screenshot) {
  const path = join(sources, actualName)
  await Bun.write(path, bytes)
  return path
}

async function persistedRun(
  step: TestStepResult,
  uri = 'features/checkout.feature',
) {
  const store = openTestRunStore({ root, createId: () => 'run-visual' })
  const run = await store.create()
  await run.append(scenarioFinished(step, uri))
  await run.materialize()
  return 'run-visual'
}

function differentStep(
  path: string,
  overrides: Partial<VisualComparison> = {},
) {
  return visualStep(
    {
      name: 'checkout',
      baseline,
      outcome: 'different',
      differentPixels: 4,
      totalPixels: 16,
      artifacts: { actual: actualName },
      ...overrides,
    },
    [{ kind: 'screenshot', path, mediaType: 'image/png', name: actualName }],
  )
}

function request(
  overrides: Partial<StudioVisualBaselineAcceptRequest> = {},
): StudioVisualBaselineAcceptRequest {
  return {
    runId: 'run-visual',
    specificationUri: 'features/checkout.feature',
    scenarioId: 'scenario-checkout',
    profileId: 'web',
    attempt: 1,
    stepIndex: 1,
    confirmed: true,
    ...overrides,
  }
}

test('accepts the run’s own actual screenshot as the project baseline', async () => {
  await persistedRun(differentStep(await sourceScreenshot()))
  const gateway = createStudioVisualBaselineGateway(root)

  await expect(gateway.accept(request())).resolves.toEqual({
    baseline,
    bytes: screenshot.byteLength,
  })
  expect(
    new Uint8Array(await Bun.file(join(root, baseline)).arrayBuffer()),
  ).toEqual(screenshot)
})

test('refuses steps without a new screenshot to review', async () => {
  const path = await sourceScreenshot()
  await persistedRun(differentStep(path, { outcome: 'matched' }))
  const gateway = createStudioVisualBaselineGateway(root)

  await expect(gateway.accept(request())).rejects.toThrow(
    'The "checkout" screenshot has outcome "matched"; there is no new screenshot to accept',
  )
  await expect(gateway.accept(request({ stepIndex: 0 }))).rejects.toThrow(
    StudioVisualBaselineRefusedError,
  )
  await expect(gateway.accept(request({ runId: 'missing' }))).rejects.toThrow(
    'Test run "missing" is not available in this project',
  )
  expect(await Bun.file(join(root, baseline)).exists()).toBe(false)
})

test('refuses baselines that resolve outside the project', async () => {
  const path = await sourceScreenshot()
  await persistedRun(
    differentStep(path, {
      baseline: '../outside.feature-snapshots/checkout-web.png',
    }),
    '../outside.feature',
  )
  const gateway = createStudioVisualBaselineGateway(root)

  await expect(
    gateway.accept(request({ specificationUri: '../outside.feature' })),
  ).rejects.toThrow('outside the project')
})

test('refuses a recorded baseline path that does not match its Specification', async () => {
  await persistedRun(
    differentStep(await sourceScreenshot(), {
      baseline: 'pickle.config.jsonc',
    }),
  )
  const gateway = createStudioVisualBaselineGateway(root)

  await expect(gateway.accept(request())).rejects.toThrow(
    'The recorded baseline pickle.config.jsonc does not match its Specification and profile',
  )
})

test('refuses a screenshot outside the run’s artifact directory', async () => {
  const outside = await sourceScreenshot()
  await persistedRun(differentStep(outside))
  const gateway = createStudioVisualBaselineGateway(root, async (runId) =>
    (await loadPersistedRun(root, runId)).manifest.results.map((result) => ({
      ...result,
      attempts: result.attempts.map((attempt) => ({
        ...attempt,
        steps: attempt.steps.map((step) => ({
          ...step,
          artifacts: step.artifacts?.map((artifact) => ({
            ...artifact,
            path: outside,
          })),
        })),
      })),
    })),
  )

  await expect(gateway.accept(request())).rejects.toThrow(
    'The actual screenshot must stay inside its owning Test run',
  )
})

test('refuses a symlinked screenshot that escapes the run', async () => {
  await persistedRun(differentStep(await sourceScreenshot()))
  const manifest = await (
    await openTestRunStore({ root }).open('run-visual')
  ).materialize()
  const artifact = manifest.results[0]?.attempts[0]?.steps[0]?.artifacts?.[0]
  expect(artifact?.path).toContain(
    join(
      resolveLocalProjectStorage(root).runsDirectory,
      'run-visual',
      'artifacts',
    ),
  )
  await rm(artifact?.path ?? '')
  await symlink(await sourceScreenshot(), artifact?.path ?? '')
  const gateway = createStudioVisualBaselineGateway(root)

  await expect(gateway.accept(request())).rejects.toThrow(
    'The actual screenshot must stay inside its owning Test run',
  )
})

test('refuses an actual artifact that is not a PNG image', async () => {
  await persistedRun(
    differentStep(
      await sourceScreenshot(new TextEncoder().encode('not a png')),
    ),
  )
  const gateway = createStudioVisualBaselineGateway(root)

  await expect(gateway.accept(request())).rejects.toThrow(
    'The actual "checkout" screenshot is not a usable PNG image: The file is not a PNG image',
  )
  expect(await Bun.file(join(root, baseline)).exists()).toBe(false)
})
