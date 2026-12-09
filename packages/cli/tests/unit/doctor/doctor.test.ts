import { expect, test } from 'vitest'
import type { PickleConfig } from '../../../src/configuration/config'
import {
  formatDoctorReport,
  runDoctorCommand,
} from '../../../src/doctor/doctor'

const customConfig: PickleConfig = {
  schemaVersion: 1,
  projectId: 'device-lab-app',
  executionTargetProfiles: {
    custom: { adapter: 'company-device-lab' },
  },
}

const silentProgress = {
  start() {},
  update() {},
  stop() {},
}

const runtime = {
  cliVersion: '1.5.3',
  bunVersion: '1.4.2',
  platform: 'linux',
  arch: 'x64',
}
const runtimeLine = 'Pickle Spec CLI 1.5.3 · Bun 1.4.2 · linux x64'

/** Doctor without --check-updates: any registry lookup fails the test. */
const offlineAbout = {
  runtime,
  async checkForUpdate(): Promise<never> {
    throw new Error('doctor must not check for updates without the flag')
  },
  async packageManager(): Promise<never> {
    throw new Error('doctor must not detect the package manager')
  },
  async checkModels(): Promise<never> {
    throw new Error('doctor must not call a model without --check-model')
  },
}

test('validates statically before diagnosing and reports unchecked custom adapters', async () => {
  const calls: string[] = []
  const output: string[] = []
  const exitCode = await runDoctorCommand(
    { verbose: false, checkUpdates: false, checkModel: false },
    {
      cwd: '/project',
      async check() {
        calls.push('check')
      },
      async load() {
        calls.push('load')
        return customConfig
      },
      async setup() {
        calls.push('setup')
        return []
      },
      async diagnose() {
        calls.push('diagnose')
        return {
          ready: true,
          diagnostics: [],
          uncheckedProfileIds: ['custom'],
        }
      },
      ...offlineAbout,
      color: false,
      progress: {
        start() {
          calls.push('progress:start')
        },
        update() {
          calls.push('progress:update')
        },
        stop() {
          calls.push('progress:stop')
        },
      },
      report(message) {
        output.push(message)
      },
    },
  )

  expect(exitCode).toBe(0)
  expect(calls).toEqual([
    'progress:start',
    'check',
    'load',
    'progress:update',
    'setup',
    'diagnose',
    'progress:stop',
  ])
  expect(output).toEqual([
    runtimeLine,
    '',
    '1/1 check passed. No issues detected.',
    '1 automatic check skipped because no probe is available.',
    'Use the --verbose flag to see details about passed checks.',
    '',
    '○ Profile "custom"',
    '  Automatic environment checks are not available for this profile.',
  ])
})

test('renders remediation and returns 2 for blocked environments', async () => {
  const report = {
    ready: false,
    diagnostics: [
      {
        profileIds: ['android'],
        diagnostic: {
          id: 'mobile.android-emulator',
          kind: 'blocked' as const,
          message: 'Android Emulator is not ready',
          remediation: [{ summary: 'Boot an Android Emulator' }] as const,
        },
      },
    ],
    uncheckedProfileIds: [],
  }
  const output: string[] = []
  const exitCode = await runDoctorCommand(
    { verbose: false, checkUpdates: false, checkModel: false },
    {
      cwd: '/project',
      async check() {},
      async load() {
        return customConfig
      },
      async setup() {
        return []
      },
      async diagnose() {
        return report
      },
      ...offlineAbout,
      color: false,
      progress: silentProgress,
      report(message) {
        output.push(message)
      },
    },
  )

  expect(exitCode).toBe(2)
  expect(output).toEqual(
    formatDoctorReport(report, {
      color: false,
      verbose: false,
      about: { runtime, packageManager: 'npm' },
    }),
  )
  expect(output).toContain('Advice:')
  expect(output).toContain('  Boot an Android Emulator')
})

test('shows passed checks and semantic colors only when requested', () => {
  const report = {
    ready: true,
    diagnostics: [
      {
        profileIds: ['web'],
        diagnostic: {
          id: 'web.local-browser',
          kind: 'ready' as const,
          message: 'Local Chrome launched and closed successfully',
        },
      },
    ],
    uncheckedProfileIds: [],
  }

  expect(formatDoctorReport(report)).toEqual([
    '2/2 checks passed. No issues detected.',
    'Use the --verbose flag to see details about passed checks.',
  ])
  const verbose = formatDoctorReport(report, { color: true, verbose: true })
  expect(verbose.join('\n')).toContain('\u001b[32m✔\u001b[39m Local browser')
  expect(verbose.join('\n')).toContain('[profile: web]')
  expect(verbose.join('\n')).not.toContain('--verbose')
})

test('reports invalid project files together with setup and environment checks', async () => {
  let stopped = false
  const output: string[] = []

  const exitCode = await runDoctorCommand(
    { verbose: false, checkUpdates: false, checkModel: false },
    {
      cwd: '/project',
      async check() {
        throw new Error(
          'Specification path "features/**/*.feature" matches no files',
        )
      },
      async load() {
        return customConfig
      },
      async setup() {
        return [
          {
            profileIds: ['web'],
            diagnostic: {
              id: 'web.model-credential',
              kind: 'blocked',
              message: 'No API key for model "anthropic/claude-sonnet-4-6"',
              remediation: [{ summary: 'Set ANTHROPIC_API_KEY in .env' }],
            },
          },
        ]
      },
      async diagnose() {
        return { ready: true, diagnostics: [], uncheckedProfileIds: [] }
      },
      ...offlineAbout,
      color: false,
      progress: {
        start() {},
        update() {},
        stop() {
          stopped = true
        },
      },
      report(message) {
        output.push(message)
      },
    },
  )

  expect(exitCode).toBe(2)
  expect(stopped).toBe(true)
  expect(output).toEqual([
    runtimeLine,
    '',
    '0/2 checks passed. 2 checks failed. Possible issues detected:',
    '',
    '✖ Project files',
    '  Specification path "features/**/*.feature" matches no files',
    'Advice:',
    '  Correct the file named above, then run pickle doctor again.',
    '✖ Model API key [profile: web]',
    '  No API key for model "anthropic/claude-sonnet-4-6"',
    'Advice:',
    '  Set ANTHROPIC_API_KEY in .env',
  ])
})

test('skips environment checks when the configuration cannot load', async () => {
  const output: string[] = []

  const exitCode = await runDoctorCommand(
    { verbose: false, checkUpdates: false, checkModel: false },
    {
      cwd: '/project',
      async check() {
        throw new Error('Invalid configuration pickle.config.jsonc')
      },
      async load() {
        throw new Error('Invalid configuration pickle.config.jsonc')
      },
      async setup() {
        throw new Error('Setup checks must not run')
      },
      async diagnose() {
        throw new Error('Environment checks must not run')
      },
      ...offlineAbout,
      color: false,
      progress: silentProgress,
      report(message) {
        output.push(message)
      },
    },
  )

  expect(exitCode).toBe(2)
  expect(output[0]).toBe(runtimeLine)
  expect(output[2]).toBe(
    '0/1 check passed. 1 check failed. Possible issue detected:',
  )
  expect(output).toContain('  Invalid configuration pickle.config.jsonc')
})

test('suggests a project id without failing the project', async () => {
  const output: string[] = []
  const { projectId: _projectId, ...checkoutConfig } = customConfig

  const exitCode = await runDoctorCommand(
    { verbose: false, checkUpdates: false, checkModel: false },
    {
      cwd: '/project',
      async check() {},
      async load() {
        return checkoutConfig
      },
      async setup() {
        return []
      },
      async diagnose() {
        return { ready: true, diagnostics: [], uncheckedProfileIds: [] }
      },
      ...offlineAbout,
      color: false,
      progress: silentProgress,
      report(message) {
        output.push(message)
      },
    },
  )

  expect(exitCode).toBe(0)
  expect(output).toContain('! Execution cache is kept per checkout')
  expect(output.join('\n')).toContain('Add a unique "projectId"')
})
