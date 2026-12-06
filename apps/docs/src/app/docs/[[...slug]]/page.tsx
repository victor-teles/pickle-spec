import { getBreadcrumbItems } from 'fumadocs-core/breadcrumb'
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
} from 'fumadocs-ui/layouts/notebook/page'
import { createRelativeLink } from 'fumadocs-ui/mdx'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { DocsPager } from '@/components/docs/docs-pager'
import { DocsToc } from '@/components/docs/docs-toc'
import { getMdxComponents } from '@/components/mdx'
import { source } from '@/lib/source'

interface DocsRouteProps {
  params: Promise<{ slug?: string[] }>
}

export default async function DocsRoute({ params }: DocsRouteProps) {
  const page = source.getPage((await params).slug)
  if (!page) notFound()
  // JSX component identifiers must start with an uppercase letter.
  // biome-ignore lint/style/useNamingConvention: compiled MDX component
  const MdxContent = page.data.body
  const [section] = getBreadcrumbItems(page.url, source.getPageTree())

  return (
    <DocsPage
      toc={page.data.toc}
      full={page.data.full}
      tableOfContent={{ component: <DocsToc /> }}
      breadcrumb={{ enabled: false }}
      footer={{ component: <DocsPager url={page.url} /> }}
    >
      {section ? (
        <div className="article-eyebrow">
          <span className="section-tag">{section.name}</span>
        </div>
      ) : null}
      <DocsTitle className="article-title">{page.data.title}</DocsTitle>
      <DocsDescription className="article-lead">
        {page.data.description}
      </DocsDescription>
      <div className="article-divider" />
      <DocsBody>
        <MdxContent
          components={getMdxComponents({
            a: createRelativeLink(source, page),
          })}
        />
      </DocsBody>
    </DocsPage>
  )
}

export function generateStaticParams() {
  return source.generateParams()
}

export async function generateMetadata({
  params,
}: DocsRouteProps): Promise<Metadata> {
  const page = source.getPage((await params).slug)
  if (!page) notFound()
  return {
    title: page.data.title,
    description: page.data.description,
    alternates: { canonical: page.url },
  }
}
