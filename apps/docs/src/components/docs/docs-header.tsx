'use client'

import { useSearchContext } from 'fumadocs-ui/contexts/search'
import { useNotebookLayout } from 'fumadocs-ui/layouts/notebook'
import Link from 'next/link'
import type { ComponentProps } from 'react'
import { PickleMark } from '@/components/pickle-mark'
import { SiteNav } from '@/components/site-nav'

// The docs header carries the same brand, mono navigation, and 68px height as
// the marketing header, plus search and the mobile sidebar toggle.
export function DocsHeader(props: ComponentProps<'header'>) {
  const { slots } = useNotebookLayout()
  const search = useSearchContext()
  const SidebarTrigger = slots.sidebar.trigger

  return (
    <header {...props} id="nd-subnav" className="docs-header">
      <div className="docs-header-left">
        <SidebarTrigger
          className="mobile-menu-btn"
          aria-label="Open navigation"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <line x1="4" y1="7" x2="20" y2="7" />
            <line x1="4" y1="12" x2="20" y2="12" />
            <line x1="4" y1="17" x2="20" y2="17" />
          </svg>
        </SidebarTrigger>
        <Link href="/" className="brand" aria-label="Pickle Spec home">
          <PickleMark height={34} className="brand-mark" />
          <span className="brand-wordmark">Pickle Spec</span>
          <span className="brand-badge">Docs</span>
        </Link>
      </div>

      <div className="docs-header-right">
        {search.enabled ? (
          <button
            type="button"
            className="search-trigger"
            aria-label="Search documentation"
            onClick={() => search.setOpenSearch(true)}
          >
            <span className="search-trigger-left">
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="7" />
                <line x1="20" y1="20" x2="16.65" y2="16.65" />
              </svg>
              <span className="search-trigger-label">Search docs...</span>
            </span>
            <kbd className="search-kbd">⌘K</kbd>
          </button>
        ) : null}
        <SiteNav />
      </div>
    </header>
  )
}
