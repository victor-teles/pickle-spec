import { Database } from 'bun:sqlite'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { finalScenarioAttempt } from '@pickle-spec/runner'
import { afterEach, expect, test } from 'vitest'
import { requiredValue } from '../../../src/required-value'
import { startMcpClient } from '../mcp/mcp-client'
import {
  createSessionProject,
  fileContains,
  filesUnder,
  persistedRunIds,
  pickleCliPath,
  pickleEnvironment,
  removeSessionProject,
  reporterResults,
  runPickle,
  type SessionProject,
  setupName,
  signInCount,
} from '../sessions/session-fixture'

const projects: SessionProject[] = []
const extraDirectories: string[] = []

afterEach(async () => {
  await Promise.all(projects.splice(0).map(removeSessionProject))
  await Promise.all(
    extraDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

function cacheRows(databasePath: string) {
  const database = new Database(databasePath, { readonly: true, strict: true })
  try {
    return {
      entries: database.query('SELECT * FROM entries').all(),
      leases: database.query('SELECT * FROM leases').all(),
      leaseOutcomes: database.query('SELECT * FROM lease_outcomes').all(),
    }
  } finally {
    database.close()
  }
}

async function mcpTranscript(
  project: SessionProject,
  runIds: readonly string[],
): Promise<{ transcript: string; stderr: string }> {
  const client = startMcpClient({
    cmd: [
      requiredValue(Bun.which('bun')),
      resolve(import.meta.dir, '../../../src/cli.ts'),
      'mcp',
    ],
    cwd: project.root,
    env: {
      ...Bun.env,
      NO_COLOR: '1',
      ADMIN_PASSWORD: undefined,
      PICKLE_HOME: project.pickleHome,
      PICKLE_CACHE_ROOT: project.pickleHome,
      PICKLE_KEYCHAIN_DIR: project.keychain,
    },
  })
  await client.request('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'pickle-secret-handle-test', version: '1.0.0' },
  })
  client.send({ jsonrpc: '2.0', method: 'notifications/initialized' })
  for (const runId of runIds) {
    await client.callTool('get_run', { runId })
    await client.callTool('get_test_results', { runId })
    await client.callTool('get_run_events', { runId, afterSequence: 0 })
  }
  const { exitCode, stderr } = await client.close()
  expect(exitCode).toBe(0)
  return { transcript: client.stdoutLines.join('\n'), stderr }
}

async function studioUrl(
  stdout: ReadableStream<Uint8Array>,
  exited: Promise<number>,
): Promise<URL> {
  const reader = stdout.getReader()
  const decoder = new TextDecoder()
  let text = ''
  const exit = exited.then((code) => {
    throw new Error(`Studio exited with code ${code}`)
  })
  while (true) {
    const { done, value } = await Promise.race([reader.read(), exit])
    if (done) throw new Error(`Studio printed no URL: ${text}`)
    text += decoder.decode(value, { stream: true })
    const match = text.match(/Studio (http:\/\/127\.0\.0\.1:\d+\S*)/)
    if (match?.[1]) {
      reader.releaseLock()
      return new URL(match[1])
    }
  }
}

async function studioApiTranscript(
  project: SessionProject,
  runIds: readonly string[],
): Promise<string> {
  const child = Bun.spawn({
    cmd: [
      requiredValue(Bun.which('bun')),
      pickleCliPath,
      'studio',
      '--no-open',
    ],
    cwd: project.root,
    env: pickleEnvironment(project, { CI: '' }),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const stderr = new Response(child.stderr).text()
  try {
    const url = await studioUrl(child.stdout, child.exited)
    const headers = {
      Authorization: `Bearer ${url.searchParams.get('token')}`,
      Origin: url.origin,
    }
    const paths = [
      '/api/project',
      '/api/runs',
      '/api/history/latest-results',
      ...runIds.flatMap((runId) => [
        `/api/runs/${runId}`,
        ...['json', 'ndjson', 'junit', 'html', 'archive', 'allure'].map(
          (format) => `/api/history/${runId}/${format}`,
        ),
      ]),
    ]
    const bodies: string[] = []
    for (const path of paths) {
      const response = await fetch(new URL(path, url), { headers })
      expect(response.status, path).toBe(200)
      bodies.push(new TextDecoder().decode(await response.arrayBuffer()))
    }
    return bodies.join('\n')
  } finally {
    child.kill()
    await child.exited
    expect(await stderr).not.toContain('Error')
  }
}

test('keeps a secret handle value out of model input, run data, exports, cache and MCP output', async () => {
  const project = await createSessionProject()
  projects.push(project)
  const exportDirectory = join(project.root, 'exports')
  await mkdir(exportDirectory)
  const exports = {
    json: join(exportDirectory, 'run.json'),
    ndjson: join(exportDirectory, 'run.ndjson'),
    junit: join(exportDirectory, 'run.xml'),
    html: join(exportDirectory, 'run.html'),
    archive: join(exportDirectory, 'run.archive.json'),
    allure: join(exportDirectory, 'allure-results'),
  }

  const adaptive = await runPickle(project, [
    'run',
    '--reporter',
    'ndjson',
    ...Object.entries(exports).flatMap(([format, path]) => [
      '--output',
      `${format}=${path}`,
    ]),
  ])
  expect(adaptive.stderr).not.toContain('OUTPUT failed')
  expect(adaptive.stderr.match(/OUTPUT succeeded/g)).toHaveLength(6)
  expect(adaptive.exitCode).toBe(0)
  const adaptiveResults = reporterResults(adaptive.stdout)
  expect(adaptiveResults.every(({ state }) => state === 'passed')).toBe(true)
  const setup = requiredValue(
    adaptiveResults.find(({ scenario }) => scenario.name === setupName),
  )
  expect(finalScenarioAttempt(setup).executionMode).toBe('adaptive')
  expect(JSON.stringify(setup)).toContain('<secret:ADMIN_PASSWORD>')

  const importRoot = await mkdtemp(join(tmpdir(), 'pickle-secret-import-'))
  extraDirectories.push(importRoot)
  const imported = await runPickle({ ...project, root: importRoot }, [
    'import',
    exports.archive,
  ])
  expect(imported.exitCode).toBe(0)

  const cacheOnly = await runPickle(project, [
    'run',
    '--reporter',
    'ndjson',
    '--cache-only',
  ])
  expect(cacheOnly.stderr).toBe('')
  expect(cacheOnly.exitCode).toBe(0)
  const replayedSetup = requiredValue(
    reporterResults(cacheOnly.stdout).find(
      ({ scenario }) => scenario.name === setupName,
    ),
  )
  expect(finalScenarioAttempt(replayedSetup)).toMatchObject({
    executionMode: 'replay',
    cacheOutcome: 'hit',
    inferenceCount: 0,
  })
  expect(await signInCount(project)).toBe(2)

  const databasePath = requiredValue(
    (await filesUnder(project.pickleHome)).find((path) =>
      path.endsWith('execution-cache.sqlite'),
    ),
  )
  const rows = cacheRows(databasePath)
  expect(JSON.stringify(rows.entries)).toMatch(
    /secret\\?"\s*:\s*\\?"ADMIN_PASSWORD/,
  )

  const runIds = await persistedRunIds(project)
  expect(runIds).toHaveLength(2)
  const mcp = await mcpTranscript(project, runIds)
  expect(mcp.transcript).toContain('<secret:ADMIN_PASSWORD>')

  const studioApi = await studioApiTranscript(project, runIds)
  expect(studioApi).toContain('<secret:ADMIN_PASSWORD>')

  const sentinel = project.sentinel
  const modelInput = await Bun.file(project.modelInputLog).text()
  expect(modelInput).toContain('%ADMIN_PASSWORD%')
  expect(modelInput).not.toContain(sentinel)
  expect(modelInput).not.toContain('"act"')
  const processOutput = [adaptive, imported, cacheOnly]
    .flatMap(({ stdout, stderr }) => [stdout, stderr])
    .join('\n')
  expect(processOutput).not.toContain(sentinel)
  expect(mcp.transcript).not.toContain(sentinel)
  expect(mcp.stderr).not.toContain(sentinel)
  expect(studioApi).not.toContain(sentinel)
  expect(JSON.stringify(rows)).not.toContain(sentinel)

  const persistentFiles = [
    ...(await filesUnder(project.pickleHome)),
    ...(await filesUnder(project.root)),
    ...(await filesUnder(importRoot)),
  ]
  expect(persistentFiles.length).toBeGreaterThan(10)
  for (const path of persistentFiles) {
    expect(await fileContains(path, sentinel), path).toBe(false)
  }
}, 90_000)
