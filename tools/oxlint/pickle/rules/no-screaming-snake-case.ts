import { defineRule } from '@oxlint/plugins'

const screamingName = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$|^[A-Z]{3,}[0-9]*$/

/** Require camelCase variable names; CONSTANT_CASE is reserved for object keys naming external values. */
export const noScreamingSnakeCaseRule = defineRule({
  meta: {
    type: 'suggestion',
    docs: {
      description: 'Disallow SCREAMING_SNAKE_CASE variable declarations.',
    },
    messages: {
      screaming:
        'Rename `{{name}}` to camelCase. CONSTANT_CASE is allowed only for object keys that match external names such as environment variables.',
    },
  },
  createOnce(context) {
    return {
      VariableDeclarator(node) {
        if (node.id.type !== 'Identifier') return
        if (!screamingName.test(node.id.name)) return
        context.report({
          node: node.id,
          messageId: 'screaming',
          data: { name: node.id.name },
        })
      },
    }
  },
})
