import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  StepExecution,
  TestArtifact,
  VisualComparison,
} from '@pickle-spec/runner'
import { visualBaselinePath } from '@pickle-spec/spec'
import type {
  WebVisualCapture,
  WebVisualCaptureRequest,
  WebVisualEnvironment,
} from '../adapter/automation/web-automation'
import { capturedWebArtifact } from '../evidence/web-artifact'
import type { WebVisualInstruction } from '../execution-cache/web-cache-schema'
import { diffImages, type PixelDiff } from './pixel-diff'
import {
  decodePng,
  encodePng,
  PngFormatError,
  type RgbaImage,
  withPngText,
} from './png'
import {
  browserNote,
  readVisualBaseline,
  type VisualBaseline,
  visualIncompatibility,
  visualMetadataText,
} from './visual-baseline'
import { projectFilePath, writeProjectFile } from './visual-files'

export const visualSnapshotModes = ['compare', 'update', 'ignore'] as const
export type VisualSnapshotMode = (typeof visualSnapshotModes)[number]

/** Run-level visual comparison settings, set by `pickle run` flags. */
export interface WebVisualBehavior {
  snapshots?: VisualSnapshotMode
  /** Baselines are read and written relative to this directory. */
  projectRoot?: string
}

export type WebVisualCaptureFunction = (
  request: WebVisualCaptureRequest,
  signal?: AbortSignal,
) => Promise<WebVisualCapture>

export interface VisualComparisonInput {
  instruction: WebVisualInstruction
  /** 1-based step number used in artifact names. */
  stepNumber: number
  specificationUri: string
  profileId: string
  mode: VisualSnapshotMode
  projectRoot: string
  evidenceDirectory: string
  timeoutMs: number
  capture?: WebVisualCaptureFunction
  signal?: AbortSignal
}

type Classified =
  | { kind: 'missing' }
  | { kind: 'incompatible'; reason: string; baseline: VisualBaseline }
  | {
      kind: 'compared'
      baseline: Extract<VisualBaseline, { kind: 'readable' }>
      result: PixelDiff
    }

interface CapturedScreenshot {
  png: Uint8Array
  image: RgbaImage
  environment: WebVisualEnvironment
  stable: boolean
}

const unstableNote =
  'The page kept changing between captures; animations or loading content can cause differences.'

function description(instruction: WebVisualInstruction): string {
  return `Compare the "${instruction.name}" screenshot`
}

function count(value: number): string {
  return value.toLocaleString('en-US')
}

class VisualStepContext {
  readonly baseline: string
  readonly actions

  constructor(readonly input: VisualComparisonInput) {
    this.baseline = visualBaselinePath(
      input.specificationUri,
      input.instruction.name,
      input.profileId,
    )
    this.actions = [{ description: description(input.instruction) }]
  }

  record(
    outcome: VisualComparison['outcome'],
    extra: Partial<VisualComparison> = {},
  ): VisualComparison {
    return {
      name: this.input.instruction.name,
      baseline: this.baseline,
      outcome,
      threshold: this.input.instruction.threshold,
      maxDiffPixels: this.input.instruction.maxDiffPixels,
      ...extra,
    }
  }

  execution(
    state: StepExecution['state'],
    message: string | undefined,
    visual?: VisualComparison,
    artifacts?: TestArtifact[],
  ): StepExecution {
    return {
      state,
      resolvedActions: this.actions,
      message,
      visual,
      artifacts: artifacts?.length ? artifacts : undefined,
    }
  }

  async artifact(role: 'expected' | 'actual' | 'diff', bytes: Uint8Array) {
    const step = String(this.input.stepNumber).padStart(2, '0')
    await mkdir(this.input.evidenceDirectory, { recursive: true })
    const path = join(
      this.input.evidenceDirectory,
      `step-${step}-visual-${role}.png`,
    )
    await Bun.write(path, bytes)
    return capturedWebArtifact('screenshot', path, 'image/png')
  }
}

function classify(
  baseline: VisualBaseline | undefined,
  captured: CapturedScreenshot,
  threshold: number,
): Classified {
  if (!baseline) return { kind: 'missing' }
  if (baseline.kind === 'unreadable') {
    return {
      kind: 'incompatible',
      reason: `the baseline cannot be read: ${baseline.reason}`,
      baseline,
    }
  }
  const reason = visualIncompatibility(
    baseline,
    captured.image,
    captured.environment,
  )
  if (reason) return { kind: 'incompatible', reason, baseline }
  return {
    kind: 'compared',
    baseline,
    result: diffImages(baseline.image, captured.image, threshold),
  }
}

async function readBaseline(
  context: VisualStepContext,
): Promise<VisualBaseline | undefined> {
  const file = Bun.file(
    projectFilePath(context.input.projectRoot, context.baseline),
  )
  if (!(await file.exists())) return undefined
  return readVisualBaseline(new Uint8Array(await file.arrayBuffer()))
}

function withinTolerance(
  classified: Classified,
  maxDiffPixels: number,
): boolean {
  return (
    classified.kind === 'compared' &&
    classified.result.differentPixels <= maxDiffPixels
  )
}

function pixelCounts(classified: Classified): Partial<VisualComparison> {
  if (classified.kind !== 'compared') return {}
  return {
    differentPixels: classified.result.differentPixels,
    totalPixels: classified.result.totalPixels,
  }
}

async function updateBaseline(
  context: VisualStepContext,
  classified: Classified,
  captured: CapturedScreenshot,
): Promise<StepExecution> {
  const { instruction } = context.input
  if (withinTolerance(classified, instruction.maxDiffPixels)) {
    return context.execution(
      'passed',
      undefined,
      context.record('matched', pixelCounts(classified)),
    )
  }
  await writeProjectFile(
    context.input.projectRoot,
    context.baseline,
    captured.png,
  )
  const outcome = classified.kind === 'missing' ? 'created' : 'updated'
  return context.execution(
    'passed',
    `Recorded the "${instruction.name}" baseline at ${context.baseline}`,
    context.record(outcome),
  )
}

function notes(...values: Array<string | undefined>): string {
  return values.filter(Boolean).join(' ')
}

async function missingBaseline(
  context: VisualStepContext,
  captured: CapturedScreenshot,
): Promise<StepExecution> {
  const actual = await context.artifact('actual', captured.png)
  return context.execution(
    'failed',
    `No baseline for the "${context.input.instruction.name}" screenshot at ${context.baseline}. ` +
      'Run pickle run --update-snapshots to record it, or accept the actual screenshot in Studio.',
    context.record('missing-baseline', { artifacts: { actual: actual.name } }),
    [actual],
  )
}

async function incompatibleBaseline(
  context: VisualStepContext,
  classified: Extract<Classified, { kind: 'incompatible' }>,
  captured: CapturedScreenshot,
): Promise<StepExecution> {
  const expected = await context.artifact('expected', classified.baseline.bytes)
  const actual = await context.artifact('actual', captured.png)
  return context.execution(
    'failed',
    `The "${context.input.instruction.name}" screenshot cannot be compared with its baseline: ${classified.reason}. ` +
      'Record the baseline where this profile runs (pickle run --update-snapshots) or accept the actual screenshot in Studio. ' +
      `Baseline: ${context.baseline}`,
    context.record('incompatible', {
      reason: classified.reason,
      artifacts: { expected: expected.name, actual: actual.name },
    }),
    [expected, actual],
  )
}

async function differentScreenshot(
  context: VisualStepContext,
  classified: Extract<Classified, { kind: 'compared' }>,
  captured: CapturedScreenshot,
): Promise<StepExecution> {
  const { instruction } = context.input
  const { differentPixels, totalPixels } = classified.result
  const expected = await context.artifact('expected', classified.baseline.bytes)
  const actual = await context.artifact('actual', captured.png)
  const diff = await context.artifact('diff', encodePng(classified.result.diff))
  const percent = ((differentPixels / totalPixels) * 100).toFixed(2)
  const note = notes(
    browserNote(classified.baseline.metadata, captured.environment),
    captured.stable ? undefined : unstableNote,
  )
  return context.execution(
    'failed',
    notes(
      `The "${instruction.name}" screenshot differs from its baseline: ${count(differentPixels)} of ` +
        `${count(totalPixels)} pixels (${percent}%) differ; ${count(instruction.maxDiffPixels)} allowed. ` +
        `Baseline: ${context.baseline}.`,
      note,
    ),
    context.record('different', {
      ...pixelCounts(classified),
      reason: note || undefined,
      artifacts: {
        expected: expected.name,
        actual: actual.name,
        diff: diff.name,
      },
    }),
    [expected, actual, diff],
  )
}

async function captureScreenshot(
  context: VisualStepContext,
): Promise<CapturedScreenshot | StepExecution> {
  const { capture, instruction, signal, timeoutMs } = context.input
  if (!capture) {
    return context.execution(
      'failed',
      'Visual comparison needs a web automation that implements captureVisual.',
    )
  }
  const captured = await capture(
    {
      scope: instruction.scope,
      element: instruction.element,
      mask: instruction.mask,
      timeoutMs,
    },
    signal,
  )
  if (captured.kind === 'element-not-found') {
    return context.execution(
      'failed',
      `${captured.reason}; the "${instruction.name}" screenshot cannot be captured.`,
    )
  }
  const png = withPngText(
    captured.png,
    visualMetadataText(captured.environment, context.input.profileId),
  )
  try {
    return { ...captured, png, image: decodePng(png) }
  } catch (error) {
    if (!(error instanceof PngFormatError)) throw error
    return context.execution(
      'failed',
      `The "${instruction.name}" screenshot cannot be compared: ${error.message}.`,
    )
  }
}

/**
 * Runs one visual comparison step. It never calls the model and never
 * reports Replay divergence: a pixel difference is an application result.
 */
export async function runVisualComparison(
  input: VisualComparisonInput,
): Promise<StepExecution> {
  const context = new VisualStepContext(input)
  if (input.mode === 'ignore') {
    return context.execution(
      'passed',
      `Skipped the "${input.instruction.name}" screenshot comparison (--ignore-snapshots)`,
      context.record('ignored'),
    )
  }
  const captured = await captureScreenshot(context)
  if ('state' in captured) return captured
  const classified = classify(
    await readBaseline(context),
    captured,
    input.instruction.threshold,
  )
  if (input.mode === 'update') {
    return updateBaseline(context, classified, captured)
  }
  if (classified.kind === 'missing') return missingBaseline(context, captured)
  if (classified.kind === 'incompatible') {
    return incompatibleBaseline(context, classified, captured)
  }
  if (withinTolerance(classified, input.instruction.maxDiffPixels)) {
    return context.execution(
      'passed',
      undefined,
      context.record('matched', pixelCounts(classified)),
    )
  }
  return differentScreenshot(context, classified, captured)
}
