'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { repoUrl } from '@/lib/site-links'

const navItems = [
  { href: '/docs', label: 'Docs' },
  { href: '/compare', label: 'Compare' },
  { href: '/changelog', label: 'Changelog' },
]

export function SiteNav() {
  const pathname = usePathname()
  return (
    <nav className="site-nav" aria-label="Primary">
      {navItems.map((item) => {
        const active =
          pathname === item.href || pathname.startsWith(`${item.href}/`)
        return (
          <Link
            key={item.href}
            href={item.href}
            className={active ? 'nav-link is-active' : 'nav-link'}
            aria-current={active ? 'page' : undefined}
          >
            {item.label}
          </Link>
        )
      })}
      <a
        href={repoUrl}
        className="nav-link nav-optional"
        target="_blank"
        rel="noopener noreferrer"
      >
        GitHub
      </a>
    </nav>
  )
}
