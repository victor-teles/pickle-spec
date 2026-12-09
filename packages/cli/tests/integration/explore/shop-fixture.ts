/**
 * The planted-bug shop and its scripted explorer, shared by the explore and
 * MCP integration tests.
 */

/**
 * Evidence for `pickle explore`, without a model, network, or browser:
 * a local shop (Bun.serve) with a planted bug, and a scripted web automation
 * (pickle.extensions.ts) that drives it over HTTP and plays the model's part.
 *
 * Planted bug: adding the notebook twice shows "1 item" in the cart.
 */
export const fakeFactory = `const env = process.env

function selectorFor(prompt) {
  const quoted = prompt.match(/"([^"]+)"/)
  if (quoted) return 'text=' + quoted[1]
  if (/add to cart/i.test(prompt)) return '#add-notebook'
  if (/cart/i.test(prompt)) return '#cart-link'
  return '#unknown'
}

function literal(template) {
  return template.segments.map((segment) => segment.literal ?? '').join('')
}

function automation() {
  const base = env.PICKLE_EXPLORE_SHOP_URL
  const cart = crypto.randomUUID()
  let current = base + '/'
  let added = 0
  const url = (path) => base + path + '?cart=' + cart
  async function pageText() {
    const path = new URL(current).pathname
    return (await fetch(url(path))).text()
  }
  async function click(selector) {
    if (selector === '#add-notebook') {
      await fetch(url('/cart/add'), { method: 'POST' })
      added += 1
      return { success: true }
    }
    if (selector === '#cart-link') {
      current = base + '/cart'
      return { success: true }
    }
    return { success: false, message: 'No element matches ' + selector }
  }
  return {
    async navigate(target) {
      current = target
    },
    async observe(prompt) {
      // Lets tests see every instruction that reached the model.
      if (env.PICKLE_EXPLORE_OBSERVE_LOG) {
        const { appendFile } = await import('node:fs/promises')
        await appendFile(env.PICKLE_EXPLORE_OBSERVE_LOG, JSON.stringify(prompt) + '\\n')
      }
      return [{ description: prompt, handle: { selector: selectorFor(prompt), method: 'click' } }]
    },
    async act(action) {
      return click(action.handle?.selector ?? selectorFor(action.description))
    },
    async verify(prompt) {
      const quoted = prompt.match(/"([^"]+)"/)
      const expected = quoted ? quoted[1] : prompt
      const text = await pageText()
      return { meetsExpectation: text.includes(expected), actualState: text.replace(/<[^>]+>/g, ' ').trim() }
    },
    async compileAssertion() {
      return []
    },
    async executeInstruction(instruction) {
      const selector = instruction.locator ? literal(instruction.locator.selector) : ''
      if (instruction.kind === 'click') return click(selector)
      if (selector.startsWith('text=')) {
        const text = await pageText()
        const expected = selector.slice(5)
        return text.includes(expected)
          ? { success: true }
          : { success: false, actualState: text.replace(/<[^>]+>/g, ' ').trim(), message: 'Expected "' + expected + '"' }
      }
      return { success: true }
    },
    async exploreTurn(request) {
      // Lets tests see what reached the model (the last turn's request).
      if (env.PICKLE_EXPLORE_REQUEST_LOG) {
        await Bun.write(env.PICKLE_EXPLORE_REQUEST_LOG, JSON.stringify(request))
      }
      const path = new URL(current).pathname
      if (added < 2) {
        return { pageSummary: 'The shop lists a notebook', findings: [], done: false, nextAction: 'Click the Add to cart button for the notebook' }
      }
      if (path !== '/cart') {
        return { pageSummary: 'The shop lists a notebook', findings: [], done: false, nextAction: 'Open the cart' }
      }
      const text = await pageText()
      const findings = text.includes('1 item')
        ? [{ title: 'Cart shows 1 item after adding the notebook twice', severity: 'high', expected: 'The cart shows "2 items"', actual: 'The cart shows "1 item"' + (env.PICKLE_EXPLORE_ECHO ? ' near ' + env[env.PICKLE_EXPLORE_ECHO] : '') }]
        : []
      return { pageSummary: 'The cart page', findings, done: true, nextAction: '' }
    },
    async summarizeTarget() {
      return { format: 'summary', summary: '', location: current }
    },
    async accessibilitySnapshot() {
      const text = (await pageText()).replace(/<[^>]+>/g, ' ').replace(/\\s+/g, ' ').trim()
      const echo = env.PICKLE_EXPLORE_ECHO ? ' ' + env[env.PICKLE_EXPLORE_ECHO] : ''
      return { url: current, title: 'Shop', tree: 'RootWebArea "Shop"\\n  ' + text + echo }
    },
    async readIsolationState() {
      return { cookieCount: 0, storageKeyCount: 0 }
    },
    async screenshot() {
      return new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
    },
    async close() {},
  }
}

export default {
  webAutomationFactory: {
    async launch() {
      return {
        async openContext() {
          return automation()
        },
        async close() {},
      }
    },
  },
}
`

export function shop(state: { fixed: boolean }) {
  const carts = new Map<string, number>()
  return Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const url = new URL(request.url)
      const cart = url.searchParams.get('cart') ?? 'default'
      const count = carts.get(cart) ?? 0
      if (url.pathname === '/cart/add' && request.method === 'POST') {
        // The planted bug: the quantity is set to one instead of increased.
        carts.set(cart, state.fixed ? count + 1 : 1)
        return new Response(null, { status: 204 })
      }
      if (url.pathname === '/cart') {
        return new Response(
          `<p id="cart-count">${count} ${count === 1 ? 'item' : 'items'}</p>`,
          { headers: { 'content-type': 'text/html' } },
        )
      }
      return new Response(
        '<h1>Shop</h1><p>Notebook</p><button id="add-notebook">Add to cart</button><a id="cart-link" href="/cart">Cart</a>',
        { headers: { 'content-type': 'text/html' } },
      )
    },
  })
}
