import { describe, expect, test } from 'vitest'
import type {
  CliActions,
  DoctorCommandInput,
  ExploreCommandInput,
  GuideCommandInput,
  InitCommandInput,
  MergeCommandInput,
  ReportCommandInput,
  RunCommandInput,
  StudioCommandInput,
  UpgradeCommandInput,
} from '../../src/command-inputs'
import { createCliProgram } from '../../src/command-program'

const defaultActions: CliActions = {
  async run() {
    return 0
  },
  async studio() {
    return 0
  },
  async init() {
    return 0
  },
  async check() {
    return 0
  },
  async migrate() {
    return 0
  },
  async compare() {
    return 0
  },
  async importArchive() {
    return 0
  },
  async exportRun() {
    return 0
  },
  async merge() {
    return 0
  },
  async report() {
    return 0
  },
  async apps() {
    return 0
  },
  async cache() {
    return 0
  },
  async doctor() {
    return 0
  },
  async mcp() {
    return 0
  },
  async explore() {
    return 0
  },
  async upgrade() {
    return 0
  },
  async guide() {
    return 0
  },
}

function cliActions(overrides: Partial<CliActions> = {}): CliActions {
  return { ...defaultActions, ...overrides }
}

function program(actions: CliActions = cliActions()) {
  let output = ''
  return {
    cli: createCliProgram(actions, {
      write(message) {
        output += message
      },
    }),
    output: () => output,
  }
}

describe('Commander CLI boundary', () => {
  test('shows top-level help when no command is provided', async () => {
    const { cli, output } = program()

    expect(await cli.parse([])).toBe(0)
    expect(output()).toContain('Usage: pickle [options] [command]')
    expect(output()).toContain('Commands:')
  })

  test('shows command help and package version without running an action', async () => {
    const help = program()
    expect(await help.cli.parse(['--help'])).toBe(0)
    expect(help.output()).toContain('Usage: pickle [options] [command]')
    expect(help.output()).toContain('run [options] [specifications]')
    expect(help.output()).toContain('doctor')

    const version = program()
    expect(await version.cli.parse(['--version'])).toBe(0)
    expect(version.output()).toBe('1.0.2\n')
  })

  test('maps repeated and parsed run options into one typed input', async () => {
    let received: RunCommandInput | undefined
    const { cli } = program(
      cliActions({
        async run(input) {
          received = input
          return 0
        },
      }),
    )

    await cli.parse([
      'run',
      'features/**/*.feature',
      '--profile',
      'chromium',
      '--profile',
      'android',
      '--state',
      'active',
      '--state',
      'draft',
      '--shard',
      '2/3',
      '--concurrency',
      '4',
      '--output',
      'json=run.json',
      '--output',
      'junit=run.xml',
      '--application-output',
      'stdout',
      '--application-output',
      'stderr',
    ])

    expect(received).toMatchObject({
      pattern: 'features/**/*.feature',
      profiles: ['chromium', 'android'],
      selection: {
        states: ['active', 'draft'],
        shard: { index: 2, total: 3 },
      },
      concurrency: 4,
      outputs: [
        { format: 'json', path: 'run.json' },
        { format: 'junit', path: 'run.xml' },
      ],
      applicationOutput: { stdout: true, stderr: true },
    })
    expect(received?.selection).toEqual({
      states: ['active', 'draft'],
      shard: { index: 2, total: 3 },
    })
  })

  test('does not override suite filters with absent command options', async () => {
    let received: RunCommandInput | undefined
    const { cli } = program(
      cliActions({
        async run(input) {
          received = input
          return 0
        },
      }),
    )

    await cli.parse(['run', '--suite', 'smoke'])

    expect(received?.selection).toEqual({})
  })

  test('maps the visual snapshot flags to one snapshot mode', async () => {
    const received: Array<RunCommandInput['snapshots']> = []
    const { cli } = program(
      cliActions({
        async run(input) {
          received.push(input.snapshots)
          return 0
        },
      }),
    )

    await cli.parse(['run'])
    await cli.parse(['run', '--update-snapshots'])
    await cli.parse(['run', '--ignore-snapshots'])

    expect(received).toEqual([undefined, 'update', 'ignore'])
  })

  test('maps change-aware selection and flake control flags', async () => {
    const received: RunCommandInput[] = []
    const { cli } = program(
      cliActions({
        async run(input) {
          received.push(input)
          return 0
        },
      }),
    )

    await cli.parse([
      'run',
      '--changed-since',
      'origin/main',
      '--max-failures',
      '2',
      '--repeat-each',
      '3',
    ])
    await cli.parse(['run', '--last-failed'])

    expect(received[0]).toMatchObject({
      changedSince: 'origin/main',
      maxFailures: 2,
      repeatEach: 3,
    })
    expect(received[0]?.lastFailed).toBeUndefined()
    expect(received[1]).toMatchObject({ lastFailed: true })
  })

  test('rejects change-aware selection flags that contradict another selection', async () => {
    const { cli } = program()
    const conflicts: Array<[string[], string]> = [
      [
        ['--last-failed', '--rerun', 'run-1'],
        "option '--last-failed' cannot be used with option '--rerun <id>'",
      ],
      [
        ['--last-failed', '--failures'],
        "option '--last-failed' cannot be used with option '--failures'",
      ],
      [
        ['--last-failed', '--changed-since', 'main'],
        "option '--last-failed' cannot be used with option '--changed-since <ref>'",
      ],
      [
        ['--last-failed', '--watch'],
        "option '--last-failed' cannot be used with option '-w, --watch'",
      ],
      [
        ['--changed-since', 'main', '--rerun', 'run-1'],
        "option '--changed-since <ref>' cannot be used with option '--rerun <id>'",
      ],
      [
        ['--changed-since', 'main', '--watch'],
        "option '--changed-since <ref>' cannot be used with option '-w, --watch'",
      ],
    ]
    for (const [flags, message] of conflicts) {
      await expect(cli.parse(['run', ...flags])).rejects.toThrow(message)
    }
    await expect(
      cli.parse(['run', '--changed-since', '--output=/tmp/x']),
    ).rejects.toThrow('looks like an option')
    await expect(cli.parse(['run', '--max-failures', '0'])).rejects.toThrow(
      '--max-failures requires an integer greater than or equal to 1',
    )
    await expect(cli.parse(['run', '--repeat-each', '0'])).rejects.toThrow(
      '--repeat-each requires an integer greater than or equal to 1',
    )
  })

  test('maps the upgrade run flag', async () => {
    const received: UpgradeCommandInput[] = []
    const { cli } = program(
      cliActions({
        async upgrade(input) {
          received.push(input)
          return 0
        },
      }),
    )

    await cli.parse(['upgrade'])
    await cli.parse(['upgrade', '--run'])

    expect(received).toEqual([{ run: false }, { run: true }])
  })

  test('preserves the negated Studio open option', async () => {
    let received: StudioCommandInput | undefined
    const { cli } = program(
      cliActions({
        async studio(input) {
          received = input
          return 0
        },
      }),
    )

    await cli.parse(['studio', '--no-open', '--port', '0'])

    expect(received).toEqual({ open: false, port: 0 })
  })

  test('rejects conflicts, invalid values, and unknown commands', async () => {
    const { cli } = program()

    await expect(
      cli.parse(['run', '--refresh-cache', '--cache-only']),
    ).rejects.toThrow(
      "option '--refresh-cache' cannot be used with option '--cache-only'",
    )
    await expect(
      cli.parse(['run', '--update-snapshots', '--ignore-snapshots']),
    ).rejects.toThrow(
      "option '--update-snapshots' cannot be used with option '--ignore-snapshots'",
    )
    await expect(cli.parse(['run', '--concurrency', '0'])).rejects.toThrow(
      '--concurrency requires an integer greater than or equal to 1',
    )
    await expect(cli.parse(['unknown'])).rejects.toThrow(
      "unknown command 'unknown'. Run pickle --help for commands.",
    )
    await expect(cli.parse(['init', '--url', 'localhost'])).rejects.toThrow(
      '--url requires a full URL, such as http://localhost:3000. Run pickle init --help for usage.',
    )
  })

  test('maps init options with web defaults', async () => {
    let received: InitCommandInput | undefined
    const { cli } = program(
      cliActions({
        async init(input) {
          received = input
          return 0
        },
      }),
    )

    await cli.parse(['init'])
    expect(received).toEqual({ yes: false, adapter: 'web' })

    await cli.parse([
      'init',
      '--yes',
      '--url',
      'http://localhost:5173',
      '--model',
      'google/gemini-3.6-flash',
      '--adapter',
      'custom',
    ])
    expect(received).toEqual({
      yes: true,
      url: 'http://localhost:5173',
      model: 'google/gemini-3.6-flash',
      adapter: 'custom',
    })
  })

  test('maps watch mode and the CI workflow provider', async () => {
    let run: RunCommandInput | undefined
    let init: InitCommandInput | undefined
    const { cli } = program(
      cliActions({
        async run(input) {
          run = input
          return 0
        },
        async init(input) {
          init = input
          return 0
        },
      }),
    )

    await cli.parse(['run', '--watch', '--tag', '@smoke'])
    expect(run).toMatchObject({
      watch: true,
      selection: { tagExpression: '@smoke' },
    })

    await cli.parse(['init', '--ci', 'github'])
    expect(init).toEqual({ yes: false, adapter: 'web', ci: 'github' })
    await cli.parse(['init', '--ci', 'gitlab'])
    expect(init).toEqual({ yes: false, adapter: 'web', ci: 'gitlab' })
    await expect(cli.parse(['init', '--ci', 'bitbucket'])).rejects.toThrow(
      '--ci requires github, gitlab',
    )
  })

  test('maps the agent client and the guide topic', async () => {
    let init: InitCommandInput | undefined
    let guide: GuideCommandInput | undefined
    const { cli } = program(
      cliActions({
        async init(input) {
          init = input
          return 0
        },
        async guide(input) {
          guide = input
          return 0
        },
      }),
    )

    await cli.parse(['init', '--yes', '--agent', 'claude'])
    expect(init).toEqual({ yes: true, adapter: 'web', agent: 'claude' })
    await expect(cli.parse(['init', '--agent', 'vscode'])).rejects.toThrow(
      '--agent requires claude, cursor, codex',
    )
    await cli.parse(['guide'])
    expect(guide).toEqual({ topic: undefined })
    await cli.parse(['guide', 'debugging'])
    expect(guide).toEqual({ topic: 'debugging' })
  })

  test('maps merge archives and repeated outputs', async () => {
    let received: MergeCommandInput | undefined
    const { cli } = program(
      cliActions({
        async merge(input) {
          received = input
          return 0
        },
      }),
    )

    await cli.parse([
      'merge',
      'a.json',
      'b.json',
      '--output',
      'junit=out.xml',
      '--output',
      'markdown=summary.md',
      '--force',
    ])

    expect(received).toMatchObject({
      archivePaths: ['a.json', 'b.json'],
      outputs: [
        { format: 'junit', path: expect.stringMatching(/out\.xml$/) },
        { format: 'markdown', path: expect.stringMatching(/summary\.md$/) },
      ],
      force: true,
      allArtifacts: false,
    })
    await expect(cli.parse(['merge'])).rejects.toThrow(
      "missing required argument 'archives'",
    )
  })

  test('maps report github options and rejects other targets', async () => {
    let received: ReportCommandInput | undefined
    const { cli } = program(
      cliActions({
        async report(input) {
          received = input
          return 0
        },
      }),
    )

    await cli.parse(['report', 'github'])
    expect(received).toEqual({ target: 'github', comment: false })

    await cli.parse([
      'report',
      'github',
      'run-1',
      '--comment',
      '--comment-key',
      'e2e',
      '--report-url',
      'https://github.com/acme/app/actions/runs/1',
    ])
    expect(received).toEqual({
      target: 'github',
      runId: 'run-1',
      comment: true,
      commentKey: 'e2e',
      reportUrl: 'https://github.com/acme/app/actions/runs/1',
    })

    await cli.parse(['report', 'github', '--report-url', ''])
    expect(received?.reportUrl).toBeUndefined()

    await expect(cli.parse(['report', 'gitlab'])).rejects.toThrow(
      'report target requires github',
    )
    await expect(
      cli.parse(['report', 'github', '--report-url', 'not a url']),
    ).rejects.toThrow('--report-url requires a full URL')
  })

  test('maps --changed-since and refuses an option-like ref before exploring', async () => {
    const received: ExploreCommandInput[] = []
    const { cli } = program(
      cliActions({
        async explore(input) {
          received.push(input)
          return 0
        },
      }),
    )
    await cli.parse(['explore', '--changed-since', 'origin/main'])
    expect(received.at(-1)?.changedSince).toBe('origin/main')
    await expect(
      cli.parse(['explore', '--changed-since=--output=/tmp/x']),
    ).rejects.toThrow('looks like an option')
    await expect(
      cli.parse(['explore', '--changed-since', 'main branch']),
    ).rejects.toThrow('is not a valid git ref')
    expect(received).toHaveLength(1)
  })

  test('maps explore options with bounded defaults', async () => {
    let received: ExploreCommandInput | undefined
    const { cli } = program(
      cliActions({
        async explore(input) {
          received = input
          return 0
        },
      }),
    )

    await cli.parse(['explore'])
    expect(received).toEqual({
      maxSteps: 20,
      timeoutMs: 300_000,
      allowRemote: false,
      headed: false,
    })

    await cli.parse([
      'explore',
      'add two notebooks to the cart',
      '--profile',
      'web',
      '--session',
      'admin',
      '--max-steps',
      '5',
      '--timeout',
      '60000',
      '--allow-remote',
      '--headed',
      '--config',
      'pickle.ci.jsonc',
    ])
    expect(received).toEqual({
      configPath: 'pickle.ci.jsonc',
      goal: 'add two notebooks to the cart',
      profile: 'web',
      session: 'admin',
      maxSteps: 5,
      timeoutMs: 60_000,
      allowRemote: true,
      headed: true,
    })

    await expect(cli.parse(['explore', '--max-steps', '0'])).rejects.toThrow(
      '--max-steps requires an integer greater than or equal to 1',
    )
    await expect(
      cli.parse(['explore', '--session', 'not a name']),
    ).rejects.toThrow('--session requires a session name')
  })

  test('maps doctor options and leaves the update and model checks off by default', async () => {
    const received: DoctorCommandInput[] = []
    const { cli } = program(
      cliActions({
        async doctor(input) {
          received.push(input)
          return 0
        },
      }),
    )

    await cli.parse(['doctor'])
    await cli.parse(['doctor', '--verbose', '--check-updates'])
    await cli.parse(['doctor', '--check-model'])

    expect(received).toEqual([
      { verbose: false, checkUpdates: false, checkModel: false },
      { verbose: true, checkUpdates: true, checkModel: false },
      { verbose: false, checkUpdates: false, checkModel: true },
    ])
  })

  test('returns the selected action exit code', async () => {
    const { cli } = program(
      cliActions({
        async cache(input) {
          expect(input).toEqual({ operation: 'inspect' })
          return 7
        },
      }),
    )

    expect(await cli.parse(['cache', 'inspect'])).toBe(7)
  })
})
