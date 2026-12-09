#!/usr/bin/env bun

import { runGuideCommand } from './agents/guide'
import { runReportCommand } from './ci/github-report'
import type { CliActions } from './command-inputs'
import { createCliProgram } from './command-program'
import { checkProject, migrateProject } from './configuration/project'
import { initializeProject } from './configuration/project-init'
import { runDoctorCommand } from './doctor/doctor'
import { runUpgradeCommand } from './doctor/upgrade'
import { runExploreCommand } from './explore/explore-command'
import { runCacheCommand } from './execution-cache/cache'
import { runMcpCommand } from './mcp/mcp-command'
import { runAppsCommand } from './mobile/apps'
import {
  compareRuns,
  exportRunCommand,
  importRunArchiveCommand,
} from './run/run-archive-commands'
import { runCommand } from './run/run-command'
import { runMergeCommand } from './run/run-merge-command'
import { runWatchCommand } from './run/run-watch'
import { runStudioCommand } from './studio/studio-command'
import { errorMessage } from './terminal/command-error'

const actions: CliActions = {
  run: (input) => (input.watch ? runWatchCommand(input) : runCommand(input)),
  studio: runStudioCommand,
  async init(input) {
    await initializeProject(input)
    return 0
  },
  async check(input) {
    await checkProject({ ...input, report: console.log })
    return 0
  },
  async migrate(input) {
    await migrateProject({ ...input, report: console.log })
    return 0
  },
  compare: compareRuns,
  importArchive: importRunArchiveCommand,
  exportRun: exportRunCommand,
  merge: runMergeCommand,
  report: (input) => runReportCommand(input),
  apps: runAppsCommand,
  cache: runCacheCommand,
  doctor: runDoctorCommand,
  mcp: runMcpCommand,
  explore: (input) => runExploreCommand(input),
  upgrade: (input) => runUpgradeCommand(input),
  guide: runGuideCommand,
}

try {
  process.exitCode = await createCliProgram(actions).parse(Bun.argv.slice(2))
} catch (error) {
  console.error(`ERROR ${errorMessage(error)}`)
  process.exitCode = 2
}
