import { notFound } from 'next/navigation'
import { pageMarkdown } from '@/lib/llms'
import { source } from '@/lib/source'

// Serves /docs/<page>.md, which next.config.mjs rewrites here, as Markdown.
export const dynamic = 'force-static'
export const dynamicParams = false

export async function GET(
  _request: Request,
  { params }: RouteContext<'/llms.mdx/docs/[[...slug]]'>,
): Promise<Response> {
  const page = source.getPage((await params).slug)
  if (!page) notFound()
  return new Response(await pageMarkdown(page), {
    headers: { 'content-type': 'text/markdown; charset=utf-8' },
  })
}

export function generateStaticParams() {
  return source.generateParams()
}
