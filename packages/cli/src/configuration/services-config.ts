import {
  optionalBoolean,
  optionalPositiveInteger,
  optionalString,
  strictObject,
} from '@pickle-spec/configuration'
import {
  containsSecretHandle,
  isSecretName,
  secretHandleNames,
  validateTagExpression,
} from '@pickle-spec/spec'
import { z } from 'zod'

/**
 * A supporting process, such as a mail catcher or a database, started before
 * the application server and stopped after the run.
 */
export interface ServiceConfig {
  command: string
  /** Project-relative working directory; defaults to the project root. */
  cwd?: string
  /** Added to the service's environment; values may hold `<secret:NAME>` handles. */
  env?: Record<string, string>
  /** Polled over HTTP for readiness, like `server.url`. */
  url?: string
  /** Probed with a TCP connection when `url` is not set. */
  port?: number
  readinessPath?: string
  startupTimeoutMs?: number
  pollIntervalMs?: number
  reuseExisting?: boolean
  /** Environment variables for later services, the server, and hooks; `{url}` and `{port}` expand. */
  exports?: Record<string, string>
}

/** One shell command run around Features or Scenarios. */
export interface HookCommand {
  command: string
  /** Tag expression; the hook runs only for matching Scenarios (or Features). */
  tags?: string
  cwd?: string
  env?: Record<string, string>
  timeoutMs?: number
}

export const hookPhases = [
  'beforeFeature',
  'beforeScenario',
  'afterScenario',
  'afterFeature',
] as const
export type HookPhase = (typeof hookPhases)[number]

export type ProjectHooks = Partial<Record<HookPhase, HookCommand[]>>

const serviceNamePattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/
const variableNamePattern = /^[A-Za-z_][A-Za-z0-9_]*$/

function command(field: string) {
  return z
    .string({ error: `${field} must be a string` })
    .refine((value) => value.trim().length > 0, {
      error: `${field} must not be empty`,
    })
}

/** A string that must never carry a secret value, such as a command line. */
function withoutSecretHandle<Schema extends z.ZodType<string | undefined>>(
  schema: Schema,
  field: string,
) {
  return schema.refine(
    (value) => value === undefined || !containsSecretHandle(value),
    {
      error: `${field} must not contain a <secret:NAME> handle; pass secrets through env`,
    },
  )
}

function environment(field: string) {
  return z
    .record(z.string(), z.string({ error: `${field} values must be strings` }))
    .superRefine((values, context) => {
      for (const [name, value] of Object.entries(values)) {
        if (!variableNamePattern.test(name)) {
          context.addIssue({
            code: 'custom',
            message: `${field} key "${name}" must be an environment variable name made of letters, digits, or _`,
          })
        }
        for (const secretName of secretHandleNames(value)) {
          if (isSecretName(secretName)) continue
          context.addIssue({
            code: 'custom',
            message: `${field}.${name} has an invalid secret handle <secret:${secretName}>`,
          })
        }
      }
    })
    .optional()
}

function exportsSchema(field: string) {
  return environment(field).refine(
    (values) =>
      Object.values(values ?? {}).every(
        (value) => !containsSecretHandle(value),
      ),
    {
      error: `${field} must not contain a <secret:NAME> handle; pass secrets through env`,
    },
  )
}

const serviceSchema = strictObject('services', {
  command: withoutSecretHandle(command('services.command'), 'services.command'),
  cwd: withoutSecretHandle(optionalString('services.cwd'), 'services.cwd'),
  env: environment('services.env'),
  url: withoutSecretHandle(optionalString('services.url'), 'services.url'),
  port: optionalPositiveInteger('services.port'),
  readinessPath: withoutSecretHandle(
    optionalString('services.readinessPath'),
    'services.readinessPath',
  ),
  startupTimeoutMs: optionalPositiveInteger('services.startupTimeoutMs'),
  pollIntervalMs: optionalPositiveInteger('services.pollIntervalMs'),
  reuseExisting: optionalBoolean('services.reuseExisting'),
  exports: exportsSchema('services.exports'),
}).superRefine((service, context) => {
  const issue = (message: string) =>
    context.addIssue({ code: 'custom', message })
  if (!service.url && !service.port) {
    issue('services entries require url or port for readiness')
  }
  if (service.url !== undefined && !URL.canParse(service.url)) {
    issue('services.url must be a valid URL')
  }
  if (service.port !== undefined && service.port > 65_535) {
    issue('services.port must be less than or equal to 65535')
  }
  const usesUrl = Object.values(service.exports ?? {}).some((value) =>
    value.includes('{url}'),
  )
  if (usesUrl && !service.url) {
    issue('services.exports uses {url}, which requires services.url')
  }
})

export const servicesSchema = z
  .record(z.string(), serviceSchema)
  .superRefine((services, context) => {
    for (const name of Object.keys(services)) {
      if (serviceNamePattern.test(name)) continue
      context.addIssue({
        code: 'custom',
        message: `services key "${name}" must be 1 to 64 letters, digits, dots, underscores, or hyphens`,
      })
    }
  })
  .optional()

const hookSchema = strictObject('hooks', {
  command: withoutSecretHandle(command('hooks.command'), 'hooks.command'),
  tags: optionalString('hooks.tags').superRefine((value, context) => {
    if (value === undefined) return
    try {
      validateTagExpression(value)
    } catch (error) {
      context.addIssue({
        code: 'custom',
        message: `hooks.tags is not a valid tag expression: ${error instanceof Error ? error.message : String(error)}`,
      })
    }
  }),
  cwd: withoutSecretHandle(optionalString('hooks.cwd'), 'hooks.cwd'),
  env: environment('hooks.env'),
  timeoutMs: optionalPositiveInteger('hooks.timeoutMs'),
})

function hookList(phase: HookPhase) {
  return z
    .array(hookSchema, { error: `hooks.${phase} must be an array of hooks` })
    .optional()
}

export const hooksSchema = strictObject('hooks', {
  beforeFeature: hookList('beforeFeature'),
  beforeScenario: hookList('beforeScenario'),
  afterScenario: hookList('afterScenario'),
  afterFeature: hookList('afterFeature'),
}).optional()
