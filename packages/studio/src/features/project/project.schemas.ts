import {
  externalLinkSchema,
  specificationStateSchema,
} from '@pickle-spec/spec/schemas'
import { z } from 'zod'
import type {
  StudioConfigPatch,
  StudioCredentialCheck,
  StudioMobileTargetDiscovery,
  StudioProject,
  StudioRunReadiness,
} from './project.contracts'

const readinessCheckIdSchema = z.enum([
  'selection',
  'execution-target',
  'model-credential',
  'environment',
])
export const studioRunReadinessSchema: z.ZodType<StudioRunReadiness> = z.object(
  {
    ready: z.boolean(),
    reasons: z.array(z.string()),
    checks: z
      .array(
        z.discriminatedUnion('status', [
          z.object({ id: readinessCheckIdSchema, status: z.literal('ready') }),
          z.object({
            id: readinessCheckIdSchema,
            status: z.literal('not-applicable'),
          }),
          z.object({
            id: readinessCheckIdSchema,
            status: z.literal('blocked'),
            reasons: z.tuple([z.string()], z.string()),
          }),
        ]),
      )
      .optional(),
  },
)
const mobileExecutionTargetSchema = z.enum([
  'android-emulator',
  'ios-simulator',
])
const mobileProfileSchema = z.object({
  executionTarget: mobileExecutionTargetSchema,
  application: z.object({ id: z.string(), binaryPath: z.string().optional() }),
  targetId: z.string().optional(),
  artifactDirectory: z.string().optional(),
  artifacts: z
    .array(z.enum(['screenshot', 'trace', 'recording', 'device-log']))
    .optional(),
  redactions: z
    .array(z.object({ match: z.string(), replacement: z.string().optional() }))
    .optional(),
  nodePath: z.string().optional(),
})
const suiteConfigurationSchema = z.object({
  paths: z.union([z.string(), z.array(z.string())]).optional(),
  tagExpression: z.string().optional(),
  states: z.array(specificationStateSchema).optional(),
  scenarioName: z.string().optional(),
})
const profileConfigurationSchema = z.object({
  adapter: z.string(),
  capabilities: z.array(z.string()).optional(),
  mobile: mobileProfileSchema.optional(),
})
const serverSettingsSchema = z.strictObject({
  command: z.string().optional(),
  url: z.string().optional(),
  port: z.number().int().positive().optional(),
  readinessPath: z.string().optional(),
  reuseExisting: z.boolean().optional(),
})
/**
 * Studio may write exactly these web fields: `baseUrl`, `browser.modelName`,
 * and the top-level dev `server`. Unknown fields are rejected, not dropped.
 */
const webProfilePatchSchema = z.strictObject({
  baseUrl: z.string().optional(),
  browser: z
    .strictObject({ modelName: z.string().nullable().optional() })
    .optional(),
})
const serverSettingsPatchSchema = z.strictObject({
  command: z.string().nullable().optional(),
  url: z.string().nullable().optional(),
  port: z.number().int().positive().nullable().optional(),
  readinessPath: z.string().nullable().optional(),
  reuseExisting: z.boolean().nullable().optional(),
})
export const studioConfigPatchSchema: z.ZodType<StudioConfigPatch> =
  z.strictObject({
    expectedRevision: z.string().optional(),
    webProfiles: z.record(z.string(), webProfilePatchSchema).optional(),
    server: serverSettingsPatchSchema.optional(),
    suites: z.record(z.string(), suiteConfigurationSchema).optional(),
    executionTargetProfiles: z
      .record(z.string(), profileConfigurationSchema)
      .optional(),
    links: z.record(z.string(), z.string()).optional(),
    secrets: z
      .record(z.string(), z.object({ keychain: z.string() }))
      .optional(),
  })
export const studioCredentialCheckSchema: z.ZodType<StudioCredentialCheck> =
  z.object({
    ready: z.boolean(),
    results: z.array(
      z.object({
        profileIds: z.array(z.string()),
        status: z.enum(['ready', 'blocked']),
        message: z.string(),
        remediation: z.string().optional(),
      }),
    ),
  })
export const credentialWriteRequestSchema = z.object({
  name: z.string().optional(),
  secret: z.string().optional(),
})
export const studioProjectSchema: z.ZodType<StudioProject> = z.object({
  name: z.string(),
  root: z.string(),
  profiles: z.array(z.string()),
  suites: z.array(z.string()),
  specifications: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      uri: z.string(),
      state: specificationStateSchema.optional(),
      tags: z.array(z.string()).optional(),
      links: z.array(externalLinkSchema).optional(),
      canRun: z.boolean().optional(),
      runReasons: z.array(z.string()).optional(),
      scenarios: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          canRun: z.boolean().optional(),
          readiness: studioRunReadinessSchema.optional(),
        }),
      ),
    }),
  ),
  model: z.object({ provider: z.string(), name: z.string() }).optional(),
  proposalsAvailable: z.boolean().optional(),
  links: z.record(z.string(), z.string()).optional(),
  suiteDetails: z
    .array(suiteConfigurationSchema.extend({ name: z.string() }))
    .optional(),
  profileDetails: z
    .array(profileConfigurationSchema.extend({ id: z.string() }))
    .optional(),
  secrets: z
    .array(z.object({ name: z.string(), present: z.boolean() }))
    .optional(),
  readiness: studioRunReadinessSchema.optional(),
  webProfiles: z
    .array(
      z.object({
        id: z.string(),
        baseUrl: z.string(),
        modelName: z.string().optional(),
        effectiveModelName: z.string(),
        credentialVariables: z.array(z.string()),
      }),
    )
    .optional(),
  server: serverSettingsSchema.optional(),
  modelProviders: z
    .array(z.object({ id: z.string(), variables: z.array(z.string()) }))
    .optional(),
  configRevision: z.string().optional(),
})
export const mobileTargetDiscoveriesSchema: z.ZodType<
  readonly StudioMobileTargetDiscovery[]
> = z.array(
  z.object({
    profileId: z.string(),
    executionTarget: mobileExecutionTargetSchema,
    targets: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        state: z.enum(['booted', 'offline']),
        capabilities: z.array(z.string()),
      }),
    ),
    error: z.string().optional(),
  }),
)
