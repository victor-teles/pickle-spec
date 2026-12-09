import {
  type RunEvent,
  runEventSchema,
  type SecretValues,
} from '@pickle-spec/runner'
import {
  type ScenarioSelection,
  secretHandleNames,
  secretHandlePattern,
} from '@pickle-spec/spec'
import type { CredentialStore } from '@pickle-spec/studio'
import type { PickleConfig } from '../../configuration/config'
import { hookPhases } from '../../configuration/services-config'
import {
  resolveSecretHandleValues,
  type SecretHandleReference,
} from '../../configuration/secrets'

type CredentialReader = Pick<CredentialStore, 'get'>

export interface RunSecretHandles {
  /** Resolved values for the runner; undefined when no Scenario uses a handle. */
  secrets?: SecretValues
  /** Replaces any resolved value in an event with its `<secret:NAME>` handle. */
  redactEvent(event: RunEvent): RunEvent
  /** Replaces any resolved value in a text with its `<secret:NAME>` handle. */
  redactText(text: string): string
}

type ProcessConfig = Pick<PickleConfig, 'services' | 'hooks'>

async function projectCredentialStore(): Promise<CredentialReader> {
  const { createCredentialStore } = await import('@pickle-spec/studio')
  return createCredentialStore()
}

/** Lists the first reference to each handle used by the scheduled Scenarios. */
export function selectionSecretReferences(
  selections: readonly ScenarioSelection[],
): SecretHandleReference[] {
  const references = new Map<string, SecretHandleReference>()
  for (const { specification, scenario } of selections) {
    for (const name of scenario.secretNames ?? []) {
      if (references.has(name)) continue
      const step = scenario.steps.find((candidate) =>
        JSON.stringify(candidate).includes(`<secret:${name}>`),
      )
      references.set(name, {
        name,
        uri: specification.source.uri,
        line: step?.source?.line,
      })
    }
  }
  return [...references.values()]
}

function environmentReferences(
  env: Readonly<Record<string, string>> | undefined,
  location: string,
): SecretHandleReference[] {
  return Object.entries(env ?? {}).flatMap(([variable, value]) =>
    secretHandleNames(value).map((name) => ({
      name,
      uri: `${location}.env.${variable}`,
    })),
  )
}

/** Lists the handles in the `env` values of configured services and hooks. */
export function configSecretReferences(
  config: ProcessConfig,
): SecretHandleReference[] {
  const services = Object.entries(config.services ?? {}).flatMap(
    ([name, service]) => environmentReferences(service.env, `services.${name}`),
  )
  const hooks = hookPhases.flatMap((phase) =>
    (config.hooks?.[phase] ?? []).flatMap((hook, index) =>
      environmentReferences(hook.env, `hooks.${phase}[${index}]`),
    ),
  )
  return [...services, ...hooks]
}

/**
 * Replaces `<secret:NAME>` handles in environment values with their resolved
 * values. Secrets reach a child process only through its environment.
 */
export function environmentWithSecrets(
  env: Readonly<Record<string, string>>,
  secrets: SecretValues | undefined,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).map(([variable, value]) => [
      variable,
      value.replace(secretHandlePattern, (handle, name: string) => {
        const resolved = secrets?.value(name)
        if (resolved === undefined) {
          throw new Error(`Secret "${name}" for ${variable} has no value`)
        }
        return resolved
      }),
    ]),
  )
}

function createSecretTextRedactor(
  values: ReadonlyMap<string, string>,
): (text: string) => string {
  const replacements = [...values]
    .map(([name, value]) => ({ value, handle: `<secret:${name}>` }))
    .toSorted((left, right) => right.value.length - left.value.length)
  return (text) =>
    replacements.reduce(
      (redacted, { value, handle }) => redacted.replaceAll(value, handle),
      text,
    )
}

/**
 * Builds a run event guard. The resolved values are replaced in the JSON
 * text of the event, longest first, so a value inside any field, key, or
 * message becomes `<secret:NAME>` before the event is persisted.
 */
export function createSecretEventRedactor(
  values: ReadonlyMap<string, string>,
): (event: RunEvent) => RunEvent {
  const replacements = [...values]
    .map(([name, value]) => ({
      escaped: JSON.stringify(value).slice(1, -1),
      handle: `<secret:${name}>`,
    }))
    .toSorted((left, right) => right.escaped.length - left.escaped.length)
  if (replacements.length === 0) return (event) => event
  return (event) => {
    const serialized = JSON.stringify(event)
    if (!replacements.some(({ escaped }) => serialized.includes(escaped))) {
      return event
    }
    const redacted = replacements.reduce(
      (text, { escaped, handle }) => text.replaceAll(escaped, handle),
      serialized,
    )
    return runEventSchema.parse(JSON.parse(redacted))
  }
}

/**
 * Resolves the secret handles referenced by the scheduled Scenarios and by
 * the `env` of services and hooks once per Test run. A missing value fails
 * the run before any Scenario starts.
 */
export async function resolveRunSecretHandles(
  config: Pick<PickleConfig, 'secrets'> & ProcessConfig,
  selections: readonly ScenarioSelection[],
  credentials: () => Promise<CredentialReader> = projectCredentialStore,
): Promise<RunSecretHandles> {
  const references = [
    ...selectionSecretReferences(selections),
    ...configSecretReferences(config),
  ]
  if (references.length === 0) {
    return { redactEvent: (event) => event, redactText: (text) => text }
  }
  let store: CredentialReader | undefined
  const lazyStore: CredentialReader = {
    async get(account) {
      store ??= await credentials()
      return store.get(account)
    },
  }
  const values = await resolveSecretHandleValues(config, references, lazyStore)
  return {
    secrets: {
      names: [...values.keys()],
      value: (name) => values.get(name),
    },
    redactEvent: createSecretEventRedactor(values),
    redactText: createSecretTextRedactor(values),
  }
}
