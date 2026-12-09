import { providerCredentialEnvironmentNames } from '@pickle-spec/runner/benchmarking'
import { z } from 'zod'
import { type PickleConfig, webProfileOptions } from '../configuration/config'
import type { JsonValue } from './mcp-protocol'

const redactedValue = '<redacted>'
// Short values would redact ordinary words; credentials are longer.
const minimumSecretLength = 6

export interface SecretRedactor {
  text(value: string): string
  /**
   * Redacts text that was cut short. A secret split by the cut is not a
   * complete match, so a trailing fragment that starts a secret is removed.
   */
  truncatedText(value: string): string
  json(value: JsonValue): JsonValue
}

/**
 * Collects credential values this process can see: configured model and
 * Browserbase keys (including keys resolved from the credential store),
 * provider credential variables, variables named by `secrets`, and the
 * stored values of declared `secrets` (which `<secret:NAME>` handles use).
 *
 * Run evidence is already redacted by the runner before it is persisted. This
 * is a second, output-side guard so no MCP message carries a secret value.
 */
export function projectSecretValues(
  config?: PickleConfig,
  environment: Readonly<Record<string, string | undefined>> = process.env,
  storedValues: readonly string[] = [],
): string[] {
  const values = new Set<string>()
  const add = (value: string | undefined) => {
    const trimmed = value?.trim()
    if (trimmed && trimmed.length >= minimumSecretLength) values.add(trimmed)
  }
  for (const name of providerCredentialEnvironmentNames) {
    add(environment[name])
  }
  add(environment.BROWSERBASE_API_KEY)
  for (const value of storedValues) add(value)
  if (config) {
    for (const name of Object.keys(config.secrets ?? {})) {
      add(environment[name])
    }
    for (const { web } of webProfileOptions(config)) {
      add(web.browser?.modelApiKey)
      add(web.browser?.browserbaseApiKey)
    }
  }
  return [...values]
}

export function createSecretRedactor(
  secrets: () => readonly string[],
): SecretRedactor {
  const text = (value: string): string => {
    let redacted = value
    // Longest first so a secret that contains another is fully replaced.
    for (const secret of secrets().toSorted(
      (left, right) => right.length - left.length,
    )) {
      if (redacted.includes(secret)) {
        redacted = redacted.replaceAll(secret, redactedValue)
      }
    }
    return redacted
  }
  const json = (value: JsonValue): JsonValue => {
    if (Array.isArray(value)) return value.map(json)
    const string = z.string().safeParse(value)
    if (string.success) return text(string.data)
    if (value instanceof Object) {
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [text(key), json(item)]),
      )
    }
    return value
  }
  const truncatedText = (value: string): string => {
    const redacted = text(value)
    let cut = 0
    for (const secret of secrets()) {
      for (let length = secret.length - 1; length > cut; length -= 1) {
        if (redacted.endsWith(secret.slice(0, length))) {
          cut = length
          break
        }
      }
    }
    return cut > 0 ? redacted.slice(0, -cut) : redacted
  }
  return { text, truncatedText, json }
}
