import { readFile } from 'node:fs/promises'
import { ImageResponse } from 'next/og'

const markUrl = new URL(
  '../../../../assets/brand/pickle-spec-mark.png',
  import.meta.url,
)

export const ogSize = { width: 1200, height: 630 }

type OgCardProps = {
  eyebrow: string
  title: string
  subtitle: string
}

// One Open Graph card layout for every route, in the home page palette.
export async function renderOgCard({ eyebrow, title, subtitle }: OgCardProps) {
  const mark = await readFile(markUrl)
  const markSrc = `data:image/png;base64,${mark.toString('base64')}`
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        background: '#ffffff',
        padding: '72px 80px',
        color: '#070706',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
        <img src={markSrc} width={33} height={49} alt="" />
        <div style={{ fontSize: 34, letterSpacing: -1 }}>Pickle Spec</div>
        <div
          style={{
            marginLeft: 12,
            fontSize: 20,
            color: '#696965',
            background: '#f3f3f0',
            padding: '6px 12px',
            borderRadius: 6,
          }}
        >
          {eyebrow}
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        <div
          style={{
            fontSize: 76,
            lineHeight: 1.05,
            letterSpacing: -3,
            maxWidth: 1000,
          }}
        >
          {title}
        </div>
        <div
          style={{
            marginTop: 28,
            fontSize: 30,
            lineHeight: 1.4,
            color: '#6e6e6e',
            maxWidth: 940,
          }}
        >
          {subtitle}
        </div>
      </div>
      <div
        style={{
          display: 'flex',
          height: 8,
          width: 160,
          borderRadius: 4,
          background: '#7bc858',
        }}
      />
    </div>,
    ogSize,
  )
}
