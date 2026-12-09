import type { LLMsOptions } from 'fumadocs-core/mdx-plugins/remark-llms'
import { loader } from 'fumadocs-core/source'
import { applyMdxPreset } from 'fumadocs-mdx/config'
import { defineDocs } from 'fumadocs-mdx/macro'
import { codeHighlightOptions } from './code-theme'

/**
 * The Markdown variant keeps one command per package-manager tab group: the
 * npm tab's code block, without the tab markup. An empty string keeps the
 * default output for every other node.
 */
const llmsMarkdownOptions: LLMsOptions = {
  stringify(node, _parent, state, info) {
    const npmTab =
      node.type === 'mdxJsxFlowElement' && node.name === 'CodeBlockTabs'
        ? node.children.find(
            (child) =>
              child.type === 'mdxJsxFlowElement' &&
              child.name === 'CodeBlockTab' &&
              child.attributes.some(
                (attribute) =>
                  attribute.type === 'mdxJsxAttribute' &&
                  attribute.name === 'value' &&
                  attribute.value === 'npm',
              ),
          )
        : undefined
    return npmTab && 'children' in npmTab
      ? state.containerFlow(npmTab, info)
      : ''
  },
}

const docs = defineDocs({
  dir: 'content/docs',
  docs: {
    // Exports each page's processed Markdown for /llms-full.txt and the .md routes.
    postprocess: { includeProcessedMarkdown: llmsMarkdownOptions },
    mdxOptions: applyMdxPreset({
      rehypeCodeOptions: codeHighlightOptions,
      remarkNpmOptions: {
        persist: { id: 'package-manager' },
        packageManagers: [
          { name: 'npm', command: (command) => command },
          {
            name: 'pnpm',
            command: (command) =>
              command
                .replace(/^npm install --save-dev /gm, 'pnpm add -D ')
                .replace(/^npx pickle /gm, 'pnpm exec pickle '),
          },
          {
            name: 'Yarn',
            command: (command) =>
              command
                .replace(/^npm install --save-dev /gm, 'yarn add -D ')
                .replace(/^npx pickle /gm, 'yarn pickle '),
          },
          {
            name: 'Bun',
            command: (command) =>
              command
                .replace(/^npm install --save-dev /gm, 'bun add --dev ')
                .replace(/^npx pickle /gm, 'bunx pickle '),
          },
        ],
      },
    }),
  },
})

export const source = loader({
  baseUrl: '/docs',
  source: docs.toFumadocsSource(),
})
