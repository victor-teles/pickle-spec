import { z } from 'zod'
import type {
  StudioVisualBaselineAcceptRequest,
  StudioVisualBaselineAcceptResult,
} from './visual-baseline.contracts'

export const visualBaselineAcceptRequestSchema: z.ZodType<StudioVisualBaselineAcceptRequest> =
  z.strictObject({
    runId: z.string().min(1),
    specificationUri: z.string().min(1),
    scenarioId: z.string().min(1),
    examplesRowId: z.string().min(1).optional(),
    profileId: z.string().min(1),
    attempt: z.number().int().positive(),
    stepIndex: z.number().int().nonnegative(),
    confirmed: z.literal(true, {
      error: 'Review the screenshot and confirm before accepting a baseline',
    }),
  })

export const visualBaselineAcceptResultSchema: z.ZodType<StudioVisualBaselineAcceptResult> =
  z.object({
    baseline: z.string(),
    bytes: z.number(),
  })
