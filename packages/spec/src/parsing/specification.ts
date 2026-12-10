import {
  AstBuilder,
  compile,
  GherkinClassicTokenMatcher,
  Parser,
} from '@cucumber/gherkin'
import type {
  Examples,
  FeatureChild,
  GherkinDocument,
  Pickle,
  PickleStep,
  RuleChild,
  Step,
} from '@cucumber/messages'
import { IdGenerator, StepKeywordType } from '@cucumber/messages'
import {
  identityFromTags,
  resolveExamplesId,
  resolveExamplesRowId,
  resolveScenarioId,
  resolveSpecificationId,
  type SpecificationState,
} from '../identity/identity'
import { requiredValue } from '../required-value'
import {
  containsSecretHandle,
  recordSourceSecretPlacements,
  type SourceSecretPlacement,
  stepsSecretNames,
} from '../sessions/secret-handles'
import {
  isScenarioSession,
  type ScenarioSession,
  sessionOf,
} from '../sessions/session-tags'

export interface SpecificationSource {
  uri: string
  language: string
}

export interface ScenarioStep {
  keyword: string
  text: string
  type: 'context' | 'action' | 'outcome'
  source?: {
    line: number
    column: number
    excerpt: string
  }
  argument?: {
    dataTable?: string[][]
    docString?: string
  }
}

export interface ScenarioTemplate {
  name: string
  steps: ScenarioStep[]
  variableNames: string[]
}

export interface ScenarioVariableBinding {
  name: string
  value: string
}

export interface Scenario {
  name: string
  tags: string[]
  steps: ScenarioStep[]
  id?: string
  examplesId?: string
  examplesRowId?: string
  capabilityRequirements?: string[]
  template?: ScenarioTemplate
  runtimeBindings?: ScenarioVariableBinding[]
  /** Setup or dependent role from `@pickle:setup:` / `@pickle:session:` tags. */
  session?: ScenarioSession
  /** Names referenced as `<secret:NAME>` handles in the Scenario steps. */
  secretNames?: string[]
}

export interface Specification {
  name: string
  source: SpecificationSource
  tags: string[]
  scenarios: Scenario[]
  id?: string
  state?: SpecificationState
}

export interface ParseSpecificationInput {
  source: string
  uri: string
  language?: string
}

type OutlineRow = {
  header: string[]
  cells: string[]
  examplesTags: string[]
  examplesName: string
  scenarioName: string
}

const requiresTagPrefix = '@pickle:requires:'

type ScenarioStepType = ScenarioStep['type']

function capabilityRequirements(tags: readonly string[]): string[] | undefined {
  const required = [
    ...new Set(
      tags
        .filter((tag) => tag.startsWith(requiresTagPrefix))
        .map((tag) => tag.slice(requiresTagPrefix.length))
        .filter((value) => value.length > 0),
    ),
  ]
  return required.length > 0 ? required : undefined
}

function stepType(
  keywordType: StepKeywordType | undefined,
  previous: ScenarioStepType,
): ScenarioStepType {
  switch (keywordType) {
    case StepKeywordType.CONTEXT:
      return 'context'
    case StepKeywordType.ACTION:
      return 'action'
    case StepKeywordType.OUTCOME:
      return 'outcome'
    default:
      return previous
  }
}

function mapSourceArgument(step: Step): ScenarioStep['argument'] {
  if (step.dataTable) {
    return {
      dataTable: step.dataTable.rows.map((row) =>
        row.cells.map((cell) => cell.value),
      ),
    }
  }
  if (step.docString) return { docString: step.docString.content }
  return undefined
}

function addStepInfo(
  result: Map<string, ScenarioStep>,
  steps: readonly Step[],
  sourceLines: readonly string[],
): void {
  let previous: ScenarioStepType = 'context'
  for (const step of steps) {
    const line = step.location.line ?? 1
    previous = stepType(step.keywordType, previous)
    const argument = mapSourceArgument(step)
    result.set(step.id, {
      keyword: step.keyword.trim(),
      text: step.text,
      type: previous,
      source: {
        line,
        column: step.location.column ?? 1,
        excerpt:
          sourceLines[line - 1]?.trimEnd() ?? `${step.keyword}${step.text}`,
      },
      argument,
    })
  }
}

function addChildStepInfo(
  result: Map<string, ScenarioStep>,
  child: FeatureChild | RuleChild,
  sourceLines: readonly string[],
): void {
  if (child.background) addStepInfo(result, child.background.steps, sourceLines)
  if (child.scenario) addStepInfo(result, child.scenario.steps, sourceLines)
  if ('rule' in child && child.rule) {
    for (const ruleChild of child.rule.children) {
      addChildStepInfo(result, ruleChild, sourceLines)
    }
  }
}

function collectStepInfo(
  document: GherkinDocument,
  source: string,
): Map<string, ScenarioStep> {
  const result = new Map<string, ScenarioStep>()
  const sourceLines = source.split(/\r?\n/)
  for (const child of document.feature?.children ?? []) {
    addChildStepInfo(result, child, sourceLines)
  }
  return result
}

function mapArgument(step: PickleStep): ScenarioStep['argument'] {
  if (step.argument?.dataTable) {
    return {
      dataTable: step.argument.dataTable.rows.map((row) =>
        row.cells.map((cell) => cell.value),
      ),
    }
  }
  if (step.argument?.docString) {
    return { docString: step.argument.docString.content }
  }
  return undefined
}

function mapStep(
  step: PickleStep,
  infoByAstNodeId: ReadonlyMap<string, ScenarioStep>,
): ScenarioStep {
  const info = infoByAstNodeId.get(step.astNodeIds[0] ?? '')
  const argument = mapArgument(step)
  const mapped: ScenarioStep = {
    keyword: info?.keyword ?? '',
    text: step.text,
    type: info?.type ?? 'context',
  }
  if (info?.source) mapped.source = { ...info.source }
  if (argument) mapped.argument = argument
  return mapped
}

function templateStep(
  step: PickleStep,
  infoByAstNodeId: ReadonlyMap<string, ScenarioStep>,
): ScenarioStep {
  return (
    infoByAstNodeId.get(step.astNodeIds[0] ?? '') ??
    mapStep(step, infoByAstNodeId)
  )
}

function templateVariableNames(
  name: string,
  steps: readonly ScenarioStep[],
  header: readonly string[],
): string[] {
  const referenced = new Set<string>()
  const collect = (value: string) => {
    for (const match of value.matchAll(/<([^>]+)>/g))
      referenced.add(requiredValue(match[1]))
  }
  collect(name)
  for (const step of steps) {
    collect(step.text)
    for (const row of step.argument?.dataTable ?? []) {
      for (const cell of row) collect(cell)
    }
    if (step.argument?.docString) collect(step.argument.docString)
  }
  return header.filter((variable) => referenced.has(variable))
}

function outlineVariables(row: OutlineRow): ScenarioVariableBinding[] {
  const runtimeBindings: ScenarioVariableBinding[] = []
  for (const [index, name] of row.header.entries()) {
    runtimeBindings.push({ name, value: row.cells[index] ?? '' })
  }
  return runtimeBindings
}

export function parseSpecification(
  input: ParseSpecificationInput,
): Specification {
  const language = input.language ?? 'en'
  const newId = IdGenerator.incrementing()
  const parser = new Parser(
    new AstBuilder(newId),
    new GherkinClassicTokenMatcher(language),
  )
  const document = parser.parse(input.source)
  const feature = document.feature

  if (!feature) {
    throw new Error(`Specification "${input.uri}" does not contain a Feature`)
  }

  const infoByAstNodeId = collectStepInfo(document, input.source)
  const scenariosById = new Map<string, { tags: string[]; name: string }>()
  const rowsById = new Map<string, OutlineRow>()
  collectIdentityNodes(document, scenariosById, rowsById)
  const featureTags = feature.tags.map((tag) => tag.name)
  const featureIdentity = identityFromTags(featureTags)
  const context: ScenarioMappingContext = {
    uri: input.uri,
    specificationName: feature.name,
    infoByAstNodeId,
    scenariosById,
    rowsById,
  }
  const scenarios = compile(document, input.uri, newId).map((pickle) =>
    withSessionsAndSecrets(mapScenario(pickle, context)),
  )

  const specification: Specification = {
    name: feature.name,
    source: {
      uri: input.uri,
      language: feature.language,
    },
    tags: featureTags,
    scenarios,
    id: resolveSpecificationId(input.uri, feature.name, featureTags),
  }
  if (featureIdentity.state) specification.state = featureIdentity.state
  recordSourceSecretPlacements(specification, secretSourcePlacements(document))
  return specification
}

function withSessionsAndSecrets(scenario: Scenario): Scenario {
  const session = sessionOf(scenario.tags)
  if (isScenarioSession(session)) scenario.session = session
  const secretNames = stepsSecretNames(
    scenario.template?.steps ?? scenario.steps,
  )
  if (secretNames.length > 0) scenario.secretNames = secretNames
  return scenario
}

function namedPlacement(
  placements: SourceSecretPlacement[],
  label: string,
  node: { name: string; location: { line: number } },
): void {
  if (containsSecretHandle(node.name)) {
    placements.push({
      label: `${label} "${node.name}"`,
      line: node.location.line,
    })
  }
}

function examplesPlacements(
  placements: SourceSecretPlacement[],
  examples: Examples,
): void {
  namedPlacement(placements, 'Examples', examples)
  for (const cell of examples.tableHeader?.cells ?? []) {
    if (cell.value.startsWith('secret:') || containsSecretHandle(cell.value)) {
      placements.push({
        label: `Examples header "${cell.value}"`,
        line: cell.location.line,
      })
    }
  }
  for (const row of examples.tableBody) {
    for (const cell of row.cells) {
      if (containsSecretHandle(cell.value)) {
        placements.push({ label: 'Examples cell', line: cell.location.line })
      }
    }
  }
}

function childPlacements(
  placements: SourceSecretPlacement[],
  child: FeatureChild | RuleChild,
): void {
  if (child.scenario) {
    namedPlacement(placements, 'Scenario', child.scenario)
    for (const examples of child.scenario.examples) {
      examplesPlacements(placements, examples)
    }
  }
  if ('rule' in child && child.rule) {
    namedPlacement(placements, 'Rule', child.rule)
    for (const ruleChild of child.rule.children) {
      childPlacements(placements, ruleChild)
    }
  }
}

function secretSourcePlacements(
  document: GherkinDocument,
): SourceSecretPlacement[] {
  const placements: SourceSecretPlacement[] = []
  if (!document.feature) return placements
  namedPlacement(placements, 'Feature', document.feature)
  for (const child of document.feature.children) {
    childPlacements(placements, child)
  }
  return placements
}

interface ScenarioMappingContext {
  uri: string
  specificationName: string
  infoByAstNodeId: ReadonlyMap<string, ScenarioStep>
  scenariosById: ReadonlyMap<string, { tags: string[]; name: string }>
  rowsById: ReadonlyMap<string, OutlineRow>
}

function outlineTemplate(
  pickle: Pickle,
  row: OutlineRow | undefined,
  scenarioName: string,
  infoByAstNodeId: ReadonlyMap<string, ScenarioStep>,
): ScenarioTemplate | undefined {
  if (!row) return undefined
  const steps = pickle.steps.map((step) => templateStep(step, infoByAstNodeId))
  return {
    name: scenarioName,
    steps,
    variableNames: templateVariableNames(scenarioName, steps, row.header),
  }
}

function mapScenario(
  pickle: Pickle,
  context: ScenarioMappingContext,
): Scenario {
  const scenarioNode = context.scenariosById.get(pickle.astNodeIds[0] ?? '')
  const scenarioName = scenarioNode?.name ?? pickle.name
  const row = context.rowsById.get(pickle.astNodeIds[1] ?? '')
  const tags = pickle.tags.map(({ name }) => name)
  return {
    name: pickle.name,
    tags,
    steps: pickle.steps.map((step) => mapStep(step, context.infoByAstNodeId)),
    id: resolveScenarioId(
      context.uri,
      context.specificationName,
      scenarioName,
      scenarioNode?.tags ?? [],
    ),
    examplesId: row
      ? resolveExamplesId(
          context.uri,
          context.specificationName,
          row.scenarioName,
          row.examplesName,
          row.examplesTags,
        )
      : undefined,
    examplesRowId: row
      ? resolveExamplesRowId(
          context.uri,
          context.specificationName,
          row.scenarioName,
          row.examplesName,
          row.header,
          row.cells,
        )
      : undefined,
    template: outlineTemplate(
      pickle,
      row,
      scenarioName,
      context.infoByAstNodeId,
    ),
    runtimeBindings: row ? outlineVariables(row) : undefined,
    capabilityRequirements: capabilityRequirements(tags),
  }
}

function collectExamplesRows(
  scenarioName: string,
  examples: Examples,
  rowsById: Map<string, OutlineRow>,
): void {
  const header = examples.tableHeader?.cells.map((cell) => cell.value) ?? []
  const duplicate = header.find((name, index) => header.indexOf(name) !== index)
  if (duplicate) {
    throw new Error(
      `Scenario Outline Examples contain duplicate variable name "${duplicate}"`,
    )
  }
  const examplesTags = examples.tags.map((tag) => tag.name)
  for (const row of examples.tableBody) {
    rowsById.set(row.id, {
      header,
      cells: row.cells.map((cell) => cell.value),
      examplesTags,
      examplesName: examples.name,
      scenarioName,
    })
  }
}

function collectChildIdentity(
  child: FeatureChild | RuleChild,
  scenariosById: Map<string, { tags: string[]; name: string }>,
  rowsById: Map<string, OutlineRow>,
): void {
  if (child.scenario) {
    scenariosById.set(child.scenario.id, {
      tags: child.scenario.tags.map((tag) => tag.name),
      name: child.scenario.name,
    })
    for (const examples of child.scenario.examples) {
      collectExamplesRows(child.scenario.name, examples, rowsById)
    }
  }
  if ('rule' in child && child.rule) {
    for (const ruleChild of child.rule.children) {
      collectChildIdentity(ruleChild, scenariosById, rowsById)
    }
  }
}

function collectIdentityNodes(
  document: GherkinDocument,
  scenariosById: Map<string, { tags: string[]; name: string }>,
  rowsById: Map<string, OutlineRow>,
): void {
  for (const child of document.feature?.children ?? []) {
    collectChildIdentity(child, scenariosById, rowsById)
  }
}
