import { crc32, deflateSync } from 'node:zlib'
import { describe, expect, test } from 'vitest'
import { diffImages } from '../../../src/visual/pixel-diff'
import {
  cropImage,
  decodePng,
  encodePng,
  PngFormatError,
  pngSize,
  pngTextEntries,
  type RgbaImage,
  withPngText,
} from '../../../src/visual/png'

function chunk(type: string, data: Uint8Array): Uint8Array {
  const output = new Uint8Array(data.length + 12)
  const view = new DataView(output.buffer)
  view.setUint32(0, data.length)
  output.set(new TextEncoder().encode(type), 4)
  output.set(data, 8)
  view.setUint32(8 + data.length, crc32(output.subarray(4, 8 + data.length)))
  return output
}

interface RawPng {
  width: number
  height: number
  bitDepth: number
  colorType: number
  interlace?: number
  rows: number[][]
  extra?: Uint8Array[]
}

/** Builds a PNG from already filtered rows (first byte of each row is the filter). */
function rawPng(input: RawPng): Uint8Array {
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, input.width)
  view.setUint32(4, input.height)
  header.set([input.bitDepth, input.colorType, 0, 0, input.interlace ?? 0], 8)
  return new Uint8Array(
    Buffer.concat([
      Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
      chunk('IHDR', header),
      ...(input.extra ?? []),
      chunk(
        'IDAT',
        new Uint8Array(deflateSync(Uint8Array.from(input.rows.flat()))),
      ),
      chunk('IEND', new Uint8Array()),
    ]),
  )
}

function solid(width: number, height: number, rgba: number[]): RgbaImage {
  const data = new Uint8Array(width * height * 4)
  for (let pixel = 0; pixel < width * height; pixel++) data.set(rgba, pixel * 4)
  return { width, height, data }
}

describe('PNG codec', () => {
  test('round-trips an RGBA image with text entries', () => {
    const image = solid(7, 5, [10, 20, 30, 255])
    image.data.set([200, 100, 50, 128], 4 * 12)
    const encoded = encodePng(image, [
      { keyword: 'pickle-spec:visual', text: '{"a":1}' },
    ])
    expect(decodePng(encoded)).toEqual(image)
    expect(pngSize(encoded)).toEqual({ width: 7, height: 5 })
    expect(pngTextEntries(encoded)).toEqual([
      { keyword: 'pickle-spec:visual', text: '{"a":1}' },
    ])
  })

  test('replaces a text entry without changing pixels', () => {
    const encoded = encodePng(solid(2, 2, [1, 2, 3, 255]), [
      { keyword: 'pickle-spec:visual', text: 'old' },
      { keyword: 'other', text: 'kept' },
    ])
    const updated = withPngText(encoded, {
      keyword: 'pickle-spec:visual',
      text: 'new',
    })
    expect(pngTextEntries(updated)).toEqual([
      { keyword: 'other', text: 'kept' },
      { keyword: 'pickle-spec:visual', text: 'new' },
    ])
    expect(decodePng(updated)).toEqual(decodePng(encoded))
  })

  test('decodes every filter type for RGB rows', () => {
    // Two RGB pixels per row; each row uses a different filter over the same colors.
    const rows = [
      [0, 10, 20, 30, 40, 50, 60],
      [1, 10, 20, 30, 30, 30, 30],
      [2, 0, 0, 0, 0, 0, 0],
      [3, 5, 10, 15, 15, 15, 15],
      [4, 0, 0, 0, 0, 0, 0],
    ]
    const decoded = decodePng(
      rawPng({ width: 2, height: 5, bitDepth: 8, colorType: 2, rows }),
    )
    for (let row = 0; row < 5; row++) {
      expect([...decoded.data.subarray(row * 8, row * 8 + 8)]).toEqual([
        10, 20, 30, 255, 40, 50, 60, 255,
      ])
    }
  })

  test('decodes gray, gray-alpha, and low-depth palette images', () => {
    expect([
      ...decodePng(
        rawPng({
          width: 1,
          height: 1,
          bitDepth: 8,
          colorType: 0,
          rows: [[0, 77]],
        }),
      ).data,
    ]).toEqual([77, 77, 77, 255])
    expect([
      ...decodePng(
        rawPng({
          width: 1,
          height: 1,
          bitDepth: 8,
          colorType: 4,
          rows: [[0, 9, 99]],
        }),
      ).data,
    ]).toEqual([9, 9, 9, 99])
    const palette = rawPng({
      width: 3,
      height: 1,
      bitDepth: 2,
      colorType: 3,
      rows: [[0, 0b00_01_10_00]],
      extra: [
        chunk('PLTE', Uint8Array.of(255, 0, 0, 0, 255, 0, 0, 0, 255)),
        chunk('tRNS', Uint8Array.of(255, 128)),
      ],
    })
    expect([...decodePng(palette).data]).toEqual([
      255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 255,
    ])
  })

  test.each([
    [
      rawPng({
        width: 1,
        height: 1,
        bitDepth: 16,
        colorType: 2,
        rows: [[0, 0, 0, 0, 0, 0, 0]],
      }),
      '16-bit PNG images are not supported',
    ],
    [
      rawPng({
        width: 1,
        height: 1,
        bitDepth: 8,
        colorType: 2,
        interlace: 1,
        rows: [[0, 0, 0, 0]],
      }),
      'Interlaced PNG images are not supported',
    ],
    [Uint8Array.of(1, 2, 3), 'The file is not a PNG image'],
  ])('rejects unsupported input with a clear reason (%#)', (bytes, message) => {
    expect(() => decodePng(bytes)).toThrow(PngFormatError)
    expect(() => decodePng(bytes)).toThrow(message)
  })

  test('rejects a corrupted chunk', () => {
    const encoded = encodePng(solid(1, 1, [0, 0, 0, 255]))
    encoded[20] = (encoded[20] ?? 0) ^ 0xff
    expect(() => decodePng(encoded)).toThrow('checksum mismatch')
  })

  test('crops and clamps a rectangle', () => {
    const image = solid(4, 4, [0, 0, 0, 255])
    image.data.set([9, 9, 9, 255], (1 * 4 + 2) * 4)
    expect(cropImage(image, { x: 2, y: 1, width: 10, height: 1 })).toEqual({
      width: 2,
      height: 1,
      data: Uint8Array.of(9, 9, 9, 255, 0, 0, 0, 255),
    })
  })
})

describe('diffImages', () => {
  test('identical images have no differing pixels', () => {
    const image = solid(3, 3, [12, 34, 56, 255])
    expect(diffImages(image, structuredClone(image), 0).differentPixels).toBe(0)
  })

  test('counts a changed pixel and marks it red in the diff image', () => {
    const expected = solid(3, 2, [255, 255, 255, 255])
    const actual = structuredClone(expected)
    actual.data.set([0, 0, 0, 255], 4 * 4)
    const result = diffImages(expected, actual, 0.2)
    expect(result).toMatchObject({ differentPixels: 1, totalPixels: 6 })
    expect([...result.diff.data.subarray(16, 20)]).toEqual([255, 0, 0, 255])
    expect(result.diff.data[0]).toBeGreaterThan(200)
  })

  test('threshold tolerates small color changes', () => {
    const expected = solid(1, 1, [100, 100, 100, 255])
    const actual = solid(1, 1, [104, 100, 100, 255])
    expect(diffImages(expected, actual, 0).differentPixels).toBe(1)
    expect(diffImages(expected, actual, 0.1).differentPixels).toBe(0)
  })

  test('fully transparent pixels compare as white', () => {
    expect(
      diffImages(
        solid(1, 1, [0, 0, 0, 0]),
        solid(1, 1, [255, 255, 255, 255]),
        0,
      ).differentPixels,
    ).toBe(0)
  })

  test('refuses images of different sizes', () => {
    expect(() =>
      diffImages(solid(1, 1, [0, 0, 0, 255]), solid(2, 1, [0, 0, 0, 255]), 0),
    ).toThrow('same size')
  })
})
