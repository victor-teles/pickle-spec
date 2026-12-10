import type {
  SessionStateDescription,
  SessionStateValue,
} from '@pickle-spec/runner'
import { z } from 'zod'

const webSessionCookieSchema = z.strictObject({
  name: z.string(),
  value: z.string(),
  domain: z.string(),
  path: z.string(),
  expires: z.number(),
  httpOnly: z.boolean(),
  secure: z.boolean(),
  sameSite: z.enum(['Strict', 'Lax', 'None']),
})

const webSessionOriginSchema = z.strictObject({
  origin: z.string(),
  localStorage: z.array(
    z.strictObject({ name: z.string(), value: z.string() }),
  ),
})

/**
 * Captured web session state: cookies and per-origin localStorage.
 * sessionStorage and IndexedDB are not captured.
 */
export const webSessionStateSchema = z.strictObject({
  version: z.literal(1),
  cookies: z.array(webSessionCookieSchema),
  origins: z.array(webSessionOriginSchema),
})

export type WebSessionState = z.infer<typeof webSessionStateSchema>
export type WebSessionCookie = z.infer<typeof webSessionCookieSchema>
export type WebSessionOrigin = z.infer<typeof webSessionOriginSchema>

export function parseWebSessionState(
  value: SessionStateValue,
): WebSessionState {
  const parsed = webSessionStateSchema.safeParse(value)
  if (!parsed.success) {
    throw new Error('Captured web session state has an unsupported shape')
  }
  return parsed.data
}

/**
 * Reports an empty session (no cookie, no stored item) and, when every
 * credential is a persistent cookie, the latest cookie expiry.
 */
export function describeWebSessionState(
  value: SessionStateValue,
): SessionStateDescription {
  const parsed = webSessionStateSchema.safeParse(value)
  if (!parsed.success) return { empty: true }
  const state = parsed.data
  const storedItems = state.origins.reduce(
    (count, origin) => count + origin.localStorage.length,
    0,
  )
  const empty = state.cookies.length === 0 && storedItems === 0
  const persistent = state.cookies.every((cookie) => cookie.expires > 0)
  if (empty || storedItems > 0 || !persistent) return { empty }
  return {
    empty,
    expiresAt:
      Math.max(...state.cookies.map((cookie) => cookie.expires)) * 1000,
  }
}

/**
 * Builds an init script that writes the stored localStorage items once per
 * tab when the page origin matches a captured origin.
 */
export function localStorageRestoreScript(
  origins: readonly WebSessionOrigin[],
): string {
  const entries = Object.fromEntries(
    origins
      .filter((origin) => origin.localStorage.length > 0)
      .map((origin) => [
        origin.origin,
        origin.localStorage.map(({ name, value }) => [name, value]),
      ]),
  )
  return `(() => {
  const stored = ${JSON.stringify(entries)};
  const items = stored[location.origin];
  if (!items) return;
  const marker = '__pickleSessionRestored';
  try {
    if (sessionStorage.getItem(marker)) return;
    for (const [name, value] of items) localStorage.setItem(name, value);
    sessionStorage.setItem(marker, '1');
  } catch {}
})()`
}
