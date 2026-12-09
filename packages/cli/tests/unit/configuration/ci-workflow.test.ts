import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { z } from 'zod'
import { initializeProject } from '../../../src/configuration/project-init'

const directories: string[] = []
const workflowPath = '.github/workflows/pickle.yml'

const stepSchema = z.object({
  id: z.string().optional(),
  name: z.string().optional(),
  uses: z.string().optional(),
  run: z.string().optional(),
  if: z.string().optional(),
  with: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
    .optional(),
})

const workflowSchema = z.object({
  name: z.string(),
  on: z.object({
    pull_request: z.null(),
    push: z.object({ branches: z.array(z.string()) }),
    workflow_dispatch: z.object({
      inputs: z.object({
        adaptive: z.object({
          type: z.literal('boolean'),
          default: z.literal(false),
        }),
      }),
    }),
  }),
  permissions: z.object({ contents: z.literal('read') }),
  jobs: z.object({
    specifications: z.object({
      'runs-on': z.string(),
      env: z.record(z.string(), z.string()),
      steps: z.array(stepSchema),
    }),
  }),
})

type Workflow = z.infer<typeof workflowSchema>
type WorkflowStep = z.infer<typeof stepSchema>

afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

async function projectDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'pickle-init-ci-'))
  directories.push(directory)
  return directory
}

async function initialize(
  cwd: string,
  options: Parameters<typeof initializeProject>[0] = {},
): Promise<string[]> {
  const messages: string[] = []
  await initializeProject({
    cwd,
    yes: true,
    model: 'anthropic/claude-sonnet-4-6',
    fetchPage: async () => '',
    ci: 'github',
    report: (message) => messages.push(message),
    ...options,
  })
  return messages
}

async function readWorkflow(cwd: string): Promise<Workflow> {
  const source = await Bun.file(join(cwd, workflowPath)).text()
  return workflowSchema.parse(Bun.YAML.parse(source))
}

function step(workflow: Workflow, name: string): WorkflowStep {
  const found = workflow.jobs.specifications.steps.find(
    (candidate) => candidate.name === name,
  )
  if (!found) throw new Error(`Missing workflow step ${name}`)
  return found
}

test('initializes a project and writes a cache-only GitHub workflow', async () => {
  const cwd = await projectDirectory()
  await Bun.write(join(cwd, 'bun.lock'), '')

  const messages = await initialize(cwd)

  expect(messages).toContain('Created pickle.config.jsonc')
  expect(messages).toContain(`Created ${workflowPath}`)
  const workflow = await readWorkflow(cwd)
  const job = workflow.jobs.specifications
  expect(job['runs-on']).toBe('ubuntu-latest')
  expect(job.env.ANTHROPIC_API_KEY).toBe('${{ secrets.ANTHROPIC_API_KEY }}')
  expect(job.steps.map((candidate) => candidate.uses ?? candidate.run)).toEqual(
    [
      'actions/checkout@v4',
      'oven-sh/setup-bun@v2',
      'bun install --frozen-lockfile',
      'actions/cache/restore@v4',
      expect.stringContaining('bunx pickle run $mode'),
      'actions/cache/save@v4',
      'actions/upload-artifact@v4',
      expect.stringContaining('bunx pickle report github'),
    ],
  )
  expect(job.steps[1]?.with).toEqual({ 'bun-version': '1.4.2' })
  const run = step(workflow, 'Run Specifications').run ?? ''
  expect(run).toContain('mode=--cache-only')
  expect(run).toContain('--output junit=pickle-results/junit.xml')
  expect(run).toContain('--output html=pickle-results/report.html')
  expect(run).toContain('--output archive=pickle-results/run.archive.json')
  expect(step(workflow, 'Restore Execution cache').with?.path).toBe(
    '~/.pickle/execution-cache.sqlite*',
  )
  expect(step(workflow, 'Save Execution cache').if).toBe(
    "always() && env.PICKLE_ADAPTIVE == 'true'",
  )
  expect(run).toContain('--output markdown=pickle-results/summary.md')
  const upload = step(workflow, 'Upload Pickle Spec results')
  expect(upload.if).toBe('always()')
  expect(upload.id).toBe('results')
  const reportStep = step(workflow, 'Report Pickle Spec results')
  expect(reportStep.if).toBe('always()')
  expect(reportStep.run).toBe(
    'bunx pickle report github --report-url "${{ steps.results.outputs.artifact-url }}"',
  )
  expect(workflow.permissions).toEqual({ contents: 'read' })
  const source = await Bun.file(join(cwd, workflowPath)).text()
  expect(source).toContain('#   run: bunx pickle report github --comment')
  expect(source).toContain('#     GITHUB_TOKEN: ${{ github.token }}')
  expect(source).toContain('"pull-requests: write"')
  expect(source).not.toMatch(/sk-|api[_-]?key\s*:\s*[^$\s]/i)
  expect(messages).toContain(
    '  1. Add the repository secret ANTHROPIC_API_KEY: Settings → Secrets and variables → Actions.',
  )
  expect(messages.at(-1)).toBe(
    '  3. Open a CI failure locally: download the pickle-results artifact, then run pickle import pickle-results/run.archive.json and pickle studio.',
  )
})

test('only writes the workflow in an initialized project', async () => {
  const cwd = await projectDirectory()
  await mkdir(join(cwd, 'features'))
  const config = `{
  "schemaVersion": 1,
  "applicationRevision": "git:HEAD",
  "executionTargetProfiles": {
    "web": {
      "adapter": "web",
      "web": { "baseUrl": "http://localhost:3000", "browser": { "modelName": "google/gemini-3.6-flash" } }
    }
  }
}
`
  await Bun.write(join(cwd, 'pickle.config.jsonc'), config)

  const messages = await initialize(cwd)

  expect(messages[0]).toBe(`Created ${workflowPath}`)
  expect(messages).not.toContain('Next:')
  expect(await Bun.file(join(cwd, 'pickle.config.jsonc')).text()).toBe(config)
  expect(await Bun.file(join(cwd, 'features/example.feature')).exists()).toBe(
    false,
  )
  const workflow = await readWorkflow(cwd)
  expect(Object.keys(workflow.jobs.specifications.env)).toEqual([
    'GOOGLE_GENERATIVE_AI_API_KEY',
    'PICKLE_ADAPTIVE',
  ])
  expect(messages.join('\n')).toContain('Commit bun.lock')
  expect(messages.join('\n')).toContain(
    'applicationRevision is "git:HEAD", so every new commit is a new application revision',
  )
})

test('never overwrites an existing workflow', async () => {
  const cwd = await projectDirectory()
  await Bun.write(join(cwd, 'pickle.config.jsonc'), '{ "schemaVersion": 1 }')
  await Bun.write(join(cwd, workflowPath), 'name: Mine\n')

  const messages = await initialize(cwd)

  expect(messages).toContain(`Skipped ${workflowPath}: file already exists`)
  expect(await Bun.file(join(cwd, workflowPath)).text()).toBe('name: Mine\n')
  expect(messages.join('\n')).toContain('Set "applicationRevision"')
})

const gitlabPath = '.gitlab-ci.yml'

const cacheSchema = z.object({
  key: z.string(),
  paths: z.array(z.string()),
  policy: z.enum(['pull', 'pull-push']),
  when: z.string().optional(),
})

const gitlabJobSchema = z.object({
  extends: z.literal('.pickle'),
  rules: z.array(z.object({ if: z.string() })),
  cache: cacheSchema,
  script: z.array(z.string()),
  after_script: z.array(z.string()).optional(),
})

const gitlabPipelineSchema = z.object({
  stages: z.array(z.string()),
  '.pickle': z.object({
    stage: z.string(),
    image: z.string(),
    before_script: z.array(z.string()),
    artifacts: z.object({
      when: z.literal('always'),
      paths: z.array(z.string()),
      reports: z.object({ junit: z.string() }),
    }),
  }),
  pickle: gitlabJobSchema,
  'pickle-adaptive': gitlabJobSchema,
})

test('writes a GitLab pipeline that parses and runs cache-only by default', async () => {
  const cwd = await projectDirectory()
  await Bun.write(join(cwd, 'bun.lock'), '')

  const messages = await initialize(cwd, { ci: 'gitlab' })

  expect(messages).toContain(`Created ${gitlabPath}`)
  expect(await Bun.file(join(cwd, workflowPath)).exists()).toBe(false)
  const source = await Bun.file(join(cwd, gitlabPath)).text()
  const pipeline = gitlabPipelineSchema.parse(Bun.YAML.parse(source))
  expect(pipeline.stages).toEqual(['test'])
  expect(pipeline['.pickle'].image).toBe('oven/bun:1.4.2')
  expect(pipeline['.pickle'].artifacts.reports.junit).toBe(
    'pickle-results/junit.xml',
  )
  expect(pipeline['.pickle'].before_script).toContain(
    'bun install --frozen-lockfile',
  )
  expect(pipeline.pickle.rules).toEqual([{ if: '$PICKLE_ADAPTIVE != "true"' }])
  expect(pipeline['pickle-adaptive'].rules).toEqual([
    { if: '$PICKLE_ADAPTIVE == "true"' },
  ])
  expect(pipeline.pickle.cache.policy).toBe('pull')
  expect(pipeline['pickle-adaptive'].cache).toMatchObject({
    policy: 'pull-push',
    when: 'always',
  })
  const script = pipeline.pickle.script.join('\n')
  const adaptiveScript = pipeline['pickle-adaptive'].script.join('\n')
  expect(script).toContain('bunx pickle run --cache-only')
  expect(adaptiveScript).toContain('bunx pickle run')
  expect(adaptiveScript).not.toContain('--cache-only')
  for (const output of [
    '--output junit=pickle-results/junit.xml',
    '--output markdown=pickle-results/summary.md',
  ]) {
    expect(script).toContain(output)
    expect(adaptiveScript).toContain(output)
  }
  expect(pipeline['pickle-adaptive'].after_script).toEqual([
    'cp ~/.pickle/execution-cache.sqlite* .pickle-cache/',
  ])
  expect(source).not.toContain('ANTHROPIC_API_KEY')
  expect(source).not.toMatch(/sk-|api[_-]?key\s*:\s*[^$\s]/i)
  const steps = messages.join('\n')
  expect(steps).toContain(
    'Add the masked CI/CD variable ANTHROPIC_API_KEY: Settings → CI/CD → Variables.',
  )
  expect(steps).toContain('Add .pickle-cache/ to .gitignore.')
  expect(steps).not.toContain('Actions →')
})

test('never overwrites an existing GitLab pipeline', async () => {
  const cwd = await projectDirectory()
  await Bun.write(join(cwd, 'pickle.config.jsonc'), '{ "schemaVersion": 1 }')
  await Bun.write(join(cwd, gitlabPath), 'stages: [mine]\n')

  const messages = await initialize(cwd, { ci: 'gitlab' })

  expect(messages).toContain(`Skipped ${gitlabPath}: file already exists`)
  expect(await Bun.file(join(cwd, gitlabPath)).text()).toBe('stages: [mine]\n')
})
