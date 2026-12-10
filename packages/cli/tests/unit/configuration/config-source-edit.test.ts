import { describe, expect, test } from 'vitest'
import {
  type ConfigValue,
  configChanges,
} from '../../../src/configuration/config-changes'
import { applyConfigSourceEdits } from '../../../src/configuration/config-source-edit'

function edit(source: string, path: string[], value?: ConfigValue): string {
  return applyConfigSourceEdits(
    source,
    [
      value === undefined
        ? { kind: 'remove', path }
        : { kind: 'set', path, value },
    ],
    'pickle.config.ts',
  )
}

const commented = `import type { PickleConfig } from '@pickle-spec/cli'

// Pickle Spec project
export default {
  schemaVersion: 1,
  /* web target */
  executionTargetProfiles: {
    web: {
      adapter: 'web', // built-in adapter
      web: {
        baseUrl: 'http://localhost:3000', // dev server
      },
    },
  },
} satisfies PickleConfig
`

describe('applyConfigSourceEdits', () => {
  test('replaces a value and keeps comments above and inline', () => {
    expect(
      edit(
        commented,
        ['executionTargetProfiles', 'web', 'web', 'baseUrl'],
        'http://127.0.0.1:4100',
      ),
    ).toBe(commented.replace('http://localhost:3000', 'http://127.0.0.1:4100'))
  })

  test('adds a missing nested block and keeps the satisfies clause', () => {
    const result = edit(commented, ['server', 'command'], 'bun run dev')
    expect(result).toBe(
      commented.replace(
        '  },\n} satisfies',
        "  },\n  server: {\n    command: 'bun run dev',\n  },\n} satisfies",
      ),
    )
  })

  test('edits the object inside defineConfig', () => {
    const source = `import { defineConfig } from '@pickle-spec/cli'

export default defineConfig({
  schemaVersion: 1,
  suites: { smoke: { tags: ['@smoke'] } },
})
`
    expect(edit(source, ['suites', 'smoke', 'tags'], ['@smoke', '@fast'])).toBe(
      source.replace("['@smoke']", "['@smoke', '@fast']"),
    )
  })

  test('removes a property', () => {
    const source = `export default {
  schemaVersion: 1,
  links: { jira: 'https://x/{id}' },
}
`
    expect(edit(source, ['links'])).toBe(
      'export default {\n  schemaVersion: 1,\n}\n',
    )
    expect(edit(source, ['missing', 'key'])).toBe(source)
  })

  test('uses double quotes in a file written with double quotes', () => {
    const source = 'export default {\n  "schemaVersion": 1,\n}\n'
    expect(edit(source, ['specifications'], 'features/**/*.feature')).toBe(
      'export default {\n  "schemaVersion": 1,\n  "specifications": "features/**/*.feature",\n}\n',
    )
  })

  test('refuses to replace a value computed by code', () => {
    const source = `export default {
  executionTargetProfiles: {
    web: { adapter: 'web', web: { baseUrl: process.env.BASE_URL ?? 'http://localhost:3000' } },
  },
}
`
    expect(() =>
      edit(source, ['executionTargetProfiles', 'web', 'web', 'baseUrl'], 'x'),
    ).toThrow(
      'executionTargetProfiles.web.web.baseUrl in pickle.config.ts is computed by code',
    )
    expect(
      edit(source, ['executionTargetProfiles', 'web', 'capabilities'], ['a']),
    ).toContain("capabilities: ['a']")
  })

  test('refuses objects built from spreads or other code', () => {
    expect(() =>
      edit('export default { ...base }\n', ['schemaVersion'], 1),
    ).toThrow('uses a spread or computed key')
    expect(() =>
      edit('export default { profiles: make() }\n', ['profiles', 'web'], 1),
    ).toThrow('profiles in pickle.config.ts is computed by code')
    expect(() =>
      edit('const config = {}\nexport default config\n', ['a'], 1),
    ).toThrow('must export an object literal')
  })

  test('returns the source unchanged when there are no edits', () => {
    expect(applyConfigSourceEdits('not parsed', [], 'pickle.config.ts')).toBe(
      'not parsed',
    )
  })
})

describe('configChanges', () => {
  test('lists only changed leaves and removed keys', () => {
    expect(
      configChanges(
        { a: 1, b: { c: 2, d: [1] }, e: true },
        { a: 1, b: { c: 3, d: [1] }, f: 'x' },
      ),
    ).toEqual([
      { kind: 'remove', path: ['e'] },
      { kind: 'set', path: ['b', 'c'], value: 3 },
      { kind: 'set', path: ['f'], value: 'x' },
    ])
  })

  test('replaces arrays and values that change type', () => {
    expect(
      configChanges({ a: [1, 2], b: 'x' }, { a: [2], b: { c: 1 } }),
    ).toEqual([
      { kind: 'set', path: ['a'], value: [2] },
      { kind: 'set', path: ['b'], value: { c: 1 } },
    ])
  })
})
