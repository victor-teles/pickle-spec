import { eslintCompatPlugin } from '@oxlint/plugins'

import { noCastHelperRule } from './rules/no-cast-helper.ts'
import { noInlineCastTypeRule } from './rules/no-inline-cast-type.ts'
import { noInlineChoiceListRule } from './rules/no-inline-choice-list.ts'
import { noScreamingSnakeCaseRule } from './rules/no-screaming-snake-case.ts'
import { studioUiPrimitivesRule } from './rules/studio-ui-primitives.ts'

/** Repository conventions enforced as lint instead of agent-instruction prose. */
const picklePlugin = eslintCompatPlugin({
  meta: { name: 'pickle' },
  rules: {
    'no-cast-helper': noCastHelperRule,
    'no-inline-cast-type': noInlineCastTypeRule,
    'no-inline-choice-list': noInlineChoiceListRule,
    'no-screaming-snake-case': noScreamingSnakeCaseRule,
    'studio-ui-primitives': studioUiPrimitivesRule,
  },
})

export default picklePlugin
