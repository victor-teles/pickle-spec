import { useCallback, useEffect, useRef, useState } from 'react'
import {
  parseStudioRoute,
  type StudioRoute,
  studioRouteHref,
} from './studio-route'

export const studioAreas = ['Specifications', 'Runs', 'Settings'] as const

export type StudioArea = (typeof studioAreas)[number]

export type StudioView = StudioArea | 'NotFound'

/** Returns true when it takes over navigation; it calls `proceed` later. */
export type NavigationGuard = (proceed: () => void) => boolean

function currentStudioRoute(): StudioRoute {
  return parseStudioRoute(
    typeof location === 'undefined' ? 'http://studio.local/' : location.href,
  )
}

export function viewForRoute(route: StudioRoute): StudioView {
  if (route.kind === 'not-found') return 'NotFound'
  if (route.kind === 'settings') return 'Settings'
  return route.kind === 'runs' ||
    route.kind === 'run' ||
    route.kind === 'result' ||
    route.kind === 'artifact'
    ? 'Runs'
    : 'Specifications'
}

function routeForArea(
  area: StudioArea,
): Exclude<StudioRoute, { kind: 'not-found' }> {
  if (area === 'Runs') return { kind: 'runs', filters: {} }
  if (area === 'Settings') return { kind: 'settings' }
  return { kind: 'specifications' }
}

export function useStudioNavigation() {
  const [route, setRoute] = useState(currentStudioRoute)
  const routeRef = useRef(route)
  routeRef.current = route
  const guardRef = useRef<NavigationGuard | null>(null)

  const commit = useCallback((next: StudioRoute, replace: boolean) => {
    if (next.kind === 'not-found') return
    const href = studioRouteHref(next)
    if (replace) history.replaceState(null, '', href)
    else history.pushState(null, '', href)
    setRoute(next)
  }, [])

  const navigate = useCallback(
    (next: StudioRoute, replace = false) => {
      const proceed = () => commit(next, replace)
      if (guardRef.current?.(proceed)) return
      proceed()
    },
    [commit],
  )

  const showArea = useCallback(
    (area: StudioArea, replace = false) =>
      navigate(routeForArea(area), replace),
    [navigate],
  )

  const setNavigationGuard = useCallback((next: NavigationGuard | null) => {
    guardRef.current = next
  }, [])

  useEffect(() => {
    const initialStudioRoute = currentStudioRoute()
    if (
      initialStudioRoute.kind !== 'not-found' &&
      new URLSearchParams(location.search).has('token')
    ) {
      history.replaceState(null, '', studioRouteHref(initialStudioRoute))
    }
    function restoreLocation() {
      const next = parseStudioRoute(location.href)
      const previous = routeRef.current
      const proceed = () => {
        if (next.kind !== 'not-found') {
          history.replaceState(null, '', studioRouteHref(next))
        }
        setRoute(next)
      }
      if (previous.kind !== 'not-found' && guardRef.current?.(proceed)) {
        history.pushState(null, '', studioRouteHref(previous))
        return
      }
      proceed()
    }
    addEventListener('popstate', restoreLocation)
    return () => removeEventListener('popstate', restoreLocation)
  }, [])

  const view = viewForRoute(route)
  const area: StudioArea = view === 'NotFound' ? 'Specifications' : view

  return { area, navigate, route, setNavigationGuard, showArea, view }
}
