import {
  openWebExplorationSession,
  type WebAccessibilitySnapshot,
  type WebAutomation,
  type WebExplorationSession,
} from '@pickle-spec/web'
import { z } from 'zod'
import { redactBaseUrl } from '../authoring/authoring-payload'
import type { PickleConfig } from '../configuration/config'
import { selectedWebProfile } from '../explore/exploration-target'
import { browserProviderRegistry } from '../extensions/browser-providers'
import { loadExtensions } from '../run/project-run/inputs'

/** Bounds of the time limits an MCP client may set on a live session. */
export const liveSessionLimits = {
  idleTimeoutMs: { minimum: 1_000, maximum: 1_800_000, default: 300_000 },
  maxDurationMs: { minimum: 1_000, maximum: 7_200_000, default: 1_800_000 },
} as const

/** Browsers a single `pickle mcp` process keeps open at once. */
export const maxOpenLiveSessions = 3
const maxLocatedCandidates = 5
const rememberedClosedSessions = 50

const closedReasons = {
  closed: 'was closed with close_session',
  'idle-timeout': 'was closed after its idle time limit',
  'time-limit': 'was closed at its total time limit',
  'server-exit': 'was closed because the server is stopping',
} as const

type ClosedReason = keyof typeof closedReasons

export interface LiveSessionOpenRequest {
  profile?: string
  path?: string
  idleTimeoutMs: number
  maxDurationMs: number
}

export interface LiveSessionsOptions {
  root: string
  extensionsPath?: string
  /** Loads configuration with stored secrets and refreshes the redaction list. */
  loadConfig(): Promise<PickleConfig>
  /** Credential and secret values that must never reach the model. */
  secrets(): readonly string[]
}

interface LiveSession {
  id: string
  idleTimeoutMs: number
  expiresAt: string
  browser: WebExplorationSession
  controller: AbortController
  /** Operations on one browser context run one at a time. */
  queue: Promise<unknown>
  idleTimer?: Timer
  totalTimer: Timer
}

const observedHandleSchema = z.object({
  selector: z.string().optional(),
  method: z.string().optional(),
})

/** The page URL after an action, without credentials, query, or fragment. */
async function location(automation: WebAutomation) {
  const target = await automation.summarizeTarget?.()
  return target?.location ? redactBaseUrl(target.location) : undefined
}

function sameOriginUrl(baseUrl: string, path: string | undefined): string {
  const base = new URL(baseUrl)
  const target = new URL(path ?? '', base)
  if (target.origin !== base.origin) {
    throw new Error(
      `path must stay on the profile's origin (${base.origin}); use a path such as "/cart".`,
    )
  }
  return target.href
}

/**
 * Live browser sessions for a coding agent: open a configured web profile,
 * read the page, act in natural language, and close. There is no code
 * execution. Secrets are never filled, and an instruction that contains a
 * secret handle or a known secret value is refused before it reaches the model.
 */
export function createLiveSessions(options: LiveSessionsOptions) {
  const sessions = new Map<string, LiveSession>()
  const closed = new Map<string, ClosedReason>()
  /** Opens in progress count against the limit, so concurrent opens cannot exceed it. */
  let opening = 0

  function rememberClosed(id: string, reason: ClosedReason): void {
    closed.set(id, reason)
    if (closed.size > rememberedClosedSessions) {
      const oldest = closed.keys().next().value
      if (oldest !== undefined) closed.delete(oldest)
    }
  }

  async function closeSession(
    session: LiveSession,
    reason: ClosedReason,
  ): Promise<void> {
    if (sessions.get(session.id) !== session) return
    sessions.delete(session.id)
    rememberClosed(session.id, reason)
    clearTimeout(session.idleTimer)
    clearTimeout(session.totalTimer)
    session.controller.abort()
    await session.browser.close()
  }

  function startIdleTimer(session: LiveSession): void {
    clearTimeout(session.idleTimer)
    session.idleTimer = setTimeout(
      () => void closeSession(session, 'idle-timeout'),
      session.idleTimeoutMs,
    )
  }

  function sessionFor(id: string): LiveSession {
    const session = sessions.get(id)
    if (session) return session
    const reason = closed.get(id)
    throw new Error(
      reason
        ? `Live session "${id}" ${closedReasons[reason]}. Open a new one with open_session.`
        : `Unknown live session "${id}". Open one with open_session.`,
    )
  }

  /** Runs one operation on a session, after the ones before it. */
  async function withSession<Value>(
    id: string,
    signal: AbortSignal,
    operation: (
      automation: WebAutomation,
      signal: AbortSignal,
    ) => Promise<Value>,
  ): Promise<Value> {
    const session = sessionFor(id)
    const run = session.queue.then(async () => {
      sessionFor(id)
      clearTimeout(session.idleTimer)
      try {
        return await operation(
          session.browser.automation,
          AbortSignal.any([signal, session.controller.signal]),
        )
      } finally {
        if (sessions.get(id) === session) startIdleTimer(session)
      }
    })
    session.queue = run.catch(() => {})
    return run
  }

  function refuseSecrets(text: string): void {
    if (/<secret:/i.test(text)) {
      throw new Error(
        'Live sessions do not fill <secret:NAME> handles. Sign in through a Specification step that uses the handle, then run it with start_run.',
      )
    }
    if (options.secrets().some((secret) => text.includes(secret))) {
      throw new Error(
        'The instruction contains a configured secret or credential value, so it was not sent to the model. Remove the value from the instruction.',
      )
    }
  }

  async function openSession(
    request: LiveSessionOpenRequest,
    signal: AbortSignal,
  ) {
    const config = await options.loadConfig()
    const profile = selectedWebProfile(config, request.profile, {
      feature: 'A live session',
      profileOption: 'the profile argument',
    })
    if (!profile.web.baseUrl) {
      throw new Error(
        `Configure executionTargetProfiles.${profile.id}.web.baseUrl before opening a live session.`,
      )
    }
    const url = sameOriginUrl(profile.web.baseUrl, request.path)
    const extensions = await loadExtensions(
      options.extensionsPath,
      options.root,
    )
    // The browser lives as long as the session, not the open request.
    const controller = new AbortController()
    const browser = await openWebExplorationSession({
      options: profile.web,
      factory: extensions.webAutomationFactory,
      browserProviders: browserProviderRegistry(extensions, config),
      signal: controller.signal,
    })
    try {
      signal.throwIfAborted()
      await browser.automation.navigate(url, signal)
    } catch (error) {
      await browser.close()
      throw error
    }
    const id = `live-${crypto.randomUUID().slice(0, 8)}`
    const session: LiveSession = {
      id,
      idleTimeoutMs: request.idleTimeoutMs,
      expiresAt: new Date(Date.now() + request.maxDurationMs).toISOString(),
      browser,
      controller,
      queue: Promise.resolve(),
      totalTimer: setTimeout(
        () => void closeSession(session, 'time-limit'),
        request.maxDurationMs,
      ),
    }
    sessions.set(id, session)
    startIdleTimer(session)
    return {
      sessionId: id,
      profile: profile.id,
      url: redactBaseUrl(url),
      idleTimeoutMs: session.idleTimeoutMs,
      expiresAt: session.expiresAt,
    }
  }

  return {
    async open(request: LiveSessionOpenRequest, signal: AbortSignal) {
      if (sessions.size + opening >= maxOpenLiveSessions) {
        throw new Error(
          `${maxOpenLiveSessions} live sessions are already open. Close one with close_session first.`,
        )
      }
      opening += 1
      try {
        return await openSession(request, signal)
      } finally {
        opening -= 1
      }
    },

    observe(id: string, signal: AbortSignal) {
      return withSession(
        id,
        signal,
        async (automation, active): Promise<WebAccessibilitySnapshot> => {
          if (!automation.accessibilitySnapshot) {
            throw new Error(
              'The web automation of this profile cannot read an accessibility snapshot.',
            )
          }
          const snapshot = await automation.accessibilitySnapshot(active)
          return {
            ...snapshot,
            url: redactBaseUrl(snapshot.url) ?? snapshot.url,
          }
        },
      )
    },

    act(id: string, instruction: string, signal: AbortSignal) {
      refuseSecrets(instruction)
      return withSession(id, signal, async (automation, active) => {
        const [action] = await automation.observe(instruction, active)
        if (!action) {
          return {
            success: false,
            message: 'No element on the page matches the instruction.',
            modelCalls: 1,
            url: await location(automation),
          }
        }
        const result = await automation.act(action, active)
        return {
          success: result.success,
          action: action.description,
          message: result.message,
          modelCalls: 1,
          url: await location(automation),
        }
      })
    },

    locate(id: string, description: string, signal: AbortSignal) {
      refuseSecrets(description)
      return withSession(id, signal, async (automation, active) => {
        const actions = await automation.observe(description, active)
        return {
          modelCalls: 1,
          candidates: actions.slice(0, maxLocatedCandidates).map((action) => {
            const handle = observedHandleSchema.safeParse(action.handle)
            return {
              description: action.description,
              selector: handle.data?.selector,
              method: handle.data?.method,
            }
          }),
        }
      })
    },

    screenshot(id: string, fullPage: boolean, signal: AbortSignal) {
      return withSession(id, signal, async (automation) =>
        automation.screenshot({ format: 'png', fullPage }),
      )
    },

    async close(id: string) {
      await closeSession(sessionFor(id), 'closed')
      return { sessionId: id, closed: true }
    },

    /** Closes every open session; called when the server stops. */
    async closeAll(): Promise<void> {
      await Promise.all(
        [...sessions.values()].map((session) =>
          closeSession(session, 'server-exit'),
        ),
      )
    },
  }
}

export type LiveSessions = ReturnType<typeof createLiveSessions>
