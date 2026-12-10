import type { Specification } from '../parsing/specification'
import type { ScenarioSelection } from '../selection/selection'

type SessionSelection = ScenarioSelection

const ignoreTag = '@ignore'

function selectionKey(selection: SessionSelection): string {
  return [
    selection.specification.source.uri,
    selection.scenario.id ?? selection.scenario.name,
    selection.scenario.examplesRowId ?? '',
  ].join('\0')
}

export function isSetupSelection(selection: SessionSelection): boolean {
  return selection.scenario.session?.role === 'setup'
}

/** Session names needed by the selected, non-ignored dependent Scenarios. */
export function requiredSessionNames(
  selections: readonly SessionSelection[],
): Set<string> {
  return new Set(
    selections.flatMap(({ scenario }) =>
      scenario.session?.role === 'dependent' &&
      !scenario.tags.includes(ignoreTag)
        ? [scenario.session.name]
        : [],
    ),
  )
}

/** Finds the setup Scenario for each session name in the unfiltered Specifications. */
export function setupSelectionsFor(
  names: ReadonlySet<string>,
  allSpecifications: readonly Specification[],
): SessionSelection[] {
  return [...allSpecifications]
    .toSorted((left, right) => left.source.uri.localeCompare(right.source.uri))
    .flatMap((specification) =>
      specification.scenarios.flatMap((scenario) =>
        scenario.session?.role === 'setup' && names.has(scenario.session.name)
          ? [{ specification, scenario }]
          : [],
      ),
    )
}

/**
 * Adds the setup Scenario of every session that a selected dependent reuses,
 * looked up in the unfiltered Specifications, and places every setup before
 * the other selections in path order.
 */
export function withRequiredSetups(
  selections: readonly SessionSelection[],
  allSpecifications: readonly Specification[],
): SessionSelection[] {
  const explicitSetups = selections.filter(isSetupSelection)
  const others = selections.filter((selection) => !isSetupSelection(selection))
  const required = setupSelectionsFor(
    requiredSessionNames(selections),
    allSpecifications,
  )
  const setups = new Map<string, SessionSelection>()
  for (const setup of [...required, ...explicitSetups]) {
    const key = selectionKey(setup)
    if (!setups.has(key)) setups.set(key, setup)
  }
  const orderedSetups = [...setups.values()].toSorted((left, right) =>
    left.specification.source.uri.localeCompare(right.specification.source.uri),
  )
  return [...orderedSetups, ...others]
}
