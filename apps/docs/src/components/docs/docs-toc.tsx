'use client'

import { useActiveAnchor, useTOCItems } from 'fumadocs-ui/components/toc'

// "On this page": a quiet list where the section in view gets the pickle rule.
export function DocsToc() {
  const items = useTOCItems()
  const activeAnchor = useActiveAnchor()

  if (items.length === 0) {
    return <div id="nd-toc-placeholder" />
  }

  return (
    <nav id="nd-toc" className="toc-aside" aria-labelledby="toc-title">
      <p id="toc-title" className="toc-title">
        On this page
      </p>
      <ul className="toc-list">
        {items.map((item) => {
          const active = item.url === `#${activeAnchor}`
          return (
            <li key={item.url}>
              <a
                href={item.url}
                className={active ? 'toc-link is-active' : 'toc-link'}
                data-depth={item.depth}
                aria-current={active ? 'location' : undefined}
              >
                {item.title}
              </a>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
