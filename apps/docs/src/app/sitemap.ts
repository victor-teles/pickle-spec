import type { MetadataRoute } from 'next'
import { siteUrl } from '@/lib/site-url'
import { source } from '@/lib/source'

const sitePaths = ['/', '/compare', '/security', '/changelog']

export default function sitemap(): MetadataRoute.Sitemap {
  const paths = [...sitePaths, ...source.getPages().map((page) => page.url)]
  return paths.map((path) => ({ url: new URL(path, siteUrl).toString() }))
}
