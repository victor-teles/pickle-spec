import { defineRule } from '@oxlint/plugins'
import type { ESTree } from '@oxlint/plugins'

function isArrayLiteral(node: ESTree.Node | undefined): boolean {
  if (!node) return false
  if (node.type === 'ArrayExpression') return true
  if (node.type === 'TSAsExpression' || node.type === 'TSSatisfiesExpression') {
    return isArrayLiteral(node.expression)
  }
  return false
}

/** CLI choice parsers take a named `as const` list whose element type is the input type. */
export const noInlineChoiceListRule = defineRule({
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Disallow inline array literals as the allowed values passed to oneOf().',
    },
    messages: {
      inline:
        'Declare the allowed values once where the concept is owned (`export const choices = [...] as const`), derive its type with `(typeof choices)[number]`, and pass that constant here.',
    },
  },
  createOnce(context) {
    return {
      CallExpression(node) {
        if (node.callee.type !== 'Identifier' || node.callee.name !== 'oneOf')
          return
        if (isArrayLiteral(node.arguments[1])) {
          context.report({ node: node.arguments[1], messageId: 'inline' })
        }
      },
    }
  },
})
