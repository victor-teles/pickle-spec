import { explorationRecordSchema } from '@pickle-spec/runner/schemas'
import { sessionNamePattern } from '@pickle-spec/spec'
import { z } from 'zod'
import type {
  StudioExploration,
  StudioExplorationStartRequest,
  StudioFindingConfirmationRequest,
} from './exploration.contracts'

export const findingConfirmationStatuses = [
  'confirmed',
  'not-reproduced',
  'inconclusive',
  'running',
] as const

export const studioExplorationSchema: z.ZodType<StudioExploration> = z.object({
  runId: z.string(),
  profileId: z.string(),
  record: explorationRecordSchema,
  confirmations: z.array(
    z.object({
      findingId: z.string(),
      runId: z.string(),
      status: z.enum(findingConfirmationStatuses),
    }),
  ),
})

export const findingProposeRequestSchema = z.object({
  uri: z.string().min(1),
})

export const findingConfirmationRequestSchema: z.ZodType<StudioFindingConfirmationRequest> =
  z.object({
    runId: z.string().min(1),
    findingId: z.string().min(1),
    uri: z.string().min(1),
    source: z.string().min(1),
  })

/** Bounds for explorations started from Studio; the CLI applies the same. */
export const explorationStartLimits = {
  maxSteps: { min: 1, max: 100, default: 20 },
  timeoutMs: { min: 1_000, max: 3_600_000, default: 300_000 },
} as const

const confirmationMessage =
  'Starting an exploration calls the model up to twice per step. Confirm it with "confirm": true.'

export const explorationStartRequestSchema: z.ZodType<StudioExplorationStartRequest> =
  z.strictObject({
    confirm: z.literal(true, { error: confirmationMessage }),
    goal: z.string().trim().max(500).optional(),
    profile: z.string().min(1).optional(),
    session: z
      .string()
      .regex(
        sessionNamePattern,
        'A session name uses letters, digits, hyphens, or underscores',
      )
      .optional(),
    maxSteps: z
      .number()
      .int()
      .min(explorationStartLimits.maxSteps.min)
      .max(explorationStartLimits.maxSteps.max),
    timeoutMs: z
      .number()
      .int()
      .min(explorationStartLimits.timeoutMs.min)
      .max(explorationStartLimits.timeoutMs.max),
    changedSince: z.string().min(1).max(256).optional(),
  })

/** Up to two model calls per step: one to read the page, one to resolve the action. */
export function maximumExplorationModelCalls(maxSteps: number): number {
  return maxSteps * 2
}
