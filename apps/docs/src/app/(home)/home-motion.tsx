'use client'

import { useEffect } from 'react'

type RevealGroup = {
  trigger: () => Element | null
  targets: () => HTMLElement[]
  container?: () => HTMLElement | null
  delay: (index: number) => number
  threshold: number
}

const revealGroups: RevealGroup[] = [
  {
    trigger: () => document.querySelector('.ph .reveal-feature'),
    targets: () => [
      ...document.querySelectorAll<HTMLElement>('.ph .reveal-feature'),
    ],
    delay: (index) => index * 90,
    threshold: 0.15,
  },
  {
    trigger: () => document.getElementById('gherkin-card'),
    targets: () => [
      ...document.querySelectorAll<HTMLElement>('#gherkin-card .gherkin-line'),
    ],
    container: () => document.getElementById('gherkin-card'),
    delay: (index) => index * 40,
    threshold: 0.2,
  },
  {
    trigger: () => document.getElementById('run-log-card'),
    targets: () => [
      ...document.querySelectorAll<HTMLElement>('#run-log-card .log-line'),
    ],
    container: () => document.getElementById('run-log-card'),
    delay: (index) => index * 120,
    threshold: 0.2,
  },
  {
    trigger: () => document.getElementById('failure-card'),
    targets: () => [],
    container: () => document.getElementById('failure-card'),
    delay: () => 0,
    threshold: 0.25,
  },
  {
    trigger: () => document.getElementById('tool-grid'),
    targets: () => [
      ...document.querySelectorAll<HTMLElement>('#tool-grid .reveal-tool'),
    ],
    delay: (index) => (index >= 4 ? 100 : 0),
    threshold: 0.15,
  },
]

// Entrance and scroll reveals from the page design, plus the prompt copy button.
export function HomeMotion() {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>('.ph')
    if (!root) return () => {}
    const frame = requestAnimationFrame(() => root.classList.add('is-loaded'))

    const reduced = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches
    const observers: IntersectionObserver[] = []
    for (const group of revealGroups) {
      const reveal = () => {
        group.targets().forEach((target, index) => {
          target.style.transitionDelay = `${group.delay(index)}ms`
          if (!group.container) target.classList.add('is-visible')
        })
        group.container?.()?.classList.add('is-visible')
      }
      const trigger = group.trigger()
      if (!trigger) continue
      if (reduced || !('IntersectionObserver' in window)) {
        reveal()
        continue
      }
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            reveal()
            observer.disconnect()
          }
        },
        { threshold: group.threshold },
      )
      observer.observe(trigger)
      observers.push(observer)
    }

    const copyButton = document.getElementById('copy-prompt-btn')
    const copyStatus = document.getElementById('copy-prompt-status')
    const promptText = document.getElementById('agent-prompt-text')
    let statusTimer: ReturnType<typeof setTimeout> | undefined
    const showStatus = (message: string) => {
      if (!copyStatus) return
      copyStatus.textContent = message
      clearTimeout(statusTimer)
      statusTimer = setTimeout(() => (copyStatus.textContent = ''), 2000)
    }
    const copy = async () => {
      copyButton?.classList.add('is-pressed')
      setTimeout(() => copyButton?.classList.remove('is-pressed'), 140)
      const text = promptText?.textContent?.replaceAll(/\s+/g, ' ').trim()
      if (!text) return
      try {
        await navigator.clipboard.writeText(text)
        showStatus('Copied')
      } catch {
        showStatus('Copy failed. Select the text instead.')
      }
    }
    copyButton?.addEventListener('click', copy)

    return () => {
      cancelAnimationFrame(frame)
      observers.forEach((observer) => observer.disconnect())
      copyButton?.removeEventListener('click', copy)
      clearTimeout(statusTimer)
    }
  }, [])

  return null
}
