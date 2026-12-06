/**
 * A small JSON Schema checker: the keywords the spec's schemas use (type, const, enum, pattern, minimum, maxLength,
 * required, properties, additionalProperties, items, format date-time). No dependencies, so any kit can run the suite.
 * Returns the problems found, as `path: problem` lines; empty means valid.
 */
export type Schema = {
  type?: string | string[]
  const?: unknown
  enum?: unknown[]
  pattern?: string
  minimum?: number
  maxLength?: number
  required?: string[]
  properties?: Record<string, Schema>
  additionalProperties?: boolean | Schema
  items?: Schema
  format?: string
  [keyword: string]: unknown
}

const typeOf = (value: unknown) =>
  value === null
    ? 'null'
    : Array.isArray(value)
      ? 'array'
      : typeof value === 'number' && Number.isInteger(value)
        ? 'integer'
        : typeof value

const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/

export function validate(schema: Schema, value: unknown, path = '$'): string[] {
  const problems: string[] = []
  const actual = typeOf(value)
  if (schema.type) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type]
    const ok = allowed.some((t) => t === actual || (t === 'number' && actual === 'integer'))
    if (!ok) return [`${path}: expected ${allowed.join(' or ')}, got ${actual}`]
  }
  if ('const' in schema && JSON.stringify(value) !== JSON.stringify(schema.const))
    problems.push(`${path}: expected ${JSON.stringify(schema.const)}`)
  if (schema.enum && !schema.enum.some((e) => JSON.stringify(e) === JSON.stringify(value)))
    problems.push(`${path}: expected one of ${JSON.stringify(schema.enum)}`)
  if (typeof value === 'string') {
    if (schema.pattern && !new RegExp(schema.pattern).test(value))
      problems.push(`${path}: ${JSON.stringify(value)} does not match ${schema.pattern}`)
    if (schema.maxLength !== undefined && value.length > schema.maxLength) problems.push(`${path}: too long`)
    if (schema.format === 'date-time' && !DATE_TIME.test(value))
      problems.push(`${path}: ${JSON.stringify(value)} is not an RFC 3339 date-time`)
  }
  if (typeof value === 'number' && schema.minimum !== undefined && value < schema.minimum)
    problems.push(`${path}: below ${schema.minimum}`)
  if (actual === 'object') {
    const object = value as Record<string, unknown>
    for (const key of schema.required ?? []) if (!(key in object)) problems.push(`${path}: missing "${key}"`)
    for (const [key, v] of Object.entries(object)) {
      const sub = schema.properties?.[key]
      if (sub) problems.push(...validate(sub, v, `${path}.${key}`))
      else if (schema.additionalProperties === false) problems.push(`${path}: unexpected "${key}"`)
      else if (typeof schema.additionalProperties === 'object')
        problems.push(...validate(schema.additionalProperties, v, `${path}.${key}`))
    }
  }
  if (actual === 'array' && schema.items)
    (value as unknown[]).forEach((item, i) => {
      problems.push(...validate(schema.items as Schema, item, `${path}[${i}]`))
    })
  return problems
}
