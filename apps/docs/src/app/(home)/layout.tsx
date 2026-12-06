import type { ReactNode } from 'react'
import { SiteFooter } from './site-footer'
import { SiteHeader } from './site-header'
import './home.css'
import './site.css'

// Shared shell for the marketing pages: home, compare, security, changelog.
export default function SiteLayout({ children }: { children: ReactNode }) {
  return (
    <div className="ph">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <SiteHeader />
      {children}
      <SiteFooter />
    </div>
  )
}
