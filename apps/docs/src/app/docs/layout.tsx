import { DocsLayout } from 'fumadocs-ui/layouts/notebook'
import type { ReactNode } from 'react'
import { DocsHeader } from '@/components/docs/docs-header'
import {
  DocsSidebarFolder,
  DocsSidebarItem,
  DocsSidebarSeparator,
} from '@/components/docs/docs-sidebar'
import { source } from '@/lib/source'
import './docs.css'

export default function DocsRootLayout({ children }: { children: ReactNode }) {
  return (
    <DocsLayout
      tree={source.getPageTree()}
      nav={{ mode: 'top' }}
      themeSwitch={{ enabled: false }}
      slots={{ header: DocsHeader }}
      sidebar={{
        collapsible: false,
        components: {
          Item: DocsSidebarItem,
          Folder: DocsSidebarFolder,
          Separator: DocsSidebarSeparator,
        },
      }}
      containerProps={{ className: 'pd' }}
    >
      {children}
    </DocsLayout>
  )
}
