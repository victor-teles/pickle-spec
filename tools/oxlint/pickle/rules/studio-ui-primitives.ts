import { defineRule } from '@oxlint/plugins'

const studioSource = /(?:^|\/)packages\/studio\/src\//
const registryPrimitives = /(?:^|\/)packages\/studio\/src\/components\/ui\//
const controlElements = new Set([
  'button',
  'dialog',
  'input',
  'select',
  'table',
  'tbody',
  'td',
  'textarea',
  'th',
  'thead',
  'tr',
])

function isProductSource(filename: string): boolean {
  const path = filename.replaceAll('\\', '/')
  return studioSource.test(path) && !registryPrimitives.test(path)
}

/** Studio product code composes shadcn Mira primitives from `@/components/ui` instead of raw controls. */
export const studioUiPrimitivesRule = defineRule({
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow raw control elements and direct @base-ui/react imports outside packages/studio/src/components/ui.',
    },
    messages: {
      element:
        'Use the shadcn Mira primitive from `@/components/ui/*` instead of a raw <{{name}}>. Missing primitive? Run `bunx shadcn@latest add <name>` in packages/studio.',
      baseUi:
        'Import the shadcn Mira primitive from `@/components/ui/*`. Only registry files in src/components/ui may wrap @base-ui/react.',
      bunServe:
        'Studio routing belongs in TanStack file routes, server functions, or server routes; the CLI owns the process host. Do not call Bun.serve here.',
    },
  },
  createOnce(context) {
    return {
      before() {
        return isProductSource(context.filename)
      },
      JSXOpeningElement(node) {
        if (node.name.type !== 'JSXIdentifier') return
        if (!controlElements.has(node.name.name)) return
        context.report({
          node,
          messageId: 'element',
          data: { name: node.name.name },
        })
      },
      ImportDeclaration(node) {
        if (node.source.value.startsWith('@base-ui/react')) {
          context.report({ node, messageId: 'baseUi' })
        }
      },
      MemberExpression(node) {
        if (node.object.type !== 'Identifier' || node.object.name !== 'Bun')
          return
        if (
          node.property.type === 'Identifier' &&
          node.property.name === 'serve'
        ) {
          context.report({ node, messageId: 'bunServe' })
        }
      },
    }
  },
})
