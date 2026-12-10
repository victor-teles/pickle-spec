import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { z } from 'zod'
import { readSkill } from '../../../src/agents/skill'
import { initializeProject } from '../../../src/configuration/project-init'

const directories: string[] = []

afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

async function projectDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'pickle-init-agent-'))
  directories.push(directory)
  return directory
}

async function initialize(
  cwd: string,
  options: Parameters<typeof initializeProject>[0],
): Promise<string[]> {
  const messages: string[] = []
  await initializeProject({
    cwd,
    yes: true,
    model: 'anthropic/claude-sonnet-4-6',
    fetchPage: async () => '',
    report: (message) => messages.push(message),
    ...options,
  })
  return messages
}

const mcpJsonSchema = z.object({
  mcpServers: z.object({
    'pickle-spec': z.object({
      command: z.string(),
      args: z.array(z.string()),
    }),
  }),
})

test('init --yes --agent claude writes the project, the skill, and .mcp.json', async () => {
  const cwd = await projectDirectory()

  const messages = await initialize(cwd, { agent: 'claude' })

  expect(messages).toContain('Created pickle.config.ts')
  expect(messages).toContain('Created .claude/skills/pickle-spec/SKILL.md')
  expect(messages).toContain('Created .mcp.json')
  expect(
    await Bun.file(join(cwd, '.claude/skills/pickle-spec/SKILL.md')).text(),
  ).toBe(await readSkill())
  const server = mcpJsonSchema.parse(
    await Bun.file(join(cwd, '.mcp.json')).json(),
  ).mcpServers['pickle-spec']
  expect(server).toMatchObject({ command: 'npx', args: ['pickle', 'mcp'] })
  expect(messages).toContain('Agent:')
})

test('init --agent on an initialized project keeps every existing file and reports skips', async () => {
  const cwd = await projectDirectory()
  const config = 'export default { schemaVersion: 1 }\n'
  const mcpJson = '{ "mcpServers": { "other": { "command": "other" } } }\n'
  const skill = '# my own skill\n'
  await Bun.write(join(cwd, 'pickle.config.ts'), config)
  await Bun.write(join(cwd, '.mcp.json'), mcpJson)
  await mkdir(join(cwd, '.claude/skills/pickle-spec'), { recursive: true })
  await Bun.write(join(cwd, '.claude/skills/pickle-spec/SKILL.md'), skill)

  const messages = await initialize(cwd, { agent: 'claude' })

  expect(messages).toContain(
    'Skipped .claude/skills/pickle-spec/SKILL.md: file already exists',
  )
  expect(messages).toContain('Skipped .mcp.json: file already exists')
  expect(
    messages.some((message) =>
      message.includes(
        'Add the pickle-spec server to .mcp.json by hand: "pickle-spec": {"type":"stdio","command":"npx","args":["pickle","mcp"]}',
      ),
    ),
  ).toBe(true)
  expect(messages).not.toContain('Created pickle.config.ts')
  expect(await Bun.file(join(cwd, 'pickle.config.ts')).text()).toBe(config)
  expect(await Bun.file(join(cwd, '.mcp.json')).text()).toBe(mcpJson)
  expect(
    await Bun.file(join(cwd, '.claude/skills/pickle-spec/SKILL.md')).text(),
  ).toBe(skill)
})

test('init --agent cursor and codex write their own skill folders and MCP config', async () => {
  const cwd = await projectDirectory()
  await Bun.write(
    join(cwd, 'pickle.config.ts'),
    'export default { schemaVersion: 1 }\n',
  )

  await initialize(cwd, { agent: 'cursor' })
  const codexMessages = await initialize(cwd, { agent: 'codex' })

  const cursor = mcpJsonSchema.parse(
    await Bun.file(join(cwd, '.cursor/mcp.json')).json(),
  ).mcpServers['pickle-spec']
  expect(cursor.command).toBe('sh')
  expect(cursor.args).toContain('${workspaceFolder}')
  expect(
    await Bun.file(join(cwd, '.cursor/skills/pickle-spec/SKILL.md')).exists(),
  ).toBe(true)
  expect(
    await Bun.file(join(cwd, '.agents/skills/pickle-spec/SKILL.md')).exists(),
  ).toBe(true)
  const codex = await Bun.file(join(cwd, '.codex/config.toml')).text()
  expect(codex).toContain('[mcp_servers.pickle-spec]')
  expect(codex).toContain(`cwd = ${JSON.stringify(cwd)}`)
  expect(codexMessages.join('\n')).toContain('absolute path of this project')
})
