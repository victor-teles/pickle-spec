import { resolve } from 'node:path'
import {
  readSpecificationDocument,
  type StructuredChild,
  type StructuredStep,
} from '@pickle-spec/spec'

/** Limits keep the request small and predictable on large projects. */
const maxTitles = 100
const maxSteps = 300

/**
 * Everything the built-in author sends to the model. Nothing else from the
 * project (configuration, `.env`, credentials, or other files) is included.
 */
export interface SpecificationAuthoringPayload {
  /** The user's request text from Studio. */
  request: string
  /** Gherkin dialect code from `language` in the project configuration. */
  language: string
  /** Origin and path of the web profile base URL, without credentials, query, or fragment. */
  baseUrl?: string
  /** Feature titles of existing Specifications. */
  titles: readonly string[]
  /** Distinct `Keyword text` step lines from existing Specifications. */
  steps: readonly string[]
  /** The Specification being changed, when the request edits one. */
  currentSource?: string
}

/** Removes credentials, query, and fragment from a base URL before it is sent. */
export function redactBaseUrl(baseUrl: string | undefined): string | undefined {
  if (!baseUrl) return undefined
  try {
    const url = new URL(baseUrl)
    return `${url.origin}${url.pathname === '/' ? '' : url.pathname}`
  } catch {
    return undefined
  }
}

function childSteps(child: StructuredChild): readonly StructuredStep[] {
  if (child.kind === 'rule') return child.children.flatMap(childSteps)
  return child.steps
}

/** Reads titles and step phrasing from the project's Specification files. */
export async function collectSpecificationVocabulary(input: {
  root: string
  globs: string | readonly string[]
  language: string
}): Promise<{ titles: string[]; steps: string[] }> {
  const titles = new Set<string>()
  const steps = new Set<string>()
  for (const pattern of [input.globs].flat()) {
    for await (const path of new Bun.Glob(pattern).scan({
      cwd: input.root,
      onlyFiles: true,
    })) {
      let document
      try {
        document = readSpecificationDocument({
          uri: path,
          source: await Bun.file(resolve(input.root, path)).text(),
          language: input.language,
        })
      } catch {
        // A Specification that does not parse contributes no vocabulary.
        continue
      }
      if (document.specification.name) titles.add(document.specification.name)
      for (const step of document.specification.children.flatMap(childSteps))
        steps.add(`${step.keyword.trim()} ${step.text}`)
    }
  }
  return {
    titles: [...titles].toSorted().slice(0, maxTitles),
    steps: [...steps].toSorted().slice(0, maxSteps),
  }
}

export const authoringSystemPrompt = [
  'You write Gherkin Specifications for Pickle Spec, a test runner that executes',
  'each Scenario against a web application.',
  'Return only the complete Gherkin source of one Feature file in the text field.',
  'Do not wrap it in Markdown code fences and do not add commentary.',
  'Write in the requested Gherkin language, using its keywords.',
  'Reuse the phrasing of existing steps when they describe the same behavior.',
  'Each Scenario must end with at least one Then step that checks an observable outcome.',
  'Do not add @pickle:id tags. Keep every existing tag, @pickle:id tag, and Specification state tag unchanged.',
  'When changing an existing Specification, keep every existing Then step and its arguments;',
  'add new assertions instead of removing or loosening existing ones.',
].join(' ')

function section(title: string, body: string): string {
  return `## ${title}\n${body}`
}

function list(values: readonly string[]): string {
  return values.length > 0
    ? values.map((value) => `- ${value}`).join('\n')
    : '(none)'
}

/** Renders the payload as the model instruction. */
export function authoringInstruction(
  payload: SpecificationAuthoringPayload,
): string {
  return [
    payload.currentSource
      ? 'Change the current Specification as requested and return the full updated source.'
      : 'Write a new Specification for the request.',
    section('Request', payload.request),
    section('Gherkin language', payload.language),
    section('Application base URL', payload.baseUrl ?? '(not configured)'),
    section('Existing Specification titles', list(payload.titles)),
    section('Existing step phrasing', list(payload.steps)),
    ...(payload.currentSource
      ? [section('Current Specification', payload.currentSource)]
      : []),
  ].join('\n\n')
}
