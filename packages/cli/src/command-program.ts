import { resolve } from 'node:path'
import type { TestRunExportRequest } from '@pickle-spec/runner'
import { Command, CommanderError } from 'commander'
import cliPackage from '../package.json' with { type: 'json' }
import {
  type AppsCommandInput,
  type CliActions,
  cacheOperations,
  type InitCommandInput,
  mobilePlatforms,
  type ProjectCommandInput,
  reportTargets,
  type StudioCommandInput,
} from './command-inputs'
import { agentClients } from './agents/agent-setup'
import { ciProviders } from './configuration/ci-workflow'
import { initAdapters } from './configuration/project-init'
import { absoluteUrl, collect, integer, oneOf } from './command-value-parsers'
import { addExploreCommand } from './explore/explore-command-definition'
import { parseTestRunOutput } from './run/output-arguments'
import { addRunCommand } from './run-command-definition'

export interface CliProgram {
  parse(argv: readonly string[]): Promise<number>
}

export interface CliProgramOutput {
  write(message: string): void
}

interface StudioOptions {
  config?: string
  extensions?: string
  remote?: string
  open: boolean
  port?: number
}

interface ProjectOptions {
  config?: string
  extensions?: string
}

interface InitOptions {
  yes?: boolean
  url?: string
  model?: string
  adapter: InitCommandInput['adapter']
  ci?: InitCommandInput['ci']
  agent?: InitCommandInput['agent']
}

interface MigrateOptions {
  config?: string
  yes?: boolean
}

interface ExportOptions {
  output: TestRunExportRequest[]
  force?: boolean
  allArtifacts?: boolean
}

interface MergeOptions {
  output?: TestRunExportRequest[]
  force?: boolean
  allArtifacts?: boolean
}

interface ReportOptions {
  comment?: boolean
  commentKey?: string
  reportUrl?: string
  config?: string
}

interface AppsOptions {
  platform: AppsCommandInput['platform']
  all?: boolean
}

interface DoctorOptions extends ProjectOptions {
  verbose?: boolean
  checkUpdates?: boolean
  checkModel?: boolean
}

function exportOutput(
  value: string,
  previous?: TestRunExportRequest[],
): TestRunExportRequest[] {
  const output = parseTestRunOutput(value)
  return collect({ ...output, path: resolve(output.path) }, previous)
}

function projectInput(options: ProjectOptions): ProjectCommandInput {
  return {
    configPath: options.config,
    extensionsPath: options.extensions,
  }
}

function addProjectOptions(command: Command): Command {
  return command
    .option('--config <path>', 'configuration file')
    .option('--extensions <path>', 'extensions file')
}

type SetExit = (code: number) => void

function addStudioCommand(
  program: Command,
  actions: CliActions,
  setExit: SetExit,
): void {
  const studio = addProjectOptions(
    program.command('studio').description('start the local Studio'),
  )
    .option('--remote <host>', 'listen on a remote host')
    .option('--no-open', 'do not open Studio in a browser')
    .option('--port <port>', 'server port', integer('--port', 0))
    .allowExcessArguments(false)
  studio.action(async () => {
    const options = studio.opts<StudioOptions>()
    const input: StudioCommandInput = {
      ...projectInput(options),
      remoteHost: options.remote,
      open: options.open,
      port: options.port,
    }
    setExit(await actions.studio(input))
  })
}

function addProjectCommands(
  program: Command,
  actions: CliActions,
  setExit: SetExit,
): void {
  const init = program
    .command('init')
    .description(
      'create a runnable project: configuration, a first Specification, and key setup',
    )
    .option('-y, --yes', 'accept detected defaults without prompting')
    .option('--url <url>', 'application URL to test', absoluteUrl('--url'))
    .option(
      '--model <provider/model>',
      'model for Adaptive execution, such as anthropic/claude-sonnet-4-6',
    )
    .option(
      '--adapter <adapter>',
      'execution target adapter: web or custom',
      oneOf('--adapter', initAdapters),
      'web',
    )
    .option(
      '--ci <provider>',
      'also write a CI workflow: github or gitlab',
      oneOf('--ci', ciProviders),
    )
    .option(
      '--agent <client>',
      'also install the agent skill and MCP config: claude, cursor, or codex',
      oneOf('--agent', agentClients),
    )
    .allowExcessArguments(false)
  init.action(async () => {
    const options = init.opts<InitOptions>()
    setExit(
      await actions.init({
        yes: options.yes ?? false,
        url: options.url,
        model: options.model,
        adapter: options.adapter,
        ci: options.ci,
        agent: options.agent,
      }),
    )
  })

  const check = addProjectOptions(
    program.command('check').description('validate project files'),
  ).allowExcessArguments(false)
  check.action(async () =>
    setExit(await actions.check(projectInput(check.opts()))),
  )

  const migrate = program
    .command('migrate')
    .description('preview and apply Specification metadata migrations')
    .option('--config <path>', 'configuration file')
    .option('-y, --yes', 'apply changes without prompting')
    .allowExcessArguments(false)
  migrate.action(async () => {
    const options = migrate.opts<MigrateOptions>()
    setExit(
      await actions.migrate({ configPath: options.config, yes: options.yes }),
    )
  })
}

function addArchiveCommands(
  program: Command,
  actions: CliActions,
  setExit: SetExit,
): void {
  program
    .command('compare <baseline-id> <candidate-id>')
    .description('compare two persisted Test runs')
    .allowExcessArguments(false)
    .action(async (baselineId: string, candidateId: string) => {
      setExit(await actions.compare({ baselineId, candidateId }))
    })

  program
    .command('import <archive>')
    .description('import a Test run archive')
    .allowExcessArguments(false)
    .action(async (archivePath: string) => {
      setExit(await actions.importArchive({ archivePath }))
    })

  const exportCommand = program
    .command('export <id>')
    .description('export a persisted Test run')
    .requiredOption('--output <format=path>', 'test run output', exportOutput)
    .option('--force', 'overwrite existing outputs')
    .option('--all-artifacts', 'include every artifact in HTML output')
    .allowExcessArguments(false)
  exportCommand.action(async (runId: string) => {
    const options = exportCommand.opts<ExportOptions>()
    setExit(
      await actions.exportRun({
        runId,
        outputs: options.output,
        allArtifacts: options.allArtifacts ?? false,
        force: options.force ?? false,
      }),
    )
  })
}

function addCiCommands(
  program: Command,
  actions: CliActions,
  setExit: SetExit,
): void {
  const merge = program
    .command('merge <archives...>')
    .description('merge run archives, such as one per shard, into one Test run')
    .option('--output <format=path>', 'test run output', exportOutput)
    .option('--force', 'overwrite existing outputs')
    .option('--all-artifacts', 'include every artifact in HTML output')
  merge.action(async (archivePaths: string[]) => {
    const options = merge.opts<MergeOptions>()
    setExit(
      await actions.merge({
        archivePaths,
        outputs: options.output ?? [],
        allArtifacts: options.allArtifacts ?? false,
        force: options.force ?? false,
      }),
    )
  })

  const report = program
    .command('report <target> [run-id]')
    .description(
      'report a finished Test run to CI: github writes the job summary and an optional pull request comment',
    )
    .option('--comment', 'create or update one pull request comment')
    .option('--comment-key <key>', 'key that identifies the comment to update')
    .option(
      '--report-url <url>',
      'link to the HTML report and run archive (empty uses the CI run page)',
      (value: string) =>
        value.trim() ? absoluteUrl('--report-url')(value) : '',
    )
    .option('--config <path>', 'configuration file')
    .allowExcessArguments(false)
  report.action(async (target: string, runId: string | undefined) => {
    const options = report.opts<ReportOptions>()
    setExit(
      await actions.report({
        target: oneOf('report target', reportTargets)(target),
        runId,
        comment: options.comment ?? false,
        commentKey: options.commentKey,
        // An empty value, such as a missing upload URL, uses the default.
        reportUrl: options.reportUrl || undefined,
        configPath: options.config,
      }),
    )
  })
}

function addAppsCommand(
  program: Command,
  actions: CliActions,
  setExit: SetExit,
): void {
  const apps = program
    .command('apps')
    .description('list mobile applications')
    .requiredOption(
      '--platform <platform>',
      'mobile platform',
      oneOf('--platform', mobilePlatforms),
    )
    .option('--all', 'include system applications')
    .allowExcessArguments(false)
  apps.action(async () => {
    const options = apps.opts<AppsOptions>()
    setExit(
      await actions.apps({
        platform: options.platform,
        all: options.all ?? false,
      }),
    )
  })
}

function addCacheCommand(
  program: Command,
  actions: CliActions,
  setExit: SetExit,
): void {
  const cache = program
    .command('cache <operation>')
    .description('manage the Execution cache: ls, stats, inspect, or clear')
    .option('--config <path>', 'configuration file')
    .allowExcessArguments(false)
  cache.action(async (value: string, options: { config?: string }) => {
    const operation = oneOf('cache operation', cacheOperations)(value)
    setExit(await actions.cache({ operation, configPath: options.config }))
  })
}

function addDoctorCommand(
  program: Command,
  actions: CliActions,
  setExit: SetExit,
): void {
  const doctor = addProjectOptions(
    program.command('doctor').description('diagnose project environments'),
  )
    .option('--verbose', 'show passed checks')
    .option(
      '--check-updates',
      'compare the CLI with the latest release on the npm registry',
    )
    .option(
      '--check-model',
      'send one short request to each configured model to check its key (billed by your provider)',
    )
    .allowExcessArguments(false)
  doctor.action(async () => {
    const options = doctor.opts<DoctorOptions>()
    setExit(
      await actions.doctor({
        ...projectInput(options),
        verbose: options.verbose ?? false,
        checkUpdates: options.checkUpdates ?? false,
        checkModel: options.checkModel ?? false,
      }),
    )
  })
}

function addUpgradeCommand(
  program: Command,
  actions: CliActions,
  setExit: SetExit,
): void {
  const upgrade = program
    .command('upgrade')
    .description(
      'print the command that upgrades the CLI to the latest release; --run runs it',
    )
    .option('--run', 'run the upgrade command instead of printing it')
    .allowExcessArguments(false)
  upgrade.action(async () => {
    const options = upgrade.opts<{ run?: boolean }>()
    setExit(await actions.upgrade({ run: options.run ?? false }))
  })
}

function addMcpCommand(
  program: Command,
  actions: CliActions,
  setExit: SetExit,
): void {
  const mcp = addProjectOptions(
    program
      .command('mcp')
      .description(
        'serve a read-and-run Model Context Protocol server over stdio',
      ),
  ).allowExcessArguments(false)
  mcp.action(async () =>
    setExit(await actions.mcp(projectInput(mcp.opts<ProjectOptions>()))),
  )
}

function addGuideCommand(
  program: Command,
  actions: CliActions,
  setExit: SetExit,
): void {
  program
    .command('guide [topic]')
    .description(
      'print offline guidance for coding agents; lists topics when none is given',
    )
    .allowExcessArguments(false)
    .action(async (topic: string | undefined) => {
      setExit(await actions.guide({ topic }))
    })
}

function addCommands(
  program: Command,
  actions: CliActions,
  setExit: SetExit,
): void {
  addRunCommand(program, actions, setExit, addProjectOptions)
  addStudioCommand(program, actions, setExit)
  addProjectCommands(program, actions, setExit)
  addArchiveCommands(program, actions, setExit)
  addCiCommands(program, actions, setExit)
  addAppsCommand(program, actions, setExit)
  addCacheCommand(program, actions, setExit)
  addDoctorCommand(program, actions, setExit)
  addMcpCommand(program, actions, setExit)
  addExploreCommand(program, actions, setExit, addProjectOptions)
  addUpgradeCommand(program, actions, setExit)
  addGuideCommand(program, actions, setExit)
}

function commandError(
  error: CommanderError,
  program: Command,
  argv: readonly string[],
): Error {
  const message = error.message.replace(/^error: /, '').replace(/\.?$/, '.')
  const command = program.commands.find((item) => item.name() === argv[0])
  const help = command
    ? `Run pickle ${command.name()} --help for usage.`
    : 'Run pickle --help for commands.'
  return new Error(`${message} ${help}`)
}

export function createCliProgram(
  actions: CliActions,
  output: CliProgramOutput = {
    write: (message) => process.stdout.write(message),
  },
): CliProgram {
  let exitCode = 0
  const program = new Command()
    .name('pickle')
    .description('Executable Specifications for web and mobile applications')
    .version(cliPackage.version)
    .allowExcessArguments(false)
    .configureOutput({
      writeOut: (message) => output.write(message),
      writeErr: () => {},
    })
    .exitOverride()

  addCommands(program, actions, (code) => {
    exitCode = code
  })

  return {
    async parse(argv) {
      exitCode = 0
      if (argv.length === 0) {
        program.outputHelp()
        return 0
      }
      try {
        await program.parseAsync([...argv], { from: 'user' })
        return exitCode
      } catch (error) {
        if (!(error instanceof CommanderError)) throw error
        if (error.exitCode === 0) return 0
        throw commandError(error, program, argv)
      }
    },
  }
}
