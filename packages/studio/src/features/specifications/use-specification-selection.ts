import {
  type Dispatch,
  type SetStateAction,
  useEffect,
  useRef,
  useState,
} from 'react'
import type {
  StudioScenario,
  StudioSpecification,
} from '../../server/contracts'
import type { CurrentScenario } from '../studio/command-palette'
import type { StudioRoute } from '../studio/studio-route'

type UseSpecificationSelectionOptions = {
  navigate: (route: StudioRoute, replace?: boolean) => void
  route: StudioRoute
  specifications: readonly StudioSpecification[]
}

export type MissingSpecificationSelection =
  | { kind: 'specification'; specificationId: string }
  | {
      kind: 'scenario'
      specificationId: string
      scenarioId: string
    }

type ResolvedSpecificationSelection = {
  selected?: StudioSpecification
  currentScenario?: StudioScenario
  missing?: MissingSpecificationSelection
}

type SelectionFocus =
  | { kind: 'scenario'; request: number; scenarioId: string }
  | { kind: 'specification'; request: number }

interface SelectionActionsInput {
  options: UseSpecificationSelectionOptions
  resolved: ResolvedSpecificationSelection
  setFocus: Dispatch<SetStateAction<SelectionFocus | undefined>>
}

function specificationSelectionActions(input: SelectionActionsInput) {
  const { options, resolved, setFocus } = input
  return {
    selectSpecification(specificationId: string) {
      options.navigate({ kind: 'specification', specificationId })
      setFocus(undefined)
    },
    jumpToSpecification(
      specification: StudioSpecification,
      scenario?: StudioScenario,
    ) {
      options.navigate(
        scenario
          ? {
              kind: 'scenario',
              specificationId: specification.id,
              scenarioId: scenario.id,
            }
          : { kind: 'specification', specificationId: specification.id },
      )
      setFocus((current) =>
        scenario
          ? {
              kind: 'scenario',
              request: (current?.request ?? 0) + 1,
              scenarioId: scenario.id,
            }
          : {
              kind: 'specification',
              request: (current?.request ?? 0) + 1,
            },
      )
    },
    selectScenario(scenario: StudioScenario) {
      if (!resolved.selected) return
      options.navigate({
        kind: 'scenario',
        specificationId: resolved.selected.id,
        scenarioId: scenario.id,
      })
    },
    selectCreatedSpecification(
      specifications: readonly StudioSpecification[],
      uri: string,
    ) {
      const created = specifications.find((item) => item.uri === uri)
      if (created) {
        options.navigate({
          kind: 'specification',
          specificationId: created.id,
        })
      }
    },
  }
}

export function resolveSpecificationSelection(
  route: StudioRoute,
  specifications: readonly StudioSpecification[],
): ResolvedSpecificationSelection {
  if (route.kind === 'specifications') return { selected: specifications[0] }
  if (
    route.kind !== 'specification' &&
    route.kind !== 'specification-edit' &&
    route.kind !== 'scenario'
  ) {
    return {}
  }

  const selected = specifications.find(
    (specification) => specification.id === route.specificationId,
  )
  if (!selected) {
    return {
      missing: {
        kind: 'specification',
        specificationId: route.specificationId,
      },
    }
  }
  if (route.kind !== 'scenario') return { selected }

  const currentScenario = selected.scenarios.find(
    (scenario) => scenario.id === route.scenarioId,
  )
  return currentScenario
    ? { selected, currentScenario }
    : {
        selected,
        missing: {
          kind: 'scenario',
          specificationId: route.specificationId,
          scenarioId: route.scenarioId,
        },
      }
}

export function useSpecificationSelection(
  options: UseSpecificationSelectionOptions,
) {
  const [focus, setFocus] = useState<SelectionFocus>()
  const headingRef = useRef<HTMLHeadingElement>(null)
  const resolved = resolveSpecificationSelection(
    options.route,
    options.specifications,
  )
  const currentScenarioContext: CurrentScenario | undefined =
    resolved.selected && resolved.currentScenario
      ? {
          specification: resolved.selected,
          scenario: resolved.currentScenario,
        }
      : undefined

  useEffect(() => {
    if (focus?.kind !== 'specification') return
    headingRef.current?.focus()
  }, [focus])

  const actions = specificationSelectionActions({ options, resolved, setFocus })

  return {
    currentScenarioContext,
    focus,
    headingRef,
    jumpToSpecification: (
      ...args: Parameters<typeof actions.jumpToSpecification>
    ) => actions.jumpToSpecification(...args),
    missing: resolved.missing,
    selectCreatedSpecification: (
      ...args: Parameters<typeof actions.selectCreatedSpecification>
    ) => actions.selectCreatedSpecification(...args),
    selected: resolved.selected,
    selectScenario: (...args: Parameters<typeof actions.selectScenario>) =>
      actions.selectScenario(...args),
    selectSpecification: (
      ...args: Parameters<typeof actions.selectSpecification>
    ) => actions.selectSpecification(...args),
  }
}
