import { writeNewFile } from '../configuration/new-file'
import { readSkill, skillInstallPath } from './skill'

export const agentClients = ['claude', 'cursor', 'codex'] as const
export type AgentClient = (typeof agentClients)[number]

interface AgentFiles {
  name: string
  /** Project skills folder the client reads. */
  skillsDirectory: string
  mcpConfigPath: string
  mcpConfig: string
  /** The server entry alone, for a config file that already exists. */
  mcpEntry: string
  notes: string[]
}

const serverName = 'pickle-spec'

/** A stdio server entry in Claude Code's and Cursor's `mcp.json` shape. */
interface JsonMcpServer {
  type: 'stdio'
  command: string
  args: string[]
}

function jsonConfig(server: JsonMcpServer): string {
  return `${JSON.stringify({ mcpServers: { [serverName]: server } }, null, 2)}\n`
}

function jsonEntry(server: JsonMcpServer): string {
  return `"${serverName}": ${JSON.stringify(server)}`
}

function agentFiles(client: AgentClient, cwd: string): AgentFiles {
  if (client === 'claude') {
    const server: JsonMcpServer = {
      type: 'stdio',
      command: 'npx',
      args: ['pickle', 'mcp'],
    }
    return {
      name: 'Claude Code',
      skillsDirectory: '.claude/skills',
      mcpConfigPath: '.mcp.json',
      mcpConfig: jsonConfig(server),
      mcpEntry: jsonEntry(server),
      notes: [
        'Start Claude Code from the project root and approve the pickle-spec server when it asks.',
      ],
    }
  }
  if (client === 'cursor') {
    // Cursor's mcp.json has no working-directory field, so a POSIX shell
    // changes to the folder that contains .cursor/mcp.json first.
    const server: JsonMcpServer = {
      type: 'stdio',
      command: 'sh',
      args: [
        '-c',
        'cd "$1" && exec npx pickle mcp',
        'sh',
        '${workspaceFolder}',
      ],
    }
    return {
      name: 'Cursor',
      skillsDirectory: '.cursor/skills',
      mcpConfigPath: '.cursor/mcp.json',
      mcpConfig: jsonConfig(server),
      mcpEntry: jsonEntry(server),
      notes: [
        'Enable the pickle-spec server in Cursor settings. The server command needs a POSIX shell; on Windows, use WSL.',
      ],
    }
  }
  const table = [
    `[mcp_servers.${serverName}]`,
    'command = "npx"',
    'args = ["pickle", "mcp"]',
    `cwd = ${JSON.stringify(cwd)}`,
  ].join('\n')
  return {
    name: 'Codex',
    skillsDirectory: '.agents/skills',
    mcpConfigPath: '.codex/config.toml',
    mcpConfig: `${table}\n`,
    mcpEntry: table.replaceAll('\n', '; '),
    notes: [
      '.codex/config.toml contains the absolute path of this project on this machine. Codex reads it only in a trusted project; do not commit it if others clone the project elsewhere.',
    ],
  }
}

/**
 * Writes the Pickle Spec skill and the `pickle mcp` server configuration for
 * one coding agent. Existing files are never overwritten; a skipped MCP
 * config is reported with the entry to add by hand. Returns next steps.
 */
export async function initializeAgentFiles(
  cwd: string,
  report: (message: string) => void,
  client: AgentClient,
): Promise<string[]> {
  const files = agentFiles(client, cwd)
  await writeNewFile(
    cwd,
    skillInstallPath(files.skillsDirectory),
    await readSkill(),
    report,
  )
  const wroteConfig = await writeNewFile(
    cwd,
    files.mcpConfigPath,
    files.mcpConfig,
    report,
  )
  const steps = wroteConfig
    ? []
    : [
        `Add the ${serverName} server to ${files.mcpConfigPath} by hand: ${files.mcpEntry}`,
      ]
  return [
    ...steps,
    ...files.notes,
    `Restart ${files.name} so it loads the pickle-spec skill and MCP server. Run pickle guide for offline guidance.`,
  ]
}
