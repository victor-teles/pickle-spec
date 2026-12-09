import type { SuiteHealthScenario } from '@pickle-spec/runner'
import type { StudioProject } from '../../server/contracts'
import { type StudioRoute, studioRouteHref } from '../studio/studio-route'
import type { SuiteHealthScenarioLink } from './suite-health-section'

/** Links a suite health Scenario to its Scenario view when the project still has it. */
export function suiteHealthScenarioLink(
  project: StudioProject,
  scenario: SuiteHealthScenario,
  navigate: (route: StudioRoute) => void,
): SuiteHealthScenarioLink | undefined {
  const specification = project.specifications.find(
    (candidate) => candidate.uri === scenario.specificationUri,
  )
  if (
    !specification?.scenarios.some(
      (candidate) => candidate.id === scenario.scenarioId,
    )
  ) {
    return undefined
  }
  const route = {
    kind: 'scenario',
    specificationId: specification.id,
    scenarioId: scenario.scenarioId,
  } as const
  return { href: studioRouteHref(route), onOpen: () => navigate(route) }
}
