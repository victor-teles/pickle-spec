import { describe, expect, test } from 'vitest'
import {
  applyJsoncEdits,
  type JsoncValue,
  jsoncChanges,
} from '../../../src/configuration/jsonc-edit'

function edit(source: string, path: string[], value?: JsoncValue): string {
  return applyJsoncEdits(source, [
    value === undefined
      ? { kind: 'remove', path }
      : { kind: 'set', path, value },
  ])
}

describe('applyJsoncEdits', () => {
  test('replaces a value and keeps comments above and inline', () => {
    const source = `{
  // Pickle Spec project
  "schemaVersion": 1,
  /* web target */
  "executionTargetProfiles": {
    "web": {
      "adapter": "web", // built-in adapter
      "web": {
        "baseUrl": "http://localhost:3000", // dev server
      },
    },
  },
}
`
    expect(
      edit(
        source,
        ['executionTargetProfiles', 'web', 'web', 'baseUrl'],
        'http://127.0.0.1:4100',
      ),
    ).toBe(source.replace('http://localhost:3000', 'http://127.0.0.1:4100'))
  })

  test('adds a missing nested block after a trailing comma', () => {
    const source = `{
  "schemaVersion": 1, // version
  "executionTargetProfiles": {
    "web": { "adapter": "web", "web": { "baseUrl": "http://localhost:3000" } },
  },
}
`
    expect(edit(source, ['server', 'command'], 'bun run dev')).toBe(`{
  "schemaVersion": 1, // version
  "executionTargetProfiles": {
    "web": { "adapter": "web", "web": { "baseUrl": "http://localhost:3000" } },
  },
  "server": {
    "command": "bun run dev"
  },
}
`)
  })

  test('adds a property after an inline comment without moving it', () => {
    const source = `{
  "schemaVersion": 1 // keep me here
}
`
    expect(edit(source, ['server'], { url: 'http://localhost:3000' })).toBe(`{
  "schemaVersion": 1, // keep me here
  "server": {
    "url": "http://localhost:3000"
  }
}
`)
  })

  test('creates nested objects inside an empty object', () => {
    expect(edit('{}\n', ['server', 'command'], 'bun run dev')).toBe(
      `{
  "server": {
    "command": "bun run dev"
  }
}
`,
    )
  })

  test('keeps a single-line file on one line where possible', () => {
    expect(edit('{"schemaVersion":1}', ['links'], { jira: 'https://x/{id}' }))
      .toBe(`{"schemaVersion":1, "links": {
  "jira": "https://x/{id}"
}}`)
  })

  test('removes the last property and its separating comma', () => {
    const source = `{
  "command": "bun run dev", // starts the app
  "url": "http://localhost:3000" // waits for it
}
`
    expect(edit(source, ['url'])).toBe(`{
  "command": "bun run dev" // starts the app
}
`)
  })

  test('removes a middle property with its own line and trailing comment', () => {
    const source = `{
  "command": "bun run dev", // starts the app
  "port": 3000, // old port
  "url": "http://localhost:3000"
}
`
    expect(edit(source, ['port'])).toBe(`{
  "command": "bun run dev", // starts the app
  "url": "http://localhost:3000"
}
`)
  })

  test('removes a property from a single-line object', () => {
    expect(edit('{"a": 1, "b": 2}', ['a'])).toBe('{"b": 2}')
    expect(edit('{"a": 1, "b": 2}', ['b'])).toBe('{"a": 1}')
  })

  test('ignores braces and comment markers inside strings', () => {
    const source = `{
  "url": "http://x/{id}//not-a-comment", /* real comment */
  "name": "a\\"b"
}`
    expect(edit(source, ['name'], 'c')).toBe(source.replace('"a\\"b"', '"c"'))
  })

  test('uses the indentation of the file', () => {
    const source = '{\n\t"a": {\n\t\t"b": 1\n\t}\n}\n'
    expect(edit(source, ['a', 'c'], 2)).toBe(
      '{\n\t"a": {\n\t\t"b": 1,\n\t\t"c": 2\n\t}\n}\n',
    )
  })

  test('rejects text that is not a JSONC object', () => {
    expect(() => edit('[1]', ['a'], 1)).toThrow('JSONC object')
    expect(() => edit('{"a": }', ['a'], 1)).toThrow('Unexpected token')
  })
})

describe('jsoncChanges', () => {
  test('lists only changed leaves and removed keys', () => {
    expect(
      jsoncChanges(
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
      jsoncChanges({ a: [1, 2], b: 'x' }, { a: [2], b: { c: 1 } }),
    ).toEqual([
      { kind: 'set', path: ['a'], value: [2] },
      { kind: 'set', path: ['b'], value: { c: 1 } },
    ])
  })
})
