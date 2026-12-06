import { defineRule } from '@oxlint/plugins'
import type { ESTree } from '@oxlint/plugins'

type TypeNode = ESTree.TSType | ESTree.TSTypeParameterInstantiation

function containsTypeLiteral(node: TypeNode | null | undefined): boolean {
  if (!node) return false
  switch (node.type) {
    case 'TSTypeLiteral':
      return true
    case 'TSArrayType':
      return containsTypeLiteral(node.elementType)
    case 'TSUnionType':
    case 'TSIntersectionType':
      return node.types.some((member) => containsTypeLiteral(member))
    case 'TSTypeReference':
      return containsTypeLiteral(node.typeArguments)
    case 'TSTypeParameterInstantiation':
      return node.params.some((param) => containsTypeLiteral(param))
    case 'TSTypeOperator':
      return containsTypeLiteral(node.typeAnnotation)
    case 'TSParenthesizedType':
      return containsTypeLiteral(node.typeAnnotation)
    default:
      return false
  }
}

/** Ban anonymous object types inside type assertions; name the type near the top of the file. */
export const noInlineCastTypeRule = defineRule({
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Disallow anonymous object types in `as` and angle-bracket type assertions.',
    },
    messages: {
      inline:
        'Declare a named `type` near the top of the file and cast to it (`value as MyType`) instead of an inline object type.',
    },
  },
  createOnce(context) {
    const check = (node: ESTree.TSAsExpression | ESTree.TSTypeAssertion) => {
      if (containsTypeLiteral(node.typeAnnotation)) {
        context.report({ node: node.typeAnnotation, messageId: 'inline' })
      }
    }
    return { TSAsExpression: check, TSTypeAssertion: check }
  },
})
