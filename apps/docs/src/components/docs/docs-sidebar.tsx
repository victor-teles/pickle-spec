'use client'

import type * as PageTree from 'fumadocs-core/page-tree'
import { SidebarItem } from 'fumadocs-ui/components/sidebar/base'
import { usePathname } from 'next/navigation'
import type { ReactNode } from 'react'

// The docs sidebar reads as flat groups: a mono group title over its pages,
// with no collapsing. The Fumadocs page tree still decides the order.

function isCurrent(url: string, pathname: string) {
  return url === pathname || `${url}/` === pathname
}

function DocsSidebarLink({
  url,
  children,
}: {
  url: string
  children: ReactNode
}) {
  const active = isCurrent(url, usePathname())
  return (
    <SidebarItem
      href={url}
      active={active}
      aria-current={active ? 'page' : undefined}
      className="sidebar-link"
    >
      {children}
    </SidebarItem>
  )
}

export function DocsSidebarItem({ item }: { item: PageTree.Item }) {
  return <DocsSidebarLink url={item.url}>{item.name}</DocsSidebarLink>
}

export function DocsSidebarSeparator({ item }: { item: PageTree.Separator }) {
  return <p className="sidebar-group-title">{item.name}</p>
}

export function DocsSidebarFolder({
  item,
  children,
}: {
  item: PageTree.Folder
  children: ReactNode
}) {
  return (
    <div className="sidebar-group">
      <p className="sidebar-group-title">{item.name}</p>
      <div className="sidebar-list">
        {item.index ? (
          <DocsSidebarLink url={item.index.url}>Overview</DocsSidebarLink>
        ) : null}
        {children}
      </div>
    </div>
  )
}
