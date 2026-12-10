import { type ASTNode, parseModule } from 'magicast'
import { z } from 'zod'
import type { ConfigEdit, ConfigValue } from './config-changes'

/**
 * Applies configuration edits to the source of a `pickle.config.ts` (or .mts,
 * .js, .mjs) file. The file is parsed to find each value's exact position and
 * only that text is replaced, so comments, formatting, and untouched settings
 * stay exactly as written.
 *
 * The default export must be an object literal, optionally wrapped in
 * `defineConfig(...)` or followed by `satisfies`/`as`. A value computed by
 * code (for example `process.env.BASE_URL ?? '...'`) is never replaced: the
 * edit is refused so the person changes it in the file.
 */
export class ConfigSourceEditError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ConfigSourceEditError'
  }
}

type ObjectExpression = Extract<ASTNode, { type: 'ObjectExpression' }>
type ObjectMember = ObjectExpression['properties'][number]

type ObjectNode = {
  node: ObjectExpression
  start: number
  end: number
  properties: PropertyNode[]
}

type PropertyNode = {
  key: string | undefined
  keyStart: number
  value: ASTNode
  valueStart: number
  valueEnd: number
  /** Offset of the comma after the property, when there is one. */
  comma: number | undefined
}

type Style = { quote: "'" | '"'; quoteKeys: boolean; trailingComma: boolean }

const stringValue = z.string()
const objectValue = z.record(z.string(), z.json())

function position(node: ASTNode, field: 'start' | 'end'): number {
  const value = node[field]
  if (value === null || value === undefined) {
    throw new ConfigSourceEditError('The configuration file could not be read')
  }
  return value
}

/** The property's key, or undefined for a spread, method, or computed key. */
function propertyName(property: ObjectMember): string | undefined {
  if (property.type !== 'ObjectProperty' || property.computed) return undefined
  const key = property.key
  if (key.type === 'Identifier') return key.name
  if (key.type === 'StringLiteral') return key.value
  if (key.type === 'NumericLiteral') return String(key.value)
  return undefined
}

/** Whether a node is plain data: literals, and objects and arrays of them. */
function isLiteralData(node: ASTNode): boolean {
  switch (node.type) {
    case 'StringLiteral':
    case 'NumericLiteral':
    case 'BooleanLiteral':
    case 'NullLiteral':
      return true
    case 'TemplateLiteral':
      return node.expressions.length === 0
    case 'UnaryExpression':
      return node.operator === '-' && node.argument.type === 'NumericLiteral'
    case 'ArrayExpression':
      return node.elements.every(
        (element) => element !== null && isLiteralData(element),
      )
    case 'ObjectExpression':
      return node.properties.every(
        (property) =>
          property.type === 'ObjectProperty' &&
          propertyName(property) !== undefined &&
          isLiteralData(property.value),
      )
    default:
      return false
  }
}

function unwrapType(node: ASTNode): ASTNode {
  let current = node
  while (
    current.type === 'TSSatisfiesExpression' ||
    current.type === 'TSAsExpression' ||
    current.type === 'ParenthesizedExpression'
  ) {
    current = current.expression
  }
  return current
}

/** End of spaces and comments after `offset`, across lines. */
function skipTrivia(source: string, offset: number): number {
  let index = offset
  for (;;) {
    while (/\s/.test(source[index] ?? '')) index++
    if (source.startsWith('//', index)) {
      const newline = source.indexOf('\n', index)
      index = newline === -1 ? source.length : newline
      continue
    }
    if (source.startsWith('/*', index)) {
      const closing = source.indexOf('*/', index + 2)
      index = closing === -1 ? source.length : closing + 2
      continue
    }
    return index
  }
}

function objectNode(source: string, node: ObjectExpression): ObjectNode {
  const properties = node.properties.map((property): PropertyNode => {
    const value = property.type === 'ObjectProperty' ? property.value : property
    const end = position(property, 'end')
    const next = skipTrivia(source, end)
    return {
      key: propertyName(property),
      keyStart: position(property, 'start'),
      value: unwrapType(value),
      valueStart: position(value, 'start'),
      valueEnd: end,
      comma: source[next] === ',' ? next : undefined,
    }
  })
  return {
    node,
    start: position(node, 'start'),
    end: position(node, 'end'),
    properties,
  }
}

/** The object literal at `path`, when Pickle Spec can edit its properties. */
function editableObject(
  node: ASTNode,
  path: readonly string[],
  file: string,
): ObjectExpression {
  const where = path.length > 0 ? path.join('.') : 'the default export'
  if (node.type !== 'ObjectExpression') {
    throw new ConfigSourceEditError(
      `${where} in ${file} is computed by code, so Pickle Spec cannot change it. Edit ${file} directly.`,
    )
  }
  if (
    node.properties.some((property) => propertyName(property) === undefined)
  ) {
    throw new ConfigSourceEditError(
      `${where} in ${file} uses a spread or computed key, so Pickle Spec cannot change it. Edit ${file} directly.`,
    )
  }
  return node
}

/** The object literal the file exports as its configuration. */
function rootObject(source: string, file: string): ObjectExpression {
  const program = parseModule(source).$ast
  const declaration =
    program.type === 'Program'
      ? program.body.find(
          (statement) => statement.type === 'ExportDefaultDeclaration',
        )
      : undefined
  if (declaration?.type !== 'ExportDefaultDeclaration') {
    throw new ConfigSourceEditError(
      `${file} has no default export. Export the configuration object with export default.`,
    )
  }
  let exported: ASTNode | undefined = unwrapType(declaration.declaration)
  if (exported.type === 'CallExpression') {
    const options = exported.arguments[0]
    exported = options ? unwrapType(options) : undefined
  }
  if (exported?.type !== 'ObjectExpression') {
    throw new ConfigSourceEditError(
      `${file} must export an object literal, optionally wrapped in defineConfig(...), for Pickle Spec to change it. Edit ${file} directly.`,
    )
  }
  return editableObject(exported, [], file)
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

function indentUnit(source: string, root: ObjectNode): string {
  const first = root.properties[0]
  if (first && startsLine(source, first.keyStart)) {
    const unit = lineIndent(source, first.keyStart).slice(
      lineIndent(source, root.start).length,
    )
    if (unit) return unit
  }
  return '  '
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

function quoteString(value: string, quote: Style['quote']): string {
  const escaped = JSON.stringify(value).slice(1, -1)
  if (quote === '"') return `"${escaped}"`
  return `'${escaped.replaceAll('\\"', '"').replaceAll("'", "\\'")}'`
}

function formatKey(key: string, style: Style): string {
  return !style.quoteKeys && /^[A-Za-z_$][\w$]*$/.test(key)
    ? key
    : quoteString(key, style.quote)
}

function formatValue(
  value: ConfigValue,
  indent: string,
  unit: string,
  style: Style,
): string {
  const text = stringValue.safeParse(value)
  if (text.success) return quoteString(text.data, style.quote)
  const inner = indent + unit
  const close = style.trailingComma ? ',' : ''
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]'
    const items = value.map((item) => formatValue(item, inner, unit, style))
    const inline = `[${items.join(', ')}]`
    if (!inline.includes('\n') && inline.length <= 60) return inline
    return `[\n${items.map((item) => inner + item).join(',\n')}${close}\n${indent}]`
  }
  const object = objectValue.safeParse(value)
  if (!object.success) return String(value)
  const entries = Object.entries(object.data)
  if (entries.length === 0) return '{}'
  const lines = entries.map(
    ([key, item]) =>
      `${inner}${formatKey(key, style)}: ${formatValue(item, inner, unit, style)}`,
  )
  return `{\n${lines.join(',\n')}${close}\n${indent}}`
}

function nestedValue(path: readonly string[], value: ConfigValue): ConfigValue {
  return path.reduceRight<ConfigValue>(
    (inner, key) => ({ [key]: inner }),
    value,
  )
}

function replaceRange(
  source: string,
  start: number,
  end: number,
  text: string,
): string {
  return source.slice(0, start) + text + source.slice(end)
}

function propertyIndent(
  source: string,
  node: ObjectNode,
  unit: string,
): string {
  const first = node.properties[0]
  if (first && startsLine(source, first.keyStart)) {
    return lineIndent(source, first.keyStart)
  }
  return lineIndent(source, node.start) + unit
}

function insertProperty(
  source: string,
  node: ObjectNode,
  key: string,
  value: ConfigValue,
  unit: string,
  style: Style,
): string {
  const indent = propertyIndent(source, node, unit)
  const entry = `${formatKey(key, style)}: ${formatValue(value, indent, unit, style)}`
  const last = node.properties.at(-1)
  if (!last) {
    const closingIndent = lineIndent(source, node.start)
    const inner = source.slice(node.start + 1, node.end - 1)
    const closing = inner.includes('\n') ? '' : `\n${closingIndent}`
    const comma = style.trailingComma ? ',' : ''
    return replaceRange(
      source,
      node.start + 1,
      node.start + 1,
      `\n${indent}${entry}${comma}${closing}`,
    )
  }
  const multiline = startsLine(source, last.keyStart)
  if (!multiline) {
    const inlineEntry = `${formatKey(key, style)}: ${formatValue(value, lineIndent(source, node.start), unit, style)}`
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
      last.valueEnd,
      last.valueEnd,
      `, ${inlineEntry}`,
    )
  }
  const anchor = last.comma === undefined ? last.valueEnd : last.comma + 1
  const trailingEnd = sameLineTrailingEnd(source, anchor)
  const insertAt = endsLine(source, trailingEnd) ? trailingEnd : anchor
  const inserted =
    last.comma === undefined ? `\n${indent}${entry}` : `\n${indent}${entry},`
  const withEntry = replaceRange(source, insertAt, insertAt, inserted)
  if (last.comma !== undefined) return withEntry
  return replaceRange(withEntry, last.valueEnd, last.valueEnd, ',')
}

function removeProperty(
  source: string,
  node: ObjectNode,
  index: number,
): string {
  const property = node.properties[index]
  if (!property) return source
  const ownLine = startsLine(source, property.keyStart)
  const valueEnd =
    property.comma === undefined ? property.valueEnd : property.comma + 1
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
  const end = endsLine(source, trailingEnd) ? trailingEnd : property.valueEnd
  const previous = node.properties[index - 1]
  if (!ownLine) {
    const start = previous?.comma ?? property.keyStart
    return replaceRange(source, start, property.valueEnd, '')
  }
  const start = Math.max(
    lineStart(source, property.keyStart) - 1,
    node.start + 1,
  )
  const withoutProperty = replaceRange(source, start, end, '')
  if (previous?.comma === undefined) return withoutProperty
  return replaceRange(withoutProperty, previous.comma, previous.comma + 1, '')
}

/** The quote character of the first string literal in the configuration object. */
function firstStringQuote(
  source: string,
  node: ASTNode,
): Style['quote'] | undefined {
  const children: ASTNode[] = []
  if (node.type === 'StringLiteral') {
    return source[position(node, 'start')] === '"' ? '"' : "'"
  }
  if (node.type === 'ObjectExpression') {
    for (const property of node.properties) {
      if (property.type !== 'ObjectProperty') continue
      children.push(property.key, property.value)
    }
  }
  if (node.type === 'ArrayExpression') {
    for (const element of node.elements) if (element) children.push(element)
  }
  for (const child of children) {
    const quote = firstStringQuote(source, child)
    if (quote) return quote
  }
  return undefined
}

function fileStyle(source: string, root: ObjectNode): Style {
  const first = root.node.properties[0]
  const last = root.properties.at(-1)
  return {
    quote: firstStringQuote(source, root.node) ?? "'",
    quoteKeys:
      first?.type === 'ObjectProperty' && first.key.type === 'StringLiteral',
    trailingComma:
      last === undefined ||
      !startsLine(source, last.keyStart) ||
      last.comma !== undefined,
  }
}

function applyEdit(source: string, edit: ConfigEdit, file: string): string {
  const value = edit.kind === 'set' ? edit.value : undefined
  const root = objectNode(source, rootObject(source, file))
  const unit = indentUnit(source, root)
  const style = fileStyle(source, root)
  let node = root
  for (const [depth, key] of edit.path.entries()) {
    const index = node.properties.findIndex((item) => item.key === key)
    const property = node.properties[index]
    if (!property) {
      if (value === undefined) return source
      return insertProperty(
        source,
        node,
        key,
        nestedValue(edit.path.slice(depth + 1), value),
        unit,
        style,
      )
    }
    if (depth === edit.path.length - 1) {
      if (value === undefined) return removeProperty(source, node, index)
      if (!isLiteralData(property.value)) {
        throw new ConfigSourceEditError(
          `${edit.path.join('.')} in ${file} is computed by code, so Pickle Spec cannot change it. Edit ${file} directly.`,
        )
      }
      return replaceRange(
        source,
        property.valueStart,
        property.valueEnd,
        formatValue(value, lineIndent(source, property.keyStart), unit, style),
      )
    }
    node = objectNode(
      source,
      editableObject(property.value, edit.path.slice(0, depth + 1), file),
    )
  }
  throw new ConfigSourceEditError('A configuration edit needs a property path')
}

/** Returns `source` with `edits` applied in order to its default-exported configuration. */
export function applyConfigSourceEdits(
  source: string,
  edits: readonly ConfigEdit[],
  file: string,
): string {
  return edits.reduce((current, edit) => applyEdit(current, edit, file), source)
}
