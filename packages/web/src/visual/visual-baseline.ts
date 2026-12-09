import { z } from 'zod'
import type { WebVisualEnvironment } from '../adapter/automation/web-automation'
import {
  decodePng,
  PngFormatError,
  pngTextEntries,
  type PngText,
  type RgbaImage,
} from './png'

/** PNG `tEXt` keyword that records where a screenshot was rendered. */
export const visualMetadataKeyword = 'pickle-spec:visual'

const visualMetadataSchema = z.object({
  version: z.literal(1),
  deviceScaleFactor: z.number().positive(),
  browser: z.string(),
  platform: z.string(),
  profile: z.string(),
})

export type VisualMetadata = z.infer<typeof visualMetadataSchema>

export function visualMetadataText(
  environment: WebVisualEnvironment,
  profile: string,
): PngText {
  const metadata: VisualMetadata = { version: 1, ...environment, profile }
  return { keyword: visualMetadataKeyword, text: JSON.stringify(metadata) }
}

export function readVisualMetadata(
  bytes: Uint8Array,
): VisualMetadata | undefined {
  const entry = pngTextEntries(bytes).find(
    (item) => item.keyword === visualMetadataKeyword,
  )
  if (!entry) return undefined
  try {
    const parsed = visualMetadataSchema.safeParse(JSON.parse(entry.text))
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}

export type VisualBaseline =
  | {
      kind: 'readable'
      bytes: Uint8Array
      image: RgbaImage
      metadata?: VisualMetadata
    }
  | { kind: 'unreadable'; bytes: Uint8Array; reason: string }

export function readVisualBaseline(bytes: Uint8Array): VisualBaseline {
  try {
    return {
      kind: 'readable',
      bytes,
      image: decodePng(bytes),
      metadata: readVisualMetadata(bytes),
    }
  } catch (error) {
    if (!(error instanceof PngFormatError)) throw error
    return { kind: 'unreadable', bytes, reason: error.message }
  }
}

function size(image: RgbaImage): string {
  return `${image.width}×${image.height} px`
}

/**
 * Explains why a baseline cannot be compared with a new screenshot, or
 * returns undefined when it can. A different browser version is not an
 * incompatibility; see `browserNote`.
 */
export function visualIncompatibility(
  baseline: Extract<VisualBaseline, { kind: 'readable' }>,
  actual: RgbaImage,
  environment: WebVisualEnvironment,
): string | undefined {
  const metadata = baseline.metadata
  if (
    metadata &&
    metadata.deviceScaleFactor !== environment.deviceScaleFactor
  ) {
    return (
      `the baseline was recorded at device scale factor ${metadata.deviceScaleFactor} ` +
      `and this screenshot is at ${environment.deviceScaleFactor}`
    )
  }
  if (metadata && metadata.platform !== environment.platform) {
    return (
      `the baseline was recorded on ${metadata.platform} and this screenshot on ` +
      `${environment.platform}; fonts and rendering differ between platforms`
    )
  }
  if (
    baseline.image.width !== actual.width ||
    baseline.image.height !== actual.height
  ) {
    return `the baseline is ${size(baseline.image)} and this screenshot is ${size(actual)}`
  }
  return undefined
}

export function browserNote(
  metadata: VisualMetadata | undefined,
  environment: WebVisualEnvironment,
): string | undefined {
  if (!metadata || metadata.browser === environment.browser) return undefined
  return `The baseline was recorded with ${metadata.browser}; this run uses ${environment.browser}.`
}
