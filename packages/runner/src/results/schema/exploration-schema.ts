import { z } from 'zod'
import {
  type ExplorationRecord,
  explorationSeverities,
  explorationStopReasons,
  type TestRunExploration,
} from '../../execution/contracts/exploration-types'
import {
  nonNegativeIntegerSchema,
  positiveIntegerSchema,
} from './run-schema-primitives'

export const testRunExplorationSchema: z.ZodType<TestRunExploration> = z
  .object({
    role: z.enum(['explore', 'confirm']),
    runId: z.string().min(1).optional(),
    findingId: z.string().min(1).optional(),
  })
  .refine(
    (marker) => marker.role === 'explore' || (marker.runId && marker.findingId),
    { message: 'A confirmation run names the exploration run and finding' },
  )

export const explorationFindingSchema = z.object({
  id: z.string().regex(/^f[1-9][0-9]*$/),
  title: z.string().min(1),
  severity: z.enum(explorationSeverities),
  expected: z.string(),
  actual: z.string(),
  url: z.string().optional(),
  stepsToReproduce: z.array(z.string()),
  stepIndex: nonNegativeIntegerSchema,
})

export const explorationRecordSchema: z.ZodType<ExplorationRecord> = z.object({
  version: z.literal(1),
  goal: z.string().optional(),
  baseUrl: z.string(),
  stopReason: z.enum(explorationStopReasons),
  maxSteps: positiveIntegerSchema,
  timeoutMs: positiveIntegerSchema,
  session: z.string().optional(),
  changedSince: z
    .object({ ref: z.string().min(1), pathCount: nonNegativeIntegerSchema })
    .optional(),
  findings: z.array(explorationFindingSchema),
})
