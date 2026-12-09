import type * as PageTree from 'fumadocs-core/page-tree'
import { llms } from 'fumadocs-core/source/llms'
import { siteUrl } from '@/lib/site-url'
import { source } from '@/lib/source'

type DocsPage = ReturnType<typeof source.getPages>[number]

/** The Markdown variant of a docs page: `/docs/guides/ci` → `/docs/guides/ci.md`. */
export function markdownUrl(url: string): string {
  return `${url}.md`
}

function absoluteUrl(path: string): string {
  return new URL(path, siteUrl).toString()
}

function treeUrls(nodes: readonly PageTree.Node[]): string[] {
  return nodes.flatMap((node) => {
    if (node.type === 'page') return [node.url]
    if (node.type === 'folder') {
      return [
        ...(node.index ? [node.index.url] : []),
        ...treeUrls(node.children),
      ]
    }
    return []
  })
}

/** Every docs page: sidebar order first, then any page the sidebar leaves out. */
export function orderedPages(): DocsPage[] {
  const pages = source.getPages()
  const byUrl = new Map(pages.map((page) => [page.url, page]))
  const ordered = treeUrls(source.getPageTree().children).flatMap((url) => {
    const page = byUrl.get(url)
    byUrl.delete(url)
    return page ? [page] : []
  })
  return [...ordered, ...byUrl.values()]
}

/** One docs page as Markdown, from the processed MDX. */
export async function pageMarkdown(page: DocsPage): Promise<string> {
  const body = await page.data.getText('processed')
  const description = page.data.description
    ? `\n\n> ${page.data.description}`
    : ''
  return `# ${page.data.title}\n\nSource: ${absoluteUrl(page.url)}${description}\n\n${body.trim()}\n`
}

function linkToMarkdown(line: string): string {
  return line.replaceAll(
    /\]\((\/docs[^)\s]*)\)/g,
    (_match, url: string) => `](${absoluteUrl(markdownUrl(url))})`,
  )
}

/**
 * The `/llms.txt` index: every docs page in sidebar order, linked to its
 * Markdown variant.
 */
export function llmsIndex(): string {
  const index = llms(source)
  const tree = source.getPageTree()
  const listed = new Set(treeUrls(tree.children))
  const unlisted = source
    .getPages()
    .filter((page) => !listed.has(page.url))
    .map((page) => {
      const description = page.data.description
        ? `: ${page.data.description}`
        : ''
      return `- [${page.data.title}](${page.url})${description}`
    })
  const sections = [
    ...tree.children.map((node) => index.indexNode(node)),
    ...(unlisted.length > 0 ? ['\n- **More**', ...unlisted] : []),
  ]
  return `# Pickle Spec

> Run readable Gherkin Specifications against web and native applications.

Every docs page is also available as Markdown: add \`.md\` to its URL. All pages in one file: ${absoluteUrl('/llms-full.txt')}

## Docs
${linkToMarkdown(sections.join('\n'))}
`
}

/** Every docs page as Markdown, in sidebar order, for `/llms-full.txt`. */
export async function llmsFull(): Promise<string> {
  const pages = await Promise.all(orderedPages().map(pageMarkdown))
  return pages.join('\n---\n\n')
}
