import { sessionNamePattern } from '@pickle-spec/spec'
import {
  defaultExplorationMaxSteps,
  defaultExplorationTimeoutMs,
} from '@pickle-spec/web'
import { type Command, InvalidArgumentError } from 'commander'
import type { CliActions } from '../command-inputs'
import { integer } from '../command-value-parsers'
import { validateChangedSinceRef } from './changed-paths'

interface ExploreOptions {
  config?: string
  extensions?: string
  profile?: string
  session?: string
  maxSteps: number
  timeout: number
  allowRemote?: boolean
  changedSince?: string
  headed?: boolean
}

function sessionName(value: string): string {
  if (!sessionNamePattern.test(value)) {
    throw new InvalidArgumentError(
      '--session requires a session name of letters, digits, hyphens, or underscores',
    )
  }
  return value
}

function changedSinceRef(value: string): string {
  try {
    return validateChangedSinceRef(value)
  } catch (error) {
    throw new InvalidArgumentError(
      error instanceof Error ? error.message : String(error),
    )
  }
}

export function addExploreCommand(
  program: Command,
  actions: CliActions,
  setExit: (code: number) => void,
  addProjectOptions: (command: Command) => Command,
): void {
  const explore = addProjectOptions(
    program
      .command('explore [goal]')
      .description(
        'explore the running application with the model and record findings as a Test run; writes nothing to the project',
      ),
  )
    .option('--profile <id>', 'web execution target profile to explore')
    .option(
      '--session <name>',
      'run the setup Scenario of this session first and explore signed in',
      sessionName,
    )
    .option(
      '--max-steps <n>',
      'maximum explorer turns (each makes at most two model calls)',
      integer('--max-steps', 1),
      defaultExplorationMaxSteps,
    )
    .option(
      '--timeout <ms>',
      'time limit for the exploration in milliseconds',
      integer('--timeout', 1),
      defaultExplorationTimeoutMs,
    )
    .option(
      '--allow-remote',
      'explore a base URL that is not localhost; form submissions are blocked',
    )
    .option(
      '--changed-since <ref>',
      'pass the names of files changed since this git ref (at most 50) to the explorer as a focus hint; it may still explore anywhere',
      changedSinceRef,
    )
    .option('--headed', 'show the browser window')
    .allowExcessArguments(false)
  explore.action(async (goal: string | undefined) => {
    const options = explore.opts<ExploreOptions>()
    setExit(
      await actions.explore({
        configPath: options.config,
        extensionsPath: options.extensions,
        goal,
        profile: options.profile,
        session: options.session,
        maxSteps: options.maxSteps,
        timeoutMs: options.timeout,
        allowRemote: options.allowRemote ?? false,
        changedSince: options.changedSince,
        headed: options.headed ?? false,
      }),
    )
  })
}
