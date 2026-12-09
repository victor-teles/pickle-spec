import { readFile } from 'node:fs/promises'
import { relative, resolve, sep } from 'node:path'
import { z } from 'zod'

type JsonValue = z.core.util.JSONType
type JsonObject = { [key: string]: JsonValue }

const subschemaMaps: ReadonlySet<string> = new Set([
  'properties',
  'patternProperties',
  '$defs',
  'definitions',
  'dependentSchemas',
])
const subschemaKeywords: ReadonlySet<string> = new Set([
  'allOf',
  'anyOf',
  'oneOf',
  'prefixItems',
  'items',
  'additionalItems',
  'additionalProperties',
  'contains',
  'propertyNames',
  'not',
  'if',
  'then',
  'else',
])

function isJsonObject(value: JsonValue | undefined): value is JsonObject {
  return value instanceof Object && !Array.isArray(value)
}

function normalizedKeyword(key: string, value: JsonValue): JsonValue {
  if (subschemaMaps.has(key) && isJsonObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([name, item]) => [
        name,
        normalizedSchema(item),
      ]),
    )
  }
  if (!subschemaKeywords.has(key)) return value
  return Array.isArray(value)
    ? value.map(normalizedSchema)
    : normalizedSchema(value)
}

/** Lists every required name in `properties`, keeping declared schemas. */
function withRequiredProperties(
  properties: JsonValue | undefined,
  required: readonly JsonValue[],
) {
  const names = required.flatMap((name) =>
    name instanceof Object || name === null ? [] : [`${name}`],
  )
  const listed = Object.fromEntries(names.map((name) => [name, {}]))
  if (!isJsonObject(properties)) return listed
  return { ...listed, ...properties }
}

function normalizedSchema(schema: JsonValue): JsonValue {
  return isJsonObject(schema) ? normalizedObjectSchema(schema) : schema
}

/**
 * zod's converter checks `required` only for names listed in `properties`,
 * and object keywords only with `type: "object"`. This lists every required
 * name and marks schemas with `properties` or `required` as objects.
 */
function normalizedObjectSchema(schema: JsonObject) {
  const result = Object.fromEntries(
    Object.entries(schema).map(([key, value]) => [
      key,
      normalizedKeyword(key, value),
    ]),
  )
  const required = result.required
  if (Array.isArray(required)) {
    result.properties = withRequiredProperties(result.properties, required)
  }
  if (result.type === undefined && isJsonObject(result.properties)) {
    result.type = 'object'
  }
  return result
}

/**
 * Reads a JSON Schema file inside the project and converts it with zod.
 * Returns the schema, or a message explaining why it cannot be used.
 */
export async function loadApiJsonSchema(
  projectRoot: string,
  schemaPath: string,
): Promise<z.ZodType | string> {
  const root = resolve(projectRoot)
  const file = resolve(root, schemaPath)
  const inside = relative(root, file)
  if (inside === '..' || inside.startsWith(`..${sep}`)) {
    return `Schema file ${schemaPath} is outside the project`
  }
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch {
    return `Schema file ${schemaPath} does not exist. Add a JSON Schema there.`
  }
  try {
    const schema: JsonValue = JSON.parse(text)
    if (!isJsonObject(schema)) {
      return `Schema file ${schemaPath} must hold a JSON Schema object`
    }
    return z.fromJSONSchema(normalizedObjectSchema(schema))
  } catch (error) {
    return `Schema file ${schemaPath} cannot be used: ${error instanceof Error ? error.message : String(error)}`
  }
}
