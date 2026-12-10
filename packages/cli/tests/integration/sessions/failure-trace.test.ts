import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { resolveLocalProjectStorage } from '@pickle-spec/runner'
import { afterEach, expect, test } from 'vitest'
import { z } from 'zod'
import { requiredValue } from '../../../src/required-value'
import { startMcpClient } from '../mcp/mcp-client'
import {
  createSessionProject,
  fileContains,
  filesUnder,
  pickleCliPath,
  pickleEnvironment,
  removeSessionProject,
  runPickle,
  type SessionProject,
  setupName,
} from './session-fixture'

const projects: SessionProject[] = []

afterEach(async () => {
  await Promise.all(projects.splice(0).map(removeSessionProject))
})

const echoSecret = { PICKLE_SESSION_ECHO_SECRET: 'true' }

const tracesSchema = z.object({
  runId: z.string(),
  status: z.literal('finished'),
  traces: z.array(
    z.object({
      scenarioName: z.string(),
      state: z.string(),
      path: z.string().optional(),
      markdown: z.string(),
    }),
  ),
})

test('a failed result gets a redacted trace.md that MCP also serves', async () => {
  const project = await createSessionProject()
  projects.push(project)

  // The application echoes the typed password in its sign-in error.
  const run = await runPickle(project, ['run'], echoSecret)

  expect(run.exitCode).toBe(1)
  const runId = requiredValue(/ Test run {8}(\S+)/.exec(run.stdout)?.[1])
  const tracesDirectory = requiredValue(
    / Failure traces {2}(\S+)/.exec(run.stdout)?.[1],
  )
  const runDirectory = join(
    resolveLocalProjectStorage(project.root, project.pickleHome).runsDirectory,
    runId,
  )
  expect(tracesDirectory).toBe(join(runDirectory, 'results'))
  // Only the failed setup has a trace; its skipped dependents do not.
  const keys = await readdir(tracesDirectory)
  expect(keys).toHaveLength(1)
  const tracePath = join(tracesDirectory, requiredValue(keys[0]), 'trace.md')
  const trace = await Bun.file(tracePath).text()
  expect(trace).toContain(`# Failure trace: ${setupName}`)
  expect(trace).toContain('- Result: `failed`')
  expect(trace).toContain(
    'Sign-in rejected the password <secret:ADMIN_PASSWORD>',
  )
  expect(trace).toContain('[failed] And I press the sign in button')
  expect(trace).not.toContain(project.sentinel)
  for (const file of await filesUnder(runDirectory)) {
    expect(await fileContains(file, project.sentinel), file).toBe(false)
  }
  expect(run.stdout).not.toContain(project.sentinel)

  const client = startMcpClient({
    cmd: [requiredValue(Bun.which('bun')), pickleCliPath, 'mcp'],
    cwd: project.root,
    env: pickleEnvironment(project, echoSecret),
  })
  try {
    await client.request('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'pickle-trace-test', version: '1.0.0' },
    })
    client.send({ jsonrpc: '2.0', method: 'notifications/initialized' })
    const result = await client.callTool('get_failure_trace', { runId })
    expect(result.isError ?? false).toBe(false)
    const served = tracesSchema.parse(result.structuredContent)
    expect(served.traces).toHaveLength(1)
    expect(served.traces[0]).toMatchObject({
      scenarioName: setupName,
      state: 'failed',
      path: tracePath,
      markdown: trace,
    })
  } finally {
    const closed = await client.close()
    expect(closed.exitCode).toBe(0)
    expect(client.stdoutLines.join('\n')).not.toContain(project.sentinel)
  }
})
