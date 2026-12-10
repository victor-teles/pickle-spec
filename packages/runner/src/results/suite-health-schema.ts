import { z } from 'zod'
import type { SuiteHealth } from './suite-health'
import {
  cacheUncacheableReasonSchema,
  nonNegativeIntegerSchema,
  positiveIntegerSchema,
  resultStateSchema,
  testRunShardSchema,
  timestampSchema,
} from './schema/run-schema-primitives'

/** Number of finished Test runs a suite health window can hold. */
export const suiteHealthWindowSizes = [10, 20, 50] as const

export type SuiteHealthWindowSize = (typeof suiteHealthWindowSizes)[number]

export const defaultSuiteHealthWindowSize: SuiteHealthWindowSize = 20

export function isSuiteHealthWindowSize(
  value: number,
): value is SuiteHealthWindowSize {
  return suiteHealthWindowSizes.some((size) => size === value)
}

const windowSizeSchema = z.union(
  suiteHealthWindowSizes.map((size) => z.literal(size)),
)

const ratioSchema = z.object({
  count: nonNegativeIntegerSchema,
  total: nonNegativeIntegerSchema,
})

const distributionSchema = z.object({
  count: nonNegativeIntegerSchema,
  medianMs: nonNegativeIntegerSchema.optional(),
  p95Ms: nonNegativeIntegerSchema.optional(),
})

const scenarioSchema = z.object({
  specificationUri: z.string(),
  specificationName: z.string(),
  scenarioId: z.string(),
  scenarioName: z.string(),
  examplesRowId: z.string().optional(),
  profileId: z.string(),
  results: nonNegativeIntegerSchema,
  executed: nonNegativeIntegerSchema,
  passed: nonNegativeIntegerSchema,
  flaky: nonNegativeIntegerSchema,
  medianDurationMs: nonNegativeIntegerSchema.optional(),
  inferenceCount: nonNegativeIntegerSchema.optional(),
})

const runSchema = z.object({
  id: z.string(),
  startedAt: timestampSchema,
  finishedAt: timestampSchema,
  suite: z.string().optional(),
  applicationRevision: z.string().optional(),
  state: resultStateSchema,
  shard: testRunShardSchema.optional(),
  mergedFromCount: positiveIntegerSchema.optional(),
  durationMs: nonNegativeIntegerSchema,
  executed: nonNegativeIntegerSchema,
  passed: nonNegativeIntegerSchema,
  flaky: nonNegativeIntegerSchema,
  cacheLookups: nonNegativeIntegerSchema,
  cacheHits: nonNegativeIntegerSchema,
  inferenceCount: nonNegativeIntegerSchema.optional(),
})

/** Suite health as Studio serves it from `GET /api/history/health`. */
export const suiteHealthSchema: z.ZodType<SuiteHealth> = z.object({
  schemaVersion: z.literal(1),
  window: z.object({
    size: windowSizeSchema,
    suite: z.string().optional(),
    profile: z.string().optional(),
    revision: z.string().optional(),
    revisions: z.array(
      z.object({ revision: z.string().min(1), runs: positiveIntegerSchema }),
    ),
    runsWithoutRevision: nonNegativeIntegerSchema,
    countedRuns: nonNegativeIntegerSchema,
    truncated: z.boolean(),
    foldedShardRuns: nonNegativeIntegerSchema,
    partialShardRuns: nonNegativeIntegerSchema,
    oldestStartedAt: timestampSchema.optional(),
    newestFinishedAt: timestampSchema.optional(),
  }),
  results: z.object({
    total: nonNegativeIntegerSchema,
    executed: nonNegativeIntegerSchema,
    passed: nonNegativeIntegerSchema,
    failed: nonNegativeIntegerSchema,
    infrastructureErrors: nonNegativeIntegerSchema,
    skipped: nonNegativeIntegerSchema,
    cancelled: nonNegativeIntegerSchema,
    flaky: nonNegativeIntegerSchema,
  }),
  runsPassed: ratioSchema,
  duration: z.object({
    run: distributionSchema,
    scenario: distributionSchema,
  }),
  cache: z.object({
    attempts: nonNegativeIntegerSchema,
    lookups: nonNegativeIntegerSchema,
    hits: nonNegativeIntegerSchema,
    partialHits: nonNegativeIntegerSchema,
    misses: nonNegativeIntegerSchema,
    fallbacks: nonNegativeIntegerSchema,
    refreshes: nonNegativeIntegerSchema,
    uncacheable: nonNegativeIntegerSchema,
    uncacheableReasons: z.array(
      z.object({
        reason: cacheUncacheableReasonSchema,
        count: positiveIntegerSchema,
      }),
    ),
    notRecorded: nonNegativeIntegerSchema,
  }),
  inference: z.object({
    total: nonNegativeIntegerSchema.optional(),
    recordedAttempts: nonNegativeIntegerSchema,
    unrecordedAttempts: nonNegativeIntegerSchema,
    recordedRuns: nonNegativeIntegerSchema,
    unrecordedRuns: nonNegativeIntegerSchema,
    perRunMean: z.number().nonnegative().optional(),
  }),
  cost: z.object({ state: z.literal('not-recorded') }),
  scenarios: z.object({
    slowest: z.array(scenarioSchema),
    flakiest: z.array(scenarioSchema),
    mostInferences: z.array(scenarioSchema),
  }),
  runs: z.array(runSchema),
})
