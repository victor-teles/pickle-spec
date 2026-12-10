import { randomUUID } from 'node:crypto'
import { basename, resolve } from 'node:path'
import { defaultModelName, modelApiKeyEnvNames } from '@pickle-spec/web'
import prompts from 'prompts'
import { z } from 'zod'
import { type AgentClient, initializeAgentFiles } from '../agents/agent-setup'
import { type CiProvider, initializeCiWorkflow } from './ci-workflow'
import {
  assertNoUnsupportedConfigFile,
  resolveConfigFile,
  defaultExtensionsFile,
  defaultSpecificationGlob,
} from './config'
import { writeNewFile } from './new-file'

export const initAdapters = ['web', 'custom'] as const
export type InitAdapter = (typeof initAdapters)[number]

export interface InitializeProjectOptions {
  cwd?: string
  yes?: boolean
  url?: string
  model?: string
  adapter?: InitAdapter
  /** Also writes a CI workflow; on an initialized project only the workflow is written. */
  ci?: CiProvider
  /** Also writes the agent skill and MCP config; on an initialized project only those are written. */
  agent?: AgentClient
  report?: (message: string) => void
  /** Reads the application page used to write the first assertion. */
  fetchPage?: (url: string) => Promise<string | undefined>
}

interface DevServer {
  command: string
  port: number
}

interface ProjectAnswers {
  url: string
  model: string
  server?: DevServer
  projectId: string
}

const packageManifestSchema = z.object({
  scripts: z.record(z.string(), z.string()).optional(),
})

const exampleSpecificationPath = 'features/example.feature'
const defaultApplicationPort = 3000
const pageFetchTimeoutMs = 3000

const modelChoices = [
  { title: 'Anthropic Claude', value: defaultModelName },
  { title: 'Google Gemini', value: 'google/gemini-3.6-flash' },
] as const

const frameworkPorts: readonly (readonly [RegExp, number])[] = [
  [/\bvite\b|svelte-kit/, 5173],
  [/\bastro\b/, 4321],
  [/\bng serve\b/, 4200],
  [/\b(next|nuxt|remix|react-scripts)\b/, 3000],
]

const customExtensions = `// Add execution-target integrations here. Importing this file must not start resources.
export default {
  adapter: {
    async openSession() {
      throw new Error('Configure an execution target in pickle.extensions.ts before running scenarios')
    },
  },
}
`

function scriptPort(script: string): number | undefined {
  const explicit = /(?:--port[= ]|-p |PORT=)(\d{2,5})\b/.exec(script)?.[1]
  if (explicit) return Number(explicit)
  return frameworkPorts.find(([pattern]) => pattern.test(script))?.[1]
}

async function packageRunner(cwd: string): Promise<string> {
  const lockfiles = [
    ['bun.lock', 'bun run'],
    ['bun.lockb', 'bun run'],
    ['pnpm-lock.yaml', 'pnpm run'],
    ['yarn.lock', 'yarn'],
  ] as const
  for (const [lockfile, runner] of lockfiles) {
    if (await Bun.file(resolve(cwd, lockfile)).exists()) return runner
  }
  return 'npm run'
}

/** Detects the application's dev server from package.json scripts. */
async function detectDevServer(cwd: string): Promise<DevServer | undefined> {
  const manifestFile = Bun.file(resolve(cwd, 'package.json'))
  if (!(await manifestFile.exists())) return undefined
  let manifest: z.infer<typeof packageManifestSchema>
  try {
    manifest = packageManifestSchema.parse(await manifestFile.json())
  } catch {
    return undefined
  }
  for (const name of ['dev', 'start'] as const) {
    const script = manifest.scripts?.[name]
    if (!script) continue
    return {
      command: `${await packageRunner(cwd)} ${name}`,
      port: scriptPort(script) ?? defaultApplicationPort,
    }
  }
  return undefined
}

/** Picks the model whose provider key is already present in the environment. */
function detectedModel(): string {
  const available = modelChoices.find(({ value }) =>
    modelApiKeyEnvNames(value).some((name) => process.env[name]?.trim()),
  )
  return available?.value ?? defaultModelName
}

function localUrl(port: number): string {
  return `http://localhost:${port}`
}

/**
 * A new, unique Execution cache identity: the folder name plus random hex, so
 * two applications never share entries unless someone copies the id.
 */
export function generatedProjectId(cwd: string): string {
  const name = basename(cwd)
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  return `${name || 'project'}-${randomUUID().slice(0, 8)}`
}

async function promptForAnswers(
  defaults: ProjectAnswers,
  detectedServer: DevServer | undefined,
): Promise<ProjectAnswers> {
  let cancelled = false
  const answers = await prompts(
    [
      {
        type: 'text',
        name: 'url',
        message: 'Application URL to test',
        initial: defaults.url,
        validate: (value: string) =>
          URL.canParse(value) ||
          'Enter a full URL, such as http://localhost:3000',
      },
      {
        type: 'select',
        name: 'model',
        message: 'Model provider for Adaptive execution',
        choices: modelChoices.map((choice) => ({ ...choice })),
        initial: Math.max(
          0,
          modelChoices.findIndex(({ value }) => value === defaults.model),
        ),
      },
      {
        type: detectedServer ? 'confirm' : null,
        name: 'startServer',
        message: `Start "${detectedServer?.command}" before each run when the app is not already running?`,
        initial: true,
      },
    ],
    {
      onCancel: () => {
        cancelled = true
      },
    },
  )
  if (cancelled)
    throw new Error('pickle init was cancelled; no files were changed')
  return {
    ...defaults,
    url: answers.url,
    model: answers.model,
    server: answers.startServer ? detectedServer : undefined,
  }
}

async function projectAnswers(
  cwd: string,
  options: InitializeProjectOptions,
): Promise<ProjectAnswers> {
  const detectedServer = await detectDevServer(cwd)
  const defaults: ProjectAnswers = {
    url:
      options.url ?? localUrl(detectedServer?.port ?? defaultApplicationPort),
    model: options.model ?? detectedModel(),
    server: options.url ? undefined : detectedServer,
    projectId: generatedProjectId(cwd),
  }
  const interactive =
    !options.yes && !options.url && process.stdin.isTTY && process.stdout.isTTY
  if (!interactive) return defaults
  return promptForAnswers(defaults, detectedServer)
}

/** A single-quoted TypeScript string literal. */
function quoted(value: string): string {
  return `'${value.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`
}

function configurationModule(body: string): string {
  return `import type { PickleConfig } from '@pickle-spec/cli'

// Pickle Spec project configuration.
export default {
  schemaVersion: 1,
  specifications: ${quoted(defaultSpecificationGlob)},${body}
} satisfies PickleConfig
`
}

function serverConfiguration(answers: ProjectAnswers): string {
  if (!answers.server) return ''
  return `
  // Starts the application when it is not already running at the URL.
  server: {
    command: ${quoted(answers.server.command)},
    url: ${quoted(answers.url)},
    reuseExisting: true,
  },`
}

function projectIdConfiguration(projectId: string): string {
  return `
  // Identifies this application's Execution cache. Checkouts and CI runs with
  // the same id replay entries from .pickle/cache; keep it unique per app.
  projectId: ${quoted(projectId)},`
}

function webConfiguration(answers: ProjectAnswers): string {
  return configurationModule(`${projectIdConfiguration(answers.projectId)}${serverConfiguration(answers)}
  executionTargetProfiles: {
    web: {
      adapter: 'web',
      web: {
        baseUrl: ${quoted(answers.url)},
        browser: {
          modelName: ${quoted(answers.model)},
        },
      },
    },
  },`)
}

function customConfiguration(projectId: string): string {
  return configurationModule(`${projectIdConfiguration(projectId)}
  executionTargetProfiles: {
    custom: { adapter: 'custom' },
  },`)
}

function decodeHtmlText(value: string): string {
  return value
    .replaceAll(/<[^>]+>/g, '')
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll(/\s+/g, ' ')
    .trim()
}

/** Chooses text the page visibly shows, preferring the first heading. */
function visiblePageText(html: string): string | undefined {
  for (const pattern of [
    /<h1\b[^>]*>([\s\S]*?)<\/h1>/i,
    /<title\b[^>]*>([\s\S]*?)<\/title>/i,
  ]) {
    const match = pattern.exec(html)?.[1]
    const text = match ? decodeHtmlText(match) : ''
    if (text && text.length <= 120 && !text.includes('"')) return text
  }
  return undefined
}

async function fetchPageHtml(url: string): Promise<string | undefined> {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(pageFetchTimeoutMs),
    })
    if (!response.ok) return undefined
    return await response.text()
  } catch {
    return undefined
  }
}

function exampleSpecification(pageText: string | undefined): string {
  const assertion = pageText
    ? `    Then "${pageText}" should be visible`
    : '    # Replace the quoted text with something your home page always shows.\n' +
      '    Then "Welcome" should be visible'
  return `@pickle:state:active
Feature: Home page

  Scenario: Visitor opens the home page
    Given I am on the home page
${assertion}
`
}

async function hasSpecifications(cwd: string): Promise<boolean> {
  const paths = new Bun.Glob(defaultSpecificationGlob).scan({
    cwd,
    onlyFiles: true,
  })
  const first = await paths[Symbol.asyncIterator]().next()
  return !first.done
}

async function ignoreEnvironmentFile(
  cwd: string,
  report: (message: string) => void,
): Promise<void> {
  const file = Bun.file(resolve(cwd, '.gitignore'))
  const current = (await file.exists()) ? await file.text() : ''
  if (current.split(/\r?\n/).some((line) => line.trim() === '.env')) return
  const separator = current === '' || current.endsWith('\n') ? '' : '\n'
  await Bun.write(file, `${current}${separator}.env\n`)
  report(current ? 'Updated .gitignore: ignore .env' : 'Created .gitignore')
}

async function initializeWebProject(
  cwd: string,
  options: InitializeProjectOptions,
  report: (message: string) => void,
): Promise<string[]> {
  const answers = await projectAnswers(cwd, options)
  const nextSteps: string[] = []
  const envNames = modelApiKeyEnvNames(answers.model)
  await writeNewFile(
    cwd,
    await resolveConfigFile(cwd),
    webConfiguration(answers),
    report,
  )
  if (await hasSpecifications(cwd)) {
    report(`Skipped ${exampleSpecificationPath}: Specifications already exist`)
  } else {
    const pageText = visiblePageText(
      (await (options.fetchPage ?? fetchPageHtml)(answers.url)) ?? '',
    )
    await writeNewFile(
      cwd,
      exampleSpecificationPath,
      exampleSpecification(pageText),
      report,
    )
    if (!pageText) {
      nextSteps.push(
        `Edit ${exampleSpecificationPath}: ${answers.url} was not reachable, so replace "Welcome" with text your page shows.`,
      )
    }
  }
  const envName = envNames[0]
  if (envName) {
    await writeNewFile(cwd, '.env.example', `${envName}=\n`, report)
    await ignoreEnvironmentFile(cwd, report)
    if (!envNames.some((name) => process.env[name]?.trim())) {
      nextSteps.push(`Add ${envName}=<your key> to .env`)
    }
  }
  return nextSteps
}

async function initializeCustomProject(
  cwd: string,
  report: (message: string) => void,
): Promise<string[]> {
  await writeNewFile(
    cwd,
    await resolveConfigFile(cwd),
    customConfiguration(generatedProjectId(cwd)),
    report,
  )
  await writeNewFile(cwd, defaultExtensionsFile, customExtensions, report)
  return [`Implement the adapter in ${defaultExtensionsFile}`]
}

function reportSteps(
  report: (message: string) => void,
  heading: string,
  steps: readonly string[],
): void {
  report('')
  report(heading)
  steps.forEach((step, index) => report(`  ${index + 1}. ${step}`))
}

/** Creates a runnable project: configuration, a first Specification, and key setup. */
export async function initializeProject(
  options: InitializeProjectOptions = {},
): Promise<void> {
  const cwd = resolve(options.cwd ?? process.cwd())
  const report = options.report ?? console.log
  await assertNoUnsupportedConfigFile(cwd)
  const initialized =
    (options.ci !== undefined || options.agent !== undefined) &&
    (await Bun.file(resolve(cwd, await resolveConfigFile(cwd))).exists())
  if (!initialized) {
    const nextSteps =
      options.adapter === 'custom'
        ? await initializeCustomProject(cwd, report)
        : await initializeWebProject(cwd, options, report)
    reportSteps(report, 'Next:', [...nextSteps, 'pickle run', 'pickle studio'])
  }
  if (options.ci) {
    reportSteps(
      report,
      'CI:',
      await initializeCiWorkflow(cwd, report, options.ci),
    )
  }
  if (options.agent) {
    reportSteps(
      report,
      'Agent:',
      await initializeAgentFiles(cwd, report, options.agent),
    )
  }
}
