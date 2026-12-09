import { apiRequestUrl } from '../api/api-step'
import { navigationTarget } from '../parsing/navigation-step'
import type {
  Scenario,
  ScenarioStep,
  Specification,
} from '../parsing/specification'
import {
  containsSecretHandle,
  isSecretName,
  secretBindingPrefix,
  secretHandle,
  sourceSecretPlacements,
  stepSecretHandleNames,
} from './secret-handles'
import { sessionOf, setupTagPrefix, sessionTagPrefix } from './session-tags'

const ignoreTag = '@ignore'
const checkAgain = 'and run pickle check again.'

export interface ValidateSessionsAndSecretsOptions {
  /** Keys of the `secrets` configuration map; omit to skip the declaration check. */
  declaredSecrets?: readonly string[]
}

interface SessionScenario {
  uri: string
  scenario: Scenario
}

interface SessionIndex {
  setups: Map<string, SessionScenario[]>
  dependents: Map<string, SessionScenario[]>
}

function scenarioLabel(scenario: Scenario): string {
  return `Scenario "${scenario.template?.name ?? scenario.name}"`
}

function stepLocation(uri: string, step: ScenarioStep): string {
  return step.source ? `${uri}:${step.source.line}` : uri
}

function addIndexed(
  index: Map<string, SessionScenario[]>,
  name: string,
  entry: SessionScenario,
): void {
  const entries = index.get(name) ?? []
  if (
    !entries.some(
      (existing) =>
        existing.uri === entry.uri &&
        existing.scenario.id === entry.scenario.id,
    )
  ) {
    entries.push(entry)
  }
  index.set(name, entries)
}

function stepHandleErrors(
  uri: string,
  step: ScenarioStep,
  declared: ReadonlySet<string> | undefined,
): string[] {
  const errors: string[] = []
  const location = stepLocation(uri, step)
  for (const name of stepSecretHandleNames(step)) {
    if (!isSecretName(name)) {
      errors.push(
        `Invalid Specification ${location}: secret handle "<secret:${name}>" is malformed. ` +
          `Use <secret:NAME> where NAME starts with a letter or underscore ${checkAgain}`,
      )
      continue
    }
    const handle = secretHandle(name)
    if (step.type === 'outcome') {
      errors.push(
        `Invalid Specification ${location}: ${handle} is used in an outcome step. ` +
          `Secret handles are allowed only in context and action steps; remove it ${checkAgain}`,
      )
    } else if (navigationTarget(step.text) !== undefined) {
      errors.push(
        `Invalid Specification ${location}: ${handle} is used in a navigation step. ` +
          `Secret handles cannot appear in URLs; remove it ${checkAgain}`,
      )
    } else if (apiRequestUrl(step)?.includes(handle)) {
      errors.push(
        `Invalid Specification ${location}: ${handle} is used in a request URL. ` +
          `Secret handles cannot appear in URLs; send it in a request header or body ${checkAgain}`,
      )
    }
    if (declared && !declared.has(name)) {
      errors.push(
        `Invalid Specification ${location}: ${handle} is not declared. ` +
          `Add secrets.${name} to the configuration (or store it in pickle studio → Settings → Credentials) ${checkAgain}`,
      )
    }
  }
  return errors
}

function outlineHandleErrors(uri: string, scenario: Scenario): string[] {
  const errors: string[] = []
  for (const binding of scenario.runtimeBindings ?? []) {
    if (binding.name.startsWith(secretBindingPrefix)) {
      errors.push(
        `Invalid Specification ${uri}: ${scenarioLabel(scenario)} has an Examples header "${binding.name}". ` +
          `Headers starting with "secret:" are reserved for secret handles; rename the column ${checkAgain}`,
      )
    }
    if (containsSecretHandle(binding.value)) {
      errors.push(
        `Invalid Specification ${uri}: ${scenarioLabel(scenario)} has a secret handle in an Examples cell. ` +
          `Secret handles are not allowed in Examples tables; reference <secret:NAME> in the step instead ${checkAgain}`,
      )
    }
  }
  return errors
}

function scenarioSecretErrors(
  uri: string,
  scenario: Scenario,
  declared: ReadonlySet<string> | undefined,
): string[] {
  const errors = (scenario.template?.steps ?? scenario.steps).flatMap((step) =>
    stepHandleErrors(uri, step, declared),
  )
  errors.push(...outlineHandleErrors(uri, scenario))
  if (containsSecretHandle(scenario.template?.name ?? scenario.name)) {
    errors.push(
      `Invalid Specification ${uri}: ${scenarioLabel(scenario)} has a secret handle in its name. ` +
        `Secret handles are allowed only in step text, data tables, and doc strings ${checkAgain}`,
    )
  }
  return errors
}

function scenarioSessionErrors(
  uri: string,
  scenario: Scenario,
  index: SessionIndex,
): string[] {
  const session = sessionOf(scenario.tags)
  if (session === undefined) return []
  if ('error' in session) {
    return [
      `Invalid Specification ${uri}: ${scenarioLabel(scenario)} ${session.error} ${checkAgain}`,
    ]
  }
  const entry = { uri, scenario }
  if (session.role === 'dependent') {
    addIndexed(index.dependents, session.name, entry)
    return []
  }
  addIndexed(index.setups, session.name, entry)
  if (scenario.template || scenario.examplesRowId !== undefined) {
    return [
      `Invalid Specification ${uri}: ${scenarioLabel(scenario)} is a Scenario Outline tagged ${setupTagPrefix}${session.name}. ` +
        `A setup Scenario must be a plain Scenario ${checkAgain}`,
    ]
  }
  return []
}

function specificationSourceErrors(specification: Specification): string[] {
  const uri = specification.source.uri
  return sourceSecretPlacements(specification).map(
    (placement) =>
      `Invalid Specification ${uri}:${placement.line}: ${placement.label} contains a secret handle. ` +
      `Secret handles are allowed only in step text, data tables, and doc strings ${checkAgain}`,
  )
}

function crossFileErrors(index: SessionIndex): string[] {
  const errors: string[] = []
  for (const [name, dependents] of index.dependents) {
    if ((index.setups.get(name) ?? []).length > 0) continue
    const files = [...new Set(dependents.map(({ uri }) => uri))].join(', ')
    errors.push(
      `Session "${name}" is reused by ${files} but no Scenario is tagged ${setupTagPrefix}${name}. ` +
        `Tag exactly one setup Scenario ${checkAgain}`,
    )
  }
  for (const [name, setups] of index.setups) {
    if (setups.length <= 1) continue
    const files = setups
      .map(({ uri, scenario }) => `${uri} (${scenarioLabel(scenario)})`)
      .join(', ')
    errors.push(
      `Session "${name}" has more than one setup Scenario: ${files}. ` +
        `Keep ${setupTagPrefix}${name} on exactly one Scenario ${checkAgain}`,
    )
  }
  return errors
}

interface IndexedSessions {
  index: SessionIndex
  errors: string[]
}

function indexSessions(
  specifications: readonly Specification[],
  declared?: ReadonlySet<string>,
): IndexedSessions {
  const index: SessionIndex = { setups: new Map(), dependents: new Map() }
  const errors: string[] = []
  for (const specification of specifications) {
    const uri = specification.source.uri
    errors.push(...specificationSourceErrors(specification))
    for (const scenario of specification.scenarios) {
      errors.push(...scenarioSessionErrors(uri, scenario, index))
      errors.push(...scenarioSecretErrors(uri, scenario, declared))
    }
  }
  return { index, errors }
}

/**
 * Validates setup and session tags across all Specifications and the
 * placement of secret handles. Returns one message per problem.
 */
export function validateSessionsAndSecrets(
  specifications: readonly Specification[],
  options: ValidateSessionsAndSecretsOptions = {},
): string[] {
  const declared = options.declaredSecrets
    ? new Set(options.declaredSecrets)
    : undefined
  const { index, errors } = indexSessions(specifications, declared)
  errors.push(...crossFileErrors(index))
  return [...new Set(errors)]
}

/** Reports setup Scenarios tagged @ignore while dependents still run. */
export function sessionWarnings(
  specifications: readonly Specification[],
): string[] {
  const { index } = indexSessions(specifications)
  const warnings: string[] = []
  for (const [name, setups] of index.setups) {
    const setup = setups[0]
    if (setups.length !== 1 || !setup) continue
    if (!setup.scenario.tags.includes(ignoreTag)) continue
    const activeDependents = (index.dependents.get(name) ?? []).filter(
      ({ scenario }) => !scenario.tags.includes(ignoreTag),
    )
    if (activeDependents.length === 0) continue
    warnings.push(
      `Setup Scenario "${setup.scenario.name}" for session "${name}" is tagged @ignore; ` +
        `${activeDependents.length} Scenario(s) tagged ${sessionTagPrefix}${name} will be skipped.`,
    )
  }
  return warnings
}

/** Lists the session names that have a setup Scenario. */
export function setupSessionNames(
  specifications: readonly Specification[],
): string[] {
  return [
    ...new Set(
      specifications.flatMap((specification) =>
        specification.scenarios.flatMap((scenario) =>
          scenario.session?.role === 'setup' ? [scenario.session.name] : [],
        ),
      ),
    ),
  ]
}
