import type { RgbaImage } from './png'

export interface PixelDiff {
  differentPixels: number
  totalPixels: number
  /** Faded grayscale of the actual image with differing pixels in red. */
  diff: RgbaImage
}

/** Largest YIQ distance between two colors (black and white). */
const maxYiqDelta = 35_215

function blend(channel: number, alpha: number): number {
  return 255 + (channel - 255) * alpha
}

function yiq(data: Uint8Array, offset: number): [number, number, number] {
  const alpha = (data[offset + 3] ?? 255) / 255
  const red = blend(data[offset] ?? 0, alpha)
  const green = blend(data[offset + 1] ?? 0, alpha)
  const blue = blend(data[offset + 2] ?? 0, alpha)
  return [
    red * 0.298_895_31 + green * 0.586_622_47 + blue * 0.114_482_23,
    red * 0.595_977_99 - green * 0.274_176_1 - blue * 0.321_801_89,
    red * 0.211_470_17 - green * 0.522_617_11 + blue * 0.311_146_94,
  ]
}

function samePixel(
  left: Uint8Array,
  right: Uint8Array,
  offset: number,
): boolean {
  return (
    left[offset] === right[offset] &&
    left[offset + 1] === right[offset + 1] &&
    left[offset + 2] === right[offset + 2] &&
    left[offset + 3] === right[offset + 3]
  )
}

/** Perceptual color distance (pixelmatch's YIQ metric), 0 to 35215. */
function colorDelta(
  left: Uint8Array,
  right: Uint8Array,
  offset: number,
): number {
  const [leftY, leftI, leftQ] = yiq(left, offset)
  const [rightY, rightI, rightQ] = yiq(right, offset)
  const y = leftY - rightY
  const i = leftI - rightI
  const q = leftQ - rightQ
  return 0.5053 * y * y + 0.299 * i * i + 0.1957 * q * q
}

/**
 * Compares two images of the same size. `threshold` is the per-pixel color
 * tolerance from 0 (any change counts) to 1. Anti-aliasing is not detected.
 */
export function diffImages(
  expected: RgbaImage,
  actual: RgbaImage,
  threshold: number,
): PixelDiff {
  if (expected.width !== actual.width || expected.height !== actual.height) {
    throw new Error('Only images of the same size can be compared')
  }
  const allowed = maxYiqDelta * threshold * threshold
  const totalPixels = actual.width * actual.height
  const diff = new Uint8Array(totalPixels * 4)
  let differentPixels = 0
  for (let pixel = 0; pixel < totalPixels; pixel++) {
    const offset = pixel * 4
    const identical = samePixel(expected.data, actual.data, offset)
    if (
      !identical &&
      colorDelta(expected.data, actual.data, offset) > allowed
    ) {
      differentPixels++
      diff.set([255, 0, 0, 255], offset)
      continue
    }
    const gray = blend(yiq(actual.data, offset)[0], 0.1)
    diff.set([gray, gray, gray, 255], offset)
  }
  return {
    differentPixels,
    totalPixels,
    diff: { width: actual.width, height: actual.height, data: diff },
  }
}
