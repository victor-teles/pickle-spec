import type {
  StudioLatestResults,
  StudioSpecification,
} from '../../server/contracts'
import type { ResultInspectionLocation } from '../runs/result/result-inspection'
import {
  cellKey,
  type MatrixCell,
  resultPriority,
} from '../runs/result/run-view'

type SpecificationResultCellsInput = {
  latest?: StudioLatestResults
  live?: readonly MatrixCell[]
  specification: StudioSpecification
}

/**
 * Last known result per Scenario and execution target profile. Results from
 * the live run replace stored results for the same Scenario and profile.
 */
export function specificationResultCells(
  input: SpecificationResultCellsInput,
): MatrixCell[] {
  const scenarioIds = new Set(
    input.specification.scenarios.map((scenario) => scenario.id),
  )
  const cells = new Map<string, MatrixCell>()
  for (const result of input.latest?.results ?? []) {
    if (result.specificationUri !== input.specification.uri) continue
    if (!scenarioIds.has(result.scenarioId)) continue
    const key = cellKey(result.scenarioId, result.profileId)
    if (cells.has(key)) continue
    const location: ResultInspectionLocation = {
      runId: result.runId,
      specificationUri: result.specificationUri,
      scenarioId: result.scenarioId,
      profileId: result.profileId,
      attempt: result.attempt,
    }
    if (result.examplesRowId) location.examplesRowId = result.examplesRowId
    cells.set(key, {
      scenarioId: result.scenarioId,
      scenarioName: result.scenarioName,
      profileId: result.profileId,
      state: result.state,
      location,
    })
  }
  for (const cell of input.live ?? []) {
    if (!scenarioIds.has(cell.scenarioId)) continue
    cells.set(cellKey(cell.scenarioId, cell.profileId), cell)
  }
  return [...cells.values()]
}

/** The state that most needs attention across a Scenario's profiles. */
export function worstScenarioState(
  cells: readonly MatrixCell[],
  scenarioId: string,
): MatrixCell['state'] | undefined {
  return cells
    .filter((cell) => cell.scenarioId === scenarioId)
    .map((cell) => cell.state)
    .toSorted((left, right) => resultPriority(left) - resultPriority(right))[0]
}
