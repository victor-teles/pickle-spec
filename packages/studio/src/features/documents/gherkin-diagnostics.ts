import { z } from 'zod'

const locatedErrorSchema = z.object({
  message: z.string(),
  location: z.object({ line: z.number(), column: z.number().optional() }),
})
const parserFailureSchema = z.object({
  errors: z.array(z.unknown()),
})

export type GherkinDiagnostic = {
  line: number
  column: number
  message: string
}

export const documentDiagnosticsSchema = z.object({
  message: z.string(),
  diagnostics: z.array(
    z.object({ line: z.number(), column: z.number(), message: z.string() }),
  ),
})

/** Located Gherkin parser errors, or undefined when the failure has no location. */
export function gherkinDiagnostics(
  cause: unknown,
): GherkinDiagnostic[] | undefined {
  const failure = parserFailureSchema.safeParse(cause)
  const candidates = failure.success ? failure.data.errors : [cause]
  const diagnostics = candidates.flatMap((candidate) => {
    const located = locatedErrorSchema.safeParse(candidate)
    if (!located.success) return []
    const { location, message } = located.data
    return [
      {
        line: location.line,
        column: location.column ?? 1,
        message: message.replace(/^\(\d+:\d+\):\s*/, ''),
      },
    ]
  })
  return diagnostics.length > 0 ? diagnostics : undefined
}

/** Diagnostics from a failed preview request, if the server reported any. */
export function previewDiagnostics(
  cause: unknown,
): z.infer<typeof documentDiagnosticsSchema> | undefined {
  if (!(cause instanceof Error)) return undefined
  try {
    return documentDiagnosticsSchema.parse(JSON.parse(cause.message))
  } catch {
    return undefined
  }
}
