// Next.js declares these in next-env.d.ts, which is generated and gitignored.
// Declaring them here keeps type checks working before `next typegen` runs.
declare module '*.png' {
  const source: import('next/image').StaticImageData
  export default source
}

declare module '*.webp' {
  const source: import('next/image').StaticImageData
  export default source
}
