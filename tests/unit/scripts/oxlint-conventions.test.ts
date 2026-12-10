import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { z } from 'zod'

const repositoryRoot = resolve(import.meta.dir, '../../..')
const oxlintBin = resolve(repositoryRoot, 'node_modules/.bin/oxlint')

const oxlintConfigSchema = z.object({
  rules: z.record(z.string(), z.json()),
  jsPlugins: z.array(z.object({ name: z.string(), specifier: z.string() })),
})

const oxlintReportSchema = z.object({
  diagnostics: z.array(
    z.object({
      code: z.string(),
      filename: z.string(),
      labels: z.array(z.object({ span: z.object({ line: z.number() }) })),
    }),
  ),
})

type OxlintReport = z.infer<typeof oxlintReportSchema>

const fixtures = {
  'packages/cli/src/casts.ts': [
    'type Port = { port: number }',
    'export const inline = (value: unknown) => (value as { port: number }).port',
    'export const inlineArray = (value: unknown) => value as { id: string }[]',
    'export const named = (value: unknown) => (value as Port).port',
    'export function asPort(value: unknown) {',
    '  return value as Port',
    '}',
    'export const asPortArrow = (value: unknown) => value as Port',
    'export const portOf = (value: unknown) => (value as Port).port',
  ].join('\n'),
  'packages/cli/src/choices.ts': [
    "import { oneOf } from './command-value-parsers'",
    "export const reporters = ['default', 'ndjson'] as const",
    "export const inline = oneOf('--reporter', ['default', 'ndjson'] as const)",
    "export const named = oneOf('--reporter', reporters)",
  ].join('\n'),
  'packages/cli/src/names.ts': [
    'export const DEFAULT_TIMEOUT_MS = 1000',
    'export const defaultTimeoutMs = 1000',
    'export const env = { PICKLE_HOME: process.env.PICKLE_HOME }',
    'const { PICKLE_CACHE_ROOT } = process.env',
    'export const cacheRoot = PICKLE_CACHE_ROOT',
  ].join('\n'),
  'packages/cli/src/imports.ts': [
    "import express from 'express'",
    "import { $ } from 'execa'",
    'export { express, $ }',
  ].join('\n'),
  'packages/studio/src/features/runs/raw-controls.tsx': [
    "import { Popover } from '@base-ui/react/popover'",
    'export function Controls() {',
    '  Bun.serve({ fetch: () => new Response() })',
    '  return (',
    '    <div>',
    '      <button type="button">Run</button>',
    '      <input />',
    '      <table />',
    '      <Popover.Root />',
    '    </div>',
    '  )',
    '}',
  ].join('\n'),
  'packages/studio/src/components/ui/button.tsx': [
    "import { Button as Primitive } from '@base-ui/react/button'",
    'export function Button() {',
    '  return <button type="button"><Primitive /></button>',
    '}',
  ].join('\n'),
  'packages/web/src/raw-controls.tsx': [
    'export function Elsewhere() {',
    '  return <button type="button">Not Studio</button>',
    '}',
  ].join('\n'),
}

let fixtureRoot = ''
let report: OxlintReport = { diagnostics: [] }

/** Oxlint can report one restricted import twice, so count each code once per line. */
function codesFor(path: string): string[] {
  const findings = report.diagnostics
    .filter((diagnostic) => diagnostic.filename.endsWith(path))
    .map(
      (diagnostic) => `${diagnostic.labels[0]?.span.line}:${diagnostic.code}`,
    )
  return [...new Set(findings)]
    .map((finding) => finding.split(':').slice(1).join(':'))
    .toSorted()
}

async function writeFixtureConfig(): Promise<void> {
  const config = oxlintConfigSchema.parse(
    await Bun.file(resolve(repositoryRoot, '.oxlintrc.json')).json(),
  )
  const picklePlugin = config.jsPlugins.find(
    (plugin) => plugin.name === 'pickle',
  )
  const rules = Object.fromEntries(
    Object.entries(config.rules).filter(
      ([name]) =>
        name.startsWith('pickle/') || name === 'no-restricted-imports',
    ),
  )
  await Bun.write(
    join(fixtureRoot, '.oxlintrc.json'),
    JSON.stringify({
      categories: { correctness: 'off', suspicious: 'off' },
      plugins: [],
      jsPlugins: [
        {
          name: 'pickle',
          specifier: resolve(repositoryRoot, picklePlugin?.specifier ?? ''),
        },
      ],
      rules,
    }),
  )
}

beforeAll(async () => {
  fixtureRoot = await mkdtemp(join(tmpdir(), 'pickle-oxlint-'))
  for (const [path, source] of Object.entries(fixtures)) {
    const target = join(fixtureRoot, path)
    await mkdir(dirname(target), { recursive: true })
    await Bun.write(target, source)
  }
  await writeFixtureConfig()
  const result = Bun.spawnSync(
    [oxlintBin, '--format', 'json', '-c', '.oxlintrc.json', '.'],
    { cwd: fixtureRoot },
  )
  report = oxlintReportSchema.parse(JSON.parse(result.stdout.toString()))
})

afterAll(async () => {
  await rm(fixtureRoot, { recursive: true, force: true })
})

describe('repository conventions enforced by oxlint', () => {
  test('casts use named types at the point of use', () => {
    expect(codesFor('packages/cli/src/casts.ts')).toEqual([
      'pickle(no-cast-helper)',
      'pickle(no-cast-helper)',
      'pickle(no-cast-helper)',
      'pickle(no-inline-cast-type)',
      'pickle(no-inline-cast-type)',
    ])
  })

  test('CLI choice lists are declared once and passed by name', () => {
    expect(codesFor('packages/cli/src/choices.ts')).toEqual([
      'pickle(no-inline-choice-list)',
    ])
  })

  test('variables are camelCase while external object keys may be CONSTANT_CASE', () => {
    expect(codesFor('packages/cli/src/names.ts')).toEqual([
      'pickle(no-screaming-snake-case)',
    ])
  })

  test('Bun built-ins replace third-party runtime packages', () => {
    expect(codesFor('packages/cli/src/imports.ts')).toEqual([
      'eslint(no-restricted-imports)',
      'eslint(no-restricted-imports)',
    ])
  })

  test('Studio product code uses registry primitives and no Bun.serve host', () => {
    expect(
      codesFor('packages/studio/src/features/runs/raw-controls.tsx'),
    ).toEqual([
      'pickle(studio-ui-primitives)',
      'pickle(studio-ui-primitives)',
      'pickle(studio-ui-primitives)',
      'pickle(studio-ui-primitives)',
      'pickle(studio-ui-primitives)',
    ])
  })

  test('registry primitives and other packages may use raw elements', () => {
    expect(codesFor('packages/studio/src/components/ui/button.tsx')).toEqual([])
    expect(codesFor('packages/web/src/raw-controls.tsx')).toEqual([])
  })
})
