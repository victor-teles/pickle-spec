import { defineRule } from '@oxlint/plugins'
import type { ESTree } from '@oxlint/plugins'

type FunctionNode = ESTree.Function | ESTree.ArrowFunctionExpression

function unwrapAssertion(
  expression: ESTree.Expression,
): ESTree.Expression | null {
  let current = expression
  let sawAssertion = false
  while (
    current.type === 'TSAsExpression' ||
    current.type === 'TSTypeAssertion' ||
    current.type === 'ParenthesizedExpression'
  ) {
    if (current.type !== 'ParenthesizedExpression') sawAssertion = true
    current = current.expression
  }
  return sawAssertion ? current : null
}

function returnedExpression(node: FunctionNode): ESTree.Expression | null {
  const body = node.body
  if (!body) return null
  if (body.type !== 'BlockStatement' && body.type !== 'FunctionBody')
    return body
  if (body.body.length !== 1) return null
  const [statement] = body.body
  return statement.type === 'ReturnStatement' ? statement.argument : null
}

function isCastOfOwnParameter(node: FunctionNode): boolean {
  if (node.params.length !== 1) return false
  const [param] = node.params
  if (param.type !== 'Identifier') return false
  const returned = returnedExpression(node)
  if (!returned) return false
  const cast = unwrapAssertion(returned)
  return cast?.type === 'Identifier' && cast.name === param.name
}

/** Ban helpers whose only job is casting their single argument; cast at the point of use. */
export const noCastHelperRule = defineRule({
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Disallow one-parameter functions that only return a type assertion of that parameter.',
    },
    messages: {
      helper:
        'This helper only wraps a cast. Cast at the point of use (`value as MyType`) or parse the value with a schema.',
    },
  },
  createOnce(context) {
    const check = (node: FunctionNode) => {
      if (isCastOfOwnParameter(node))
        context.report({ node, messageId: 'helper' })
    }
    return {
      FunctionDeclaration: check,
      FunctionExpression: check,
      ArrowFunctionExpression: check,
    }
  },
})
