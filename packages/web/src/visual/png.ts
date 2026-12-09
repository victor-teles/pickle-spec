import { crc32, deflateSync, inflateSync } from 'node:zlib'

/** An 8-bit RGBA raster, row-major, four bytes per pixel. */
export interface RgbaImage {
  width: number
  height: number
  data: Uint8Array
}

export interface PngText {
  keyword: string
  text: string
}

export interface PixelRect {
  x: number
  y: number
  width: number
  height: number
}

const signature = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)
const channelsByColorType = new Map([
  [0, 1],
  [2, 3],
  [3, 1],
  [4, 2],
  [6, 4],
])
/** Larger images are refused to bound memory and artifact size. */
export const maxComparedPixels = 40_000_000

export class PngFormatError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PngFormatError'
  }
}

interface PngChunk {
  type: string
  data: Uint8Array
  /** Byte offset of the chunk's length field. */
  offset: number
  end: number
}

interface PngHeader {
  width: number
  height: number
  bitDepth: number
  colorType: number
  interlace: number
}

function readUint32(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset).getUint32(offset)
}

function chunkType(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + 4))
}

function* pngChunks(bytes: Uint8Array): Generator<PngChunk> {
  if (
    bytes.length < signature.length ||
    !signature.every((value, index) => bytes[index] === value)
  ) {
    throw new PngFormatError('The file is not a PNG image')
  }
  let offset = signature.length
  while (offset + 12 <= bytes.length) {
    const length = readUint32(bytes, offset)
    const end = offset + 12 + length
    if (end > bytes.length)
      throw new PngFormatError('The PNG file is truncated')
    const typeAndData = bytes.subarray(offset + 4, offset + 8 + length)
    if (crc32(typeAndData) >>> 0 !== readUint32(bytes, offset + 8 + length)) {
      throw new PngFormatError('The PNG file is corrupted (checksum mismatch)')
    }
    const type = chunkType(bytes, offset + 4)
    yield {
      type,
      data: bytes.subarray(offset + 8, offset + 8 + length),
      offset,
      end,
    }
    if (type === 'IEND') return
    offset = end
  }
  throw new PngFormatError('The PNG file is truncated')
}

function pngHeader(data: Uint8Array): PngHeader {
  if (data.length !== 13) throw new PngFormatError('The PNG header is invalid')
  return {
    width: readUint32(data, 0),
    height: readUint32(data, 4),
    bitDepth: data[8] ?? 0,
    colorType: data[9] ?? 0,
    interlace: data[12] ?? 0,
  }
}

function validateHeader(header: PngHeader): number {
  const channels = channelsByColorType.get(header.colorType)
  if (channels === undefined) {
    throw new PngFormatError(
      `PNG color type ${header.colorType} is not supported`,
    )
  }
  const lowDepth =
    (header.colorType === 0 || header.colorType === 3) &&
    [1, 2, 4].includes(header.bitDepth)
  if (header.bitDepth !== 8 && !lowDepth) {
    throw new PngFormatError(
      `${header.bitDepth}-bit PNG images are not supported; use 8-bit PNG`,
    )
  }
  if (header.interlace !== 0) {
    throw new PngFormatError('Interlaced PNG images are not supported')
  }
  if (header.width === 0 || header.height === 0) {
    throw new PngFormatError('The PNG image is empty')
  }
  if (header.width * header.height > maxComparedPixels) {
    throw new PngFormatError(
      `The image has more than ${maxComparedPixels.toLocaleString('en-US')} pixels`,
    )
  }
  return channels
}

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft
  const toLeft = Math.abs(estimate - left)
  const toUp = Math.abs(estimate - up)
  const toUpLeft = Math.abs(estimate - upLeft)
  if (toLeft <= toUp && toLeft <= toUpLeft) return left
  return toUp <= toUpLeft ? up : upLeft
}

function predictor(
  filter: number,
  left: number,
  up: number,
  upLeft: number,
): number {
  switch (filter) {
    case 0:
      return 0
    case 1:
      return left
    case 2:
      return up
    case 3:
      return (left + up) >> 1
    case 4:
      return paeth(left, up, upLeft)
    default:
      throw new PngFormatError(`PNG filter type ${filter} is invalid`)
  }
}

function unfilter(
  inflated: Uint8Array,
  height: number,
  stride: number,
  bytesPerPixel: number,
): Uint8Array {
  if (inflated.length < height * (stride + 1)) {
    throw new PngFormatError('The PNG image data is truncated')
  }
  const rows = new Uint8Array(height * stride)
  for (let row = 0; row < height; row++) {
    const filter = inflated[row * (stride + 1)] ?? 0
    const source = row * (stride + 1) + 1
    const target = row * stride
    for (let index = 0; index < stride; index++) {
      const left =
        index >= bytesPerPixel ? (rows[target + index - bytesPerPixel] ?? 0) : 0
      const up = row > 0 ? (rows[target - stride + index] ?? 0) : 0
      const upLeft =
        row > 0 && index >= bytesPerPixel
          ? (rows[target - stride + index - bytesPerPixel] ?? 0)
          : 0
      rows[target + index] =
        ((inflated[source + index] ?? 0) +
          predictor(filter, left, up, upLeft)) &
        0xff
    }
  }
  return rows
}

function sample(
  rows: Uint8Array,
  rowStart: number,
  index: number,
  depth: number,
): number {
  if (depth === 8) return rows[rowStart + index] ?? 0
  const bitOffset = index * depth
  const byte = rows[rowStart + (bitOffset >> 3)] ?? 0
  const shift = 8 - depth - (bitOffset & 7)
  return (byte >> shift) & ((1 << depth) - 1)
}

interface Palette {
  colors: Uint8Array
  alpha: Uint8Array
}

function expandPixel(
  header: PngHeader,
  values: readonly number[],
  palette: Palette,
): [number, number, number, number] {
  const scale = header.colorType === 3 ? 1 : 255 / ((1 << header.bitDepth) - 1)
  const [first = 0, second = 0, third = 0, fourth = 255] = values
  switch (header.colorType) {
    case 0: {
      const gray = Math.round(first * scale)
      return [gray, gray, gray, 255]
    }
    case 2:
      return [first, second, third, 255]
    case 3: {
      if (first * 3 + 2 >= palette.colors.length) {
        throw new PngFormatError('A PNG palette index is out of range')
      }
      return [
        palette.colors[first * 3] ?? 0,
        palette.colors[first * 3 + 1] ?? 0,
        palette.colors[first * 3 + 2] ?? 0,
        palette.alpha[first] ?? 255,
      ]
    }
    case 4:
      return [first, first, first, second]
    default:
      return [first, second, third, fourth]
  }
}

function toRgba(
  header: PngHeader,
  channels: number,
  rows: Uint8Array,
  palette: Palette,
): Uint8Array {
  const stride = Math.ceil((header.width * channels * header.bitDepth) / 8)
  const output = new Uint8Array(header.width * header.height * 4)
  const values = Array.from({ length: channels }, () => 0)
  for (let y = 0; y < header.height; y++) {
    for (let x = 0; x < header.width; x++) {
      for (let channel = 0; channel < channels; channel++) {
        values[channel] = sample(
          rows,
          y * stride,
          x * channels + channel,
          header.bitDepth,
        )
      }
      output.set(
        expandPixel(header, values, palette),
        (y * header.width + x) * 4,
      )
    }
  }
  return output
}

/** Decodes an 8-bit (or low-depth gray/palette), non-interlaced PNG into RGBA. */
export function decodePng(bytes: Uint8Array): RgbaImage {
  let header: PngHeader | undefined
  const data: Uint8Array[] = []
  const palette: Palette = { colors: new Uint8Array(), alpha: new Uint8Array() }
  for (const chunk of pngChunks(bytes)) {
    if (chunk.type === 'IHDR') header = pngHeader(chunk.data)
    else if (chunk.type === 'PLTE') palette.colors = chunk.data
    else if (chunk.type === 'tRNS') palette.alpha = chunk.data
    else if (chunk.type === 'IDAT') data.push(chunk.data)
  }
  if (!header) throw new PngFormatError('The PNG header is missing')
  const channels = validateHeader(header)
  const bitsPerPixel = channels * header.bitDepth
  const stride = Math.ceil((header.width * bitsPerPixel) / 8)
  let inflated: Uint8Array
  try {
    inflated = new Uint8Array(inflateSync(Buffer.concat(data)))
  } catch {
    throw new PngFormatError('The PNG image data cannot be decompressed')
  }
  const rows = unfilter(
    inflated,
    header.height,
    stride,
    Math.max(1, bitsPerPixel >> 3),
  )
  return {
    width: header.width,
    height: header.height,
    data: toRgba(header, channels, rows, palette),
  }
}

/** Reads the pixel size from the PNG header without decoding the image. */
export function pngSize(
  bytes: Uint8Array,
): Pick<RgbaImage, 'width' | 'height'> {
  for (const chunk of pngChunks(bytes)) {
    if (chunk.type === 'IHDR') {
      const header = pngHeader(chunk.data)
      return { width: header.width, height: header.height }
    }
  }
  throw new PngFormatError('The PNG header is missing')
}

function encodeChunk(type: string, data: Uint8Array): Uint8Array {
  const output = new Uint8Array(data.length + 12)
  const view = new DataView(output.buffer)
  view.setUint32(0, data.length)
  output.set(new TextEncoder().encode(type), 4)
  output.set(data, 8)
  view.setUint32(
    8 + data.length,
    crc32(output.subarray(4, 8 + data.length)) >>> 0,
  )
  return output
}

function textChunk(entry: PngText): Uint8Array {
  if (!/^[\x20-\x7e]{1,79}$/.test(entry.keyword)) {
    throw new Error(`Invalid PNG text keyword ${JSON.stringify(entry.keyword)}`)
  }
  const keyword = new TextEncoder().encode(entry.keyword)
  const text = new TextEncoder().encode(entry.text)
  const data = new Uint8Array(keyword.length + 1 + text.length)
  data.set(keyword)
  data.set(text, keyword.length + 1)
  return encodeChunk('tEXt', data)
}

function textEntry(data: Uint8Array): PngText | undefined {
  const separator = data.indexOf(0)
  if (separator <= 0) return undefined
  const decoder = new TextDecoder('latin1')
  return {
    keyword: decoder.decode(data.subarray(0, separator)),
    text: new TextDecoder().decode(data.subarray(separator + 1)),
  }
}

/** Text chunks of a PNG, in file order. */
export function pngTextEntries(bytes: Uint8Array): PngText[] {
  const entries: PngText[] = []
  for (const item of pngChunks(bytes)) {
    if (item.type !== 'tEXt') continue
    const entry = textEntry(item.data)
    if (entry) entries.push(entry)
  }
  return entries
}

/** Returns the PNG with one `tEXt` entry set, replacing an entry with the same keyword. */
export function withPngText(bytes: Uint8Array, entry: PngText): Uint8Array {
  const parts: Uint8Array[] = [signature]
  for (const item of pngChunks(bytes)) {
    const raw = bytes.subarray(item.offset, item.end)
    if (
      item.type === 'tEXt' &&
      textEntry(item.data)?.keyword === entry.keyword
    ) {
      continue
    }
    if (item.type === 'IEND') parts.push(textChunk(entry))
    parts.push(raw)
  }
  return new Uint8Array(Buffer.concat(parts))
}

function filteredRow(
  image: RgbaImage,
  row: number,
  filter: number,
): Uint8Array {
  const stride = image.width * 4
  const output = new Uint8Array(stride + 1)
  output[0] = filter
  const start = row * stride
  for (let index = 0; index < stride; index++) {
    const left = index >= 4 ? (image.data[start + index - 4] ?? 0) : 0
    const up = row > 0 ? (image.data[start - stride + index] ?? 0) : 0
    const upLeft =
      row > 0 && index >= 4 ? (image.data[start - stride + index - 4] ?? 0) : 0
    output[index + 1] =
      ((image.data[start + index] ?? 0) - predictor(filter, left, up, upLeft)) &
      0xff
  }
  return output
}

function rowCost(row: Uint8Array): number {
  let cost = 0
  for (let index = 1; index < row.length; index++) {
    const value = row[index] ?? 0
    cost += value < 128 ? value : 256 - value
  }
  return cost
}

function bestFilteredRow(image: RgbaImage, row: number): Uint8Array {
  let best = filteredRow(image, row, 0)
  let bestCost = rowCost(best)
  for (let filter = 1; filter <= 4; filter++) {
    const candidate = filteredRow(image, row, filter)
    const cost = rowCost(candidate)
    if (cost < bestCost) {
      best = candidate
      bestCost = cost
    }
  }
  return best
}

/** Encodes an RGBA image as an 8-bit RGBA PNG with optional text entries. */
export function encodePng(
  image: RgbaImage,
  text: readonly PngText[] = [],
): Uint8Array {
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, image.width)
  view.setUint32(4, image.height)
  header.set([8, 6, 0, 0, 0], 8)
  const rows: Uint8Array[] = []
  for (let row = 0; row < image.height; row++)
    rows.push(bestFilteredRow(image, row))
  const compressed = new Uint8Array(
    deflateSync(Buffer.concat(rows), { level: 9 }),
  )
  return new Uint8Array(
    Buffer.concat([
      signature,
      encodeChunk('IHDR', header),
      ...text.map(textChunk),
      encodeChunk('IDAT', compressed),
      encodeChunk('IEND', new Uint8Array()),
    ]),
  )
}

/** Copies a rectangle out of an image; the rectangle is clamped to the image. */
export function cropImage(image: RgbaImage, rect: PixelRect): RgbaImage {
  const x = Math.max(0, Math.min(image.width, Math.round(rect.x)))
  const y = Math.max(0, Math.min(image.height, Math.round(rect.y)))
  const width = Math.max(1, Math.min(image.width - x, Math.round(rect.width)))
  const height = Math.max(
    1,
    Math.min(image.height - y, Math.round(rect.height)),
  )
  const data = new Uint8Array(width * height * 4)
  for (let row = 0; row < height; row++) {
    const start = ((y + row) * image.width + x) * 4
    data.set(image.data.subarray(start, start + width * 4), row * width * 4)
  }
  return { width, height, data }
}
