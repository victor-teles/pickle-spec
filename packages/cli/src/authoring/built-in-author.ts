import {
  ensureSpecificationState,
  parseSpecification,
  readSpecificationDocument,
  validateSpecificationMetadata,
} from '@pickle-spec/spec'
import { StudioAuthoringSetupError } from '@pickle-spec/studio'
import {
  browserModelApiKeyEnvNames,
  browserModelLabel,
  browserModelNeedsApiKey,
  browserProviderId,
  type BrowserOptions,
  type WebAuthoringModel,
} from '@pickle-spec/web'
import {
  defaultSpecificationGlob,
  type PickleConfig,
  webProfileOptions,
} from '../configuration/config'
import type { SpecificationAuthoringInput } from '../extensions/extensions'
import {
  authoringInstruction,
  authoringSystemPrompt,
  collectSpecificationVocabulary,
  redactBaseUrl,
  type SpecificationAuthoringPayload,
} from './authoring-payload'

const proposalUri = 'proposal.feature'

export interface BuiltInAuthorOptions {
  root: string
  /** Loads configuration with stored Studio credentials already resolved. */
  loadConfig: () => Promise<PickleConfig>
  /** Creates the model client for a web profile's browser options. */
  createModel: (browser: BrowserOptions) => WebAuthoringModel
}

interface AuthoringTarget {
  browser: BrowserOptions
  baseUrl?: string
}

/** Raised when a model response is not a Specification Studio can propose. */
export class SpecificationProposalError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SpecificationProposalError'
  }
}

function environmentKey(envNames: readonly string[]): string | undefined {
  for (const name of envNames) {
    const value = process.env[name]?.trim()
    if (value) return value
  }
  return undefined
}

function missingKeyMessage(profileId: string, browser: BrowserOptions): string {
  const modelName = browserModelLabel(browser)
  const envNames = browserModelApiKeyEnvNames(browser)
  const add = envNames[0]
    ? `Add ${envNames.join(' or ')} in Studio → Settings → Credentials, or set it in .env`
    : 'Add the provider API key in Studio → Settings → Credentials, or set web.browser.modelApiKey'
  return (
    `Propose Specification uses model "${modelName}" from execution target profile "${profileId}", ` +
    `which has no API key. ${add}, then try again. Run pickle doctor to check the setup.`
  )
}

function authoringBrowser(config: PickleConfig): AuthoringTarget {
  const profile = webProfileOptions(config)[0]
  if (!profile) {
    throw new StudioAuthoringSetupError(
      'Propose Specification uses the model of a web execution target profile, and this project has none. ' +
        'Add a web profile under executionTargetProfiles in pickle.config.jsonc, ' +
        'or provide authorSpecification in pickle.extensions.ts. Run pickle doctor to check the setup.',
    )
  }
  const configured = profile.web.browser ?? {}
  const browser = configured.model
    ? configured
    : { ...configured, modelName: browserModelLabel(configured) }
  const modelApiKey =
    browser.modelApiKey?.trim() ||
    environmentKey(browserModelApiKeyEnvNames(browser))
  if (
    !modelApiKey &&
    browserModelNeedsApiKey(browser) &&
    (browser.model !== undefined ||
      browserProviderId(browser) !== 'browserbase')
  ) {
    throw new StudioAuthoringSetupError(missingKeyMessage(profile.id, browser))
  }
  return {
    browser: { ...browser, modelApiKey },
    baseUrl: profile.web.baseUrl,
  }
}

/** Accepts plain Gherkin or Gherkin inside one Markdown code fence. */
export function gherkinFromModelText(text: string): string {
  const fenced = /```[\w-]*[ \t]*\r?\n([\s\S]*?)\r?\n```/.exec(text)
  const source = (fenced?.[1] ?? text).trim()
  return source ? `${source}\n` : ''
}

type OutcomeCount = { text: string; count: number }

function outcomeSteps(
  source: string,
  language: string,
): Map<string, OutcomeCount> {
  const counts = new Map<string, OutcomeCount>()
  const specification = parseSpecification({
    uri: proposalUri,
    source,
    language,
  })
  for (const scenario of specification.scenarios) {
    for (const step of scenario.steps) {
      if (step.type !== 'outcome') continue
      const key = JSON.stringify([step.text, step.argument ?? null])
      const entry = counts.get(key) ?? { text: step.text, count: 0 }
      counts.set(key, { ...entry, count: entry.count + 1 })
    }
  }
  return counts
}

function removedAssertions(
  currentSource: string,
  proposed: string,
  language: string,
): string[] {
  let current: Map<string, OutcomeCount>
  try {
    current = outcomeSteps(currentSource, language)
  } catch {
    // An unsaved buffer that does not parse has no assertions to protect.
    return []
  }
  const next = outcomeSteps(proposed, language)
  const removed: string[] = []
  for (const [key, { text, count }] of current) {
    if ((next.get(key)?.count ?? 0) < count) removed.push(text)
  }
  return removed
}

/**
 * Applies the same parsing and metadata validation as `pickle check` to the
 * proposal Studio would write, and rejects proposals that drop assertions.
 */
export function validateProposal(input: {
  source: string
  currentSource?: string
  language: string
}): void {
  if (!input.source.trim()) {
    throw new SpecificationProposalError(
      'The model returned no Gherkin. Nothing was proposed; rephrase the request and try again.',
    )
  }
  try {
    readSpecificationDocument({
      uri: proposalUri,
      source: input.source,
      language: input.language,
    })
    parseSpecification({
      uri: proposalUri,
      source: input.source,
      language: input.language,
    })
    const checked = input.currentSource
      ? input.source
      : ensureSpecificationState(input.source, 'draft', input.language)
    validateSpecificationMetadata(
      [{ uri: proposalUri, source: checked }],
      input.language,
    )
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new SpecificationProposalError(
      `The model returned Gherkin that does not pass pickle check, so nothing was proposed: ${reason}`,
    )
  }
  if (!input.currentSource) return
  const removed = removedAssertions(
    input.currentSource,
    input.source,
    input.language,
  )
  if (removed.length === 0) return
  throw new SpecificationProposalError(
    'The proposal removes or rewrites existing assertions, so nothing was proposed: ' +
      `${removed.map((text) => `"${text}"`).join(', ')}. ` +
      'Built-in authoring never weakens assertions; edit those Then steps in the editor if the change is intended.',
  )
}

/**
 * Default `authorSpecification` used when `pickle.extensions.ts` provides
 * none. It calls the first web execution target profile's model.
 */
export function createBuiltInSpecificationAuthor(
  options: BuiltInAuthorOptions,
): (input: SpecificationAuthoringInput) => Promise<{ source: string }> {
  return async (input) => {
    const config = await options.loadConfig()
    const { browser, baseUrl } = authoringBrowser(config)
    const language = config.language ?? 'en'
    const vocabulary = await collectSpecificationVocabulary({
      root: options.root,
      globs: config.specifications ?? defaultSpecificationGlob,
      language,
    })
    const payload: SpecificationAuthoringPayload = {
      request: input.prompt,
      language,
      baseUrl: redactBaseUrl(baseUrl),
      titles: vocabulary.titles,
      steps: vocabulary.steps,
      currentSource: input.currentSource,
    }
    const text = await options.createModel(browser).generate({
      systemPrompt: authoringSystemPrompt,
      instruction: authoringInstruction(payload),
    })
    const source = gherkinFromModelText(text)
    validateProposal({ source, currentSource: input.currentSource, language })
    return { source }
  }
}
