import { ogSize, renderOgCard } from '@/lib/og-card'

export const alt = 'Pickle Spec: What changed'
export const size = ogSize
export const contentType = 'image/png'

export default function OpenGraphImage() {
  return renderOgCard({
    eyebrow: 'Changelog',
    title: 'What changed',
    subtitle: 'Release notes for every Pickle Spec release.',
  })
}
