import { z } from 'zod'
import type { WebObservedAction } from '../adapter/automation/web-automation'

/** True for loopback hosts: localhost, *.localhost, 127.0.0.0/8, and ::1. */
export function isLoopbackUrl(value: string): boolean {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  const host = url.hostname.toLowerCase()
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '[::1]' ||
    /^127(?:\.\d{1,3}){3}$/.test(host)
  )
}

export type ExplorationGuardDecision =
  | { allowed: true }
  | { allowed: false; reason: string }

/** Checks one observed action before the explorer runs it. */
export type ExplorationGuard = (
  instruction: string,
  action: WebObservedAction,
) => ExplorationGuardDecision

const irreversibleIntent =
  /\b(delete|remove|destroy|erase|pay|payment|purchase|buy|check ?out|place (?:the |an |my )?order|transfer|unsubscribe|deactivate|close (?:my |the )?account|sign ?out|log ?out)\b/i

const submissionIntent =
  /\b(submit|save|send|confirm|post|publish|create|update|register|sign ?up)\b/i

const observedHandleSchema = z.looseObject({
  method: z.string().optional(),
  arguments: z.array(z.string()).optional(),
  selector: z.string().optional(),
})

/**
 * A best-effort text guard. Every target blocks irreversible intents. A
 * remote target (not loopback) also blocks form submissions: pressing Enter
 * and clicks whose text reads like submit, save, or send.
 */
export function createExplorationGuard(options: {
  remote: boolean
}): ExplorationGuard {
  return (instruction, action) => {
    const handle = observedHandleSchema.safeParse(action.handle).data
    const text = [instruction, action.description, handle?.selector ?? '']
      .join(' ')
      .replaceAll(/[_-]+/g, ' ')
    const irreversible = irreversibleIntent.exec(text)
    if (irreversible) {
      return {
        allowed: false,
        reason: `"${irreversible[0]}" can change data that exploration must not change`,
      }
    }
    if (!options.remote) return { allowed: true }
    const method = handle?.method?.toLowerCase()
    if (
      method === 'press' &&
      handle?.arguments?.some((key) => key.toLowerCase() === 'enter')
    ) {
      return {
        allowed: false,
        reason: 'pressing Enter can submit a form on a remote application',
      }
    }
    const submission = submissionIntent.exec(text)
    if (submission && method !== 'fill' && method !== 'type') {
      return {
        allowed: false,
        reason: `"${submission[0]}" can submit a form on a remote application`,
      }
    }
    return { allowed: true }
  }
}
