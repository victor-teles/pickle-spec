import { ogSize, renderOgCard } from '@/lib/og-card'

export const alt = 'Pickle Spec documentation'
export const size = ogSize
export const contentType = 'image/png'

export default function OpenGraphImage() {
  return renderOgCard({
    eyebrow: 'Docs',
    title: 'Pickle Spec documentation',
    subtitle:
      'Install the CLI, write Specifications, run them, and read the results.',
  })
}
