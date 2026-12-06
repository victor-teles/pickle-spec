import { useCallback, useEffect, useState } from 'react'

const firstRunDismissedKey = 'pickle-spec:first-run-onboarding-dismissed'

/**
 * Whether the first-run guide is dismissed. Dismissal persists per browser;
 * `reopen` brings the guide back and asks it to take focus.
 */
export function useFirstRunGuide() {
  const [dismissed, setDismissed] = useState(false)
  const [focusRequest, setFocusRequest] = useState(0)

  useEffect(() => {
    try {
      setDismissed(
        globalThis.localStorage.getItem(firstRunDismissedKey) === 'true',
      )
    } catch {
      setDismissed(false)
    }
  }, [])

  const dismiss = useCallback(() => {
    setDismissed(true)
    try {
      globalThis.localStorage.setItem(firstRunDismissedKey, 'true')
    } catch {
      // The current session can still dismiss the guide when storage is unavailable.
    }
  }, [])

  const reopen = useCallback(() => {
    setDismissed(false)
    setFocusRequest((request) => request + 1)
    try {
      globalThis.localStorage.removeItem(firstRunDismissedKey)
    } catch {
      // The guide stays open for this session.
    }
  }, [])

  return { dismissed, dismiss, focusRequest, reopen }
}
