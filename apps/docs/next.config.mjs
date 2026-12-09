import { fileURLToPath } from 'node:url'
import { createMDX } from 'fumadocs-mdx/next'

const withMdx = createMDX()

/** @type {import('next').NextConfig} */
const config = {
  reactStrictMode: true,
  turbopack: {
    root: fileURLToPath(new URL('../..', import.meta.url)),
  },
  async rewrites() {
    // A docs page URL plus `.md` returns the page as Markdown.
    return [
      { source: '/docs.md', destination: '/llms.mdx/docs' },
      { source: '/docs/:path*.md', destination: '/llms.mdx/docs/:path*' },
    ]
  },
}

export default withMdx(config)
