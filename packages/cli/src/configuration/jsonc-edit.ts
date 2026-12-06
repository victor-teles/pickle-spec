import { z } from 'zod'

/**
 * A minimal JSONC editor that changes single values in place. Text outside the
 * edited value (comments, blank lines, indentation, trailing commas) is kept,
 * so Studio can write `pickle.config.jsonc` without reformatting the file.
 */

export type JsoncPath = readonly string[]

export type JsoncValue =
  | string
  | number
  | boolean
  | null
  | readonly JsoncValue[]
  | { readonly [key: string]: JsoncValue }

export type JsoncEdit =
  | { kind: 'set'; path: JsoncPath; value: JsoncValue }
  | { kind: 'remove'; path: JsoncPath }

type JsoncNode = JsoncObjectNode | JsoncScalarNode

type JsoncObjectNode = {
  kind: 'object'
  start: number
  end: number
  properties: JsoncProperty[]
}

type JsoncScalarNode = { kind: 'other'; start: number; end: number }

type JsoncProperty = {
  key: string
  keyStart: number
  value: JsoncNode
  /** Offset of the comma that follows the value, when one exists. */
  comma?: number
}

class JsoncScanner {
  index = 0

  constructor(readonly source: string) {}

  fail(message: string): never {
    throw new Error(`${message} at offset ${this.index}`)
  }

  skipTrivia(): void {
    const { source } = this
    while (this.index < source.length) {
      const character = source[this.index]
      if (character === ' ' || character === '\t' || character === '\n') {
        this.index++
      } else if (character === '\r') {
        this.index++
      } else if (source.startsWith('//', this.index)) {
        const newline = source.indexOf('\n', this.index)
        this.index = newline === -1 ? source.length : newline
      } else if (source.startsWith('/*', this.index)) {
        const closing = source.indexOf('*/', this.index + 2)
        if (closing === -1) this.fail('Unterminated block comment')
        this.index = closing + 2
      } else {
        return
      }
    }
  }

  stringEnd(): number {
    const { source } = this
    for (let index = this.index + 1; index < source.length; index++) {
      if (source[index] === '\\') index++
      else if (source[index] === '"') return index + 1
    }
    return this.fail('Unterminated string')
  }

  value(): JsoncNode {
    this.skipTrivia()
    const character = this.source[this.index]
    if (character === '{') return this.object()
    if (character === '[') return this.array()
    const start = this.index
    if (character === '"') {
      this.index = this.stringEnd()
      return { kind: 'other', start, end: this.index }
    }
    const match = /^(?:true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(
      this.source.slice(start),
    )
    if (!match) this.fail('Unexpected token')
    this.index += match[0].length
    return { kind: 'other', start, end: this.index }
  }

  array(): JsoncNode {
    const start = this.index
    this.index++
    for (;;) {
      this.skipTrivia()
      if (this.source[this.index] === ']') break
      this.value()
      this.skipTrivia()
      if (this.source[this.index] === ',') this.index++
      else if (this.source[this.index] !== ']') this.fail('Expected , or ]')
    }
    this.index++
    return { kind: 'other', start, end: this.index }
  }

  object(): JsoncObjectNode {
    const start = this.index
    const properties: JsoncProperty[] = []
    this.index++
    for (;;) {
      this.skipTrivia()
      if (this.source[this.index] === '}') break
      if (this.source[this.index] !== '"') this.fail('Expected a property name')
      const keyStart = this.index
      this.index = this.stringEnd()
      const key = z
        .string()
        .parse(JSON.parse(this.source.slice(keyStart, this.index)))
      this.skipTrivia()
      if (this.source[this.index] !== ':') this.fail('Expected :')
      this.index++
      const property: JsoncProperty = { key, keyStart, value: this.value() }
      properties.push(property)
      this.skipTrivia()
      if (this.source[this.index] === ',') {
        property.comma = this.index
        this.index++
      } else if (this.source[this.index] !== '}') {
        this.fail('Expected , or }')
      }
    }
    this.index++
    return { kind: 'object', start, end: this.index, properties }
  }
}

function parseRoot(source: string): JsoncObjectNode {
  const scanner = new JsoncScanner(source)
  scanner.skipTrivia()
  if (source[scanner.index] !== '{') {
    throw new Error('Configuration must be a JSONC object')
  }
  const root = scanner.object()
  scanner.skipTrivia()
  if (scanner.index !== source.length) scanner.fail('Unexpected content')
  return root
}

function lineStart(source: string, offset: number): number {
  return source.lastIndexOf('\n', offset - 1) + 1
}

function lineIndent(source: string, offset: number): string {
  const start = lineStart(source, offset)
  return /^[ \t]*/.exec(source.slice(start))?.[0] ?? ''
}

function startsLine(source: string, offset: number): boolean {
  return source.slice(lineStart(source, offset), offset).trim() === ''
}

function indentUnit(source: string): string {
  const match = /\n([ \t]+)"/.exec(source)
  return match?.[1] ?? '  '
}

/** End of trailing spaces and comments on the same line, before its newline. */
function sameLineTrailingEnd(source: string, offset: number): number {
  let index = offset
  for (;;) {
    while (source[index] === ' ' || source[index] === '\t') index++
    if (source.startsWith('//', index)) {
      const newline = source.indexOf('\n', index)
      return newline === -1 ? source.length : newline
    }
    if (source.startsWith('/*', index)) {
      const closing = source.indexOf('*/', index + 2)
      const end = closing === -1 ? source.length : closing + 2
      if (source.slice(index, end).includes('\n')) return offset
      index = end
      continue
    }
    return index
  }
}

function endsLine(source: string, offset: number): boolean {
  const character = source[offset]
  return character === undefined || character === '\n' || character === '\r'
}

function formatValue(value: JsoncValue, indent: string, unit: string): string {
  return JSON.stringify(value, null, unit).replaceAll('\n', `\n${indent}`)
}

function nestedValue(path: JsoncPath, value: JsoncValue): JsoncValue {
  return path.reduceRight<JsoncValue>((inner, key) => ({ [key]: inner }), value)
}

function replaceRange(
  source: string,
  start: number,
  end: number,
  text: string,
): string {
  return source.slice(0, start) + text + source.slice(end)
}

function propertyIndent(source: string, node: JsoncObjectNode): string {
  const first = node.properties[0]
  if (first && startsLine(source, first.keyStart)) {
    return lineIndent(source, first.keyStart)
  }
  return lineIndent(source, node.start) + indentUnit(source)
}

function insertProperty(
  source: string,
  node: JsoncObjectNode,
  key: string,
  value: JsoncValue,
): string {
  const unit = indentUnit(source)
  const indent = propertyIndent(source, node)
  const entry = `${JSON.stringify(key)}: ${formatValue(value, indent, unit)}`
  const last = node.properties.at(-1)
  if (!last) {
    const closingIndent = lineIndent(source, node.start)
    const inner = source.slice(node.start + 1, node.end - 1)
    const closing = inner.includes('\n') ? '' : `\n${closingIndent}`
    return replaceRange(
      source,
      node.start + 1,
      node.start + 1,
      `\n${indent}${entry}${closing}`,
    )
  }
  const multiline = startsLine(source, last.keyStart)
  if (!multiline) {
    const inlineEntry = `${JSON.stringify(key)}: ${formatValue(value, lineIndent(source, node.start), unit)}`
    if (last.comma !== undefined) {
      return replaceRange(
        source,
        last.comma + 1,
        last.comma + 1,
        ` ${inlineEntry},`,
      )
    }
    return replaceRange(
      source,
      last.value.end,
      last.value.end,
      `, ${inlineEntry}`,
    )
  }
  const anchor = last.comma === undefined ? last.value.end : last.comma + 1
  const trailingEnd = sameLineTrailingEnd(source, anchor)
  const insertAt = endsLine(source, trailingEnd) ? trailingEnd : anchor
  const inserted =
    last.comma === undefined ? `\n${indent}${entry}` : `\n${indent}${entry},`
  const withEntry = replaceRange(source, insertAt, insertAt, inserted)
  if (last.comma !== undefined) return withEntry
  return replaceRange(withEntry, last.value.end, last.value.end, ',')
}

function removeProperty(
  source: string,
  node: JsoncObjectNode,
  index: number,
): string {
  const property = node.properties[index]
  if (!property) return source
  const ownLine = startsLine(source, property.keyStart)
  const valueEnd =
    property.comma === undefined ? property.value.end : property.comma + 1
  const trailingEnd = sameLineTrailingEnd(source, valueEnd)
  if (property.comma !== undefined) {
    if (ownLine && endsLine(source, trailingEnd)) {
      const start = lineStart(source, property.keyStart)
      const newline = source.indexOf('\n', trailingEnd)
      return replaceRange(
        source,
        start,
        newline === -1 ? source.length : newline + 1,
        '',
      )
    }
    let end = valueEnd
    while (source[end] === ' ' || source[end] === '\t') end++
    return replaceRange(source, property.keyStart, end, '')
  }
  const end = endsLine(source, trailingEnd) ? trailingEnd : property.value.end
  const previous = node.properties[index - 1]
  if (!ownLine) {
    const start = previous?.comma ?? property.keyStart
    return replaceRange(source, start, property.value.end, '')
  }
  const start = Math.max(
    lineStart(source, property.keyStart) - 1,
    node.start + 1,
  )
  const withoutProperty = replaceRange(source, start, end, '')
  if (previous?.comma === undefined) return withoutProperty
  return replaceRange(withoutProperty, previous.comma, previous.comma + 1, '')
}

function setPath(
  source: string,
  path: JsoncPath,
  value: JsoncValue | undefined,
): string {
  let node: JsoncObjectNode = parseRoot(source)
  for (let depth = 0; depth < path.length; depth++) {
    const key = path[depth] ?? ''
    const index = node.properties.findIndex((item) => item.key === key)
    const property = node.properties[index]
    const isLast = depth === path.length - 1
    if (!property) {
      if (value === undefined) return source
      return insertProperty(
        source,
        node,
        key,
        nestedValue(path.slice(depth + 1), value),
      )
    }
    if (isLast) {
      if (value === undefined) return removeProperty(source, node, index)
      const indent = lineIndent(source, property.keyStart)
      return replaceRange(
        source,
        property.value.start,
        property.value.end,
        formatValue(value, indent, indentUnit(source)),
      )
    }
    if (property.value.kind !== 'object') {
      if (value === undefined) return source
      const indent = lineIndent(source, property.keyStart)
      return replaceRange(
        source,
        property.value.start,
        property.value.end,
        formatValue(
          nestedValue(path.slice(depth + 1), value),
          indent,
          indentUnit(source),
        ),
      )
    }
    node = property.value
  }
  throw new Error('A JSONC edit needs a property path')
}

/** Applies edits in order. Each edit leaves text outside its value untouched. */
export function applyJsoncEdits(
  source: string,
  edits: readonly JsoncEdit[],
): string {
  return edits.reduce(
    (current, edit) =>
      setPath(current, edit.path, edit.kind === 'set' ? edit.value : undefined),
    source,
  )
}

const jsoncObjectSchema = z.record(z.string(), z.json())

function isPlainObject(
  value: JsoncValue | undefined,
): value is { readonly [key: string]: JsoncValue } {
  return jsoncObjectSchema.safeParse(value).success
}

/**
 * Lists the smallest edits that turn `current` into `next`. Objects are
 * compared key by key so unchanged siblings, and their comments, stay as written.
 */
export function jsoncChanges(
  current: JsoncValue | undefined,
  next: JsoncValue | undefined,
  path: readonly string[] = [],
): JsoncEdit[] {
  if (JSON.stringify(current) === JSON.stringify(next)) return []
  if (next === undefined) return [{ kind: 'remove', path }]
  const bothObjects = isPlainObject(current) && isPlainObject(next)
  if (path.length > 0 && !bothObjects) {
    return [{ kind: 'set', path, value: next }]
  }
  const currentObject = isPlainObject(current) ? current : {}
  const nextObject = isPlainObject(next) ? next : {}
  const removed = Object.keys(currentObject)
    .filter((key) => !Object.hasOwn(nextObject, key))
    .map((key): JsoncEdit => ({ kind: 'remove', path: [...path, key] }))
  const changed = Object.keys(nextObject).flatMap((key) =>
    jsoncChanges(currentObject[key], nextObject[key], [...path, key]),
  )
  return [...removed, ...changed]
}
