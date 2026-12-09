import { dirname, resolve } from 'node:path'

const docsRoot = resolve(import.meta.dir, '..')
const requiredPages = [
  'content/docs/index.mdx',
  'content/docs/installation.mdx',
  'content/docs/web/quick-start.mdx',
  'content/docs/web/configuration.mdx',
  'content/docs/web/scenarios.mdx',
  'content/docs/concepts/syntax.mdx',
  'content/docs/concepts/how-it-works.mdx',
  'content/docs/concepts/terminology.mdx',
  'content/docs/concepts/results-and-retries.mdx',
  'content/docs/guides/application-server.mdx',
  'content/docs/guides/execution-plans.mdx',
  'content/docs/guides/troubleshooting.mdx',
  'content/docs/reference/cli.mdx',
  'content/docs/native/index.mdx',
  'content/docs/native/android.mdx',
  'content/docs/native/ios.mdx',
  'content/docs/guides/studio.mdx',
  'content/docs/guides/running-tests.mdx',
  'content/docs/guides/replay.mdx',
  'content/docs/guides/results.mdx',
  'content/docs/guides/ci.mdx',
  'content/docs/guides/coding-agents.mdx',
  'content/docs/extending/custom-adapters.mdx',
  'content/docs/contributing/development.mdx',
  'content/docs/contributing/packages.mdx',
]

for (const page of requiredPages) {
  if (!(await Bun.file(resolve(docsRoot, page)).exists())) {
    throw new Error(`Missing required docs page: ${page}`)
  }
}

// Site routes that docs pages may link to, outside the docs content.
const siteRoutes = new Map([
  ['/llms.txt', 'src/app/llms.txt/route.ts'],
  ['/llms-full.txt', 'src/app/llms-full.txt/route.ts'],
])
for (const routeFile of siteRoutes.values()) {
  if (!(await Bun.file(resolve(docsRoot, routeFile)).exists())) {
    throw new Error(`Missing site route: ${routeFile}`)
  }
}

const contentRoot = resolve(docsRoot, 'content/docs')
for await (const page of new Bun.Glob('**/*.mdx').scan(contentRoot)) {
  const content = await Bun.file(resolve(contentRoot, page)).text()
  for (const match of content.matchAll(/\]\(([^)]+)\)|href="([^"]+)"/g)) {
    const href = (match[1] ?? match[2])?.split('#')[0]
    if (!href || /^https?:/.test(href) || siteRoutes.has(href)) continue
    const target = href.startsWith('/docs')
      ? resolve(contentRoot, `.${href.slice(5)}`)
      : resolve(contentRoot, dirname(page), href)
    const candidates = [target, `${target}.mdx`, `${target}/index.mdx`]
    const exists = await Promise.all(
      candidates.map((candidate) => Bun.file(candidate).exists()),
    )
    if (!exists.some(Boolean)) {
      throw new Error(`${page}: broken documentation link ${href}`)
    }
  }
}

const runDefinition = await Bun.file(
  resolve(docsRoot, '../../packages/cli/src/run-command-definition.ts'),
).text()
const cliReference = await Bun.file(
  resolve(contentRoot, 'reference/cli.mdx'),
).text()
for (const option of new Set(runDefinition.match(/--[a-z]+(?:-[a-z]+)*/g))) {
  if (!cliReference.includes(option)) {
    throw new Error(`CLI reference is missing run option: ${option}`)
  }
}

const quickStart = await Bun.file(
  resolve(docsRoot, 'content/docs/web/quick-start.mdx'),
).text()
for (const requiredText of [
  'pickle init',
  'examples/web-quick-start/pickle.config.jsonc',
  'examples/web-quick-start/features/example.feature',
  'npx pickle doctor',
  'npx pickle run',
  'npx pickle studio',
]) {
  if (!quickStart.includes(requiredText)) {
    throw new Error(`Web quick start is missing: ${requiredText}`)
  }
}

const exampleConfig = await Bun.file(
  resolve(docsRoot, 'examples/web-quick-start/pickle.config.jsonc'),
).text()
if (!exampleConfig.includes('"executionTargetProfiles"')) {
  throw new Error(
    'Web quick-start config must use named execution target profiles',
  )
}

const exampleFeature = await Bun.file(
  resolve(docsRoot, 'examples/web-quick-start/features/example.feature'),
).text()
if (!exampleFeature.includes('@pickle:state:active')) {
  throw new Error('Web quick-start Feature must declare the active state')
}

const { studioShortcuts } = await import(
  resolve(
    docsRoot,
    '../../packages/studio/src/features/studio/studio-shortcuts',
  )
)
const studioGuide = await Bun.file(
  resolve(contentRoot, 'guides/studio.mdx'),
).text()
for (const shortcut of studioShortcuts) {
  if (!studioGuide.includes(shortcut.description)) {
    throw new Error(`Studio guide is missing shortcut: ${shortcut.description}`)
  }
}

const cliPath = resolve(docsRoot, '../../packages/cli/src/cli.ts')
const exampleRoot = resolve(docsRoot, 'examples/web-quick-start')
const checked = Bun.spawnSync({
  cmd: [process.execPath, cliPath, 'check'],
  cwd: exampleRoot,
  env: Bun.env,
  stdout: 'pipe',
  stderr: 'pipe',
})

if (checked.exitCode !== 0) {
  throw new Error(checked.stderr.toString() || checked.stdout.toString())
}

console.log(checked.stdout.toString().trim())
console.log(`Verified ${requiredPages.length} documentation pages`)
