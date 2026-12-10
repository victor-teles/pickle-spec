import type { RehypeCodeOptions } from 'fumadocs-core/mdx-plugins'

type ThemeMap = NonNullable<
  Extract<RehypeCodeOptions, { themes: unknown }>['themes']
>
type ShikiTheme = Exclude<NonNullable<ThemeMap[string]>, string>

/**
 * Shiki theme for docs code blocks, drawn from the brand tokens in
 * src/app/brand.css. The docs use a fixed light surface, so there is one
 * theme. Every token color keeps 4.5:1 contrast on the code block background
 * (--bg-prompt, #f7f7f4).
 */
const ink = '#070706' // --ink-primary
const muted = '#6e6e6e' // --ink-muted
const punctuation = '#5c5c58'
const pickle = '#2f7a1f' // keywords: a darker --accent-pickle
const mustard = '#875a0a' // strings
const paprika = '#a3402a' // numbers and constants
const brine = '#16707a' // functions, commands, and types
const slate = '#2b5c8c' // keys, properties, and tags

const pickleCodeTheme: ShikiTheme = {
  name: 'pickle-light',
  type: 'light',
  colors: {
    'editor.background': '#f7f7f4',
    'editor.foreground': ink,
  },
  settings: [
    { settings: { foreground: ink, background: '#f7f7f4' } },
    {
      scope: ['comment', 'punctuation.definition.comment'],
      settings: { foreground: muted, fontStyle: 'italic' },
    },
    {
      scope: [
        'punctuation',
        'meta.brace',
        'keyword.operator',
        'keyword.control.cucumber.table',
      ],
      settings: { foreground: punctuation },
    },
    {
      scope: [
        'keyword',
        'storage',
        'storage.type',
        'storage.modifier',
        'keyword.control.flow.block-scalar',
      ],
      settings: { foreground: pickle },
    },
    {
      scope: [
        'keyword.language.gherkin.feature',
        'keyword.language.gherkin.feature.scenario',
      ],
      settings: { foreground: pickle, fontStyle: 'bold' },
    },
    {
      scope: 'keyword.language.gherkin.feature.step',
      settings: { foreground: pickle, fontStyle: '' },
    },
    {
      scope: [
        'string.language.gherkin.feature.title',
        'string.language.gherkin.scenario.title.title',
      ],
      settings: { foreground: ink, fontStyle: 'bold' },
    },
    {
      scope: ['keyword.control.cucumber.table source', 'variable', 'source'],
      settings: { foreground: ink },
    },
    {
      scope: [
        'string',
        'string.unquoted.argument',
        'punctuation.definition.string',
        'markup.inline.raw',
      ],
      settings: { foreground: mustard },
    },
    {
      scope: [
        'constant',
        'constant.numeric',
        'constant.language',
        'constant.character.escape',
        'constant.other.timestamp',
        'support.constant',
        'variable.parameter.option',
      ],
      settings: { foreground: paprika },
    },
    {
      scope: [
        'entity.name.function',
        'support.function',
        'entity.name.command',
        'entity.name.type',
        'entity.name.class',
        'support.type',
        'support.class',
        'meta.function-call entity.name.function',
      ],
      settings: { foreground: brine },
    },
    {
      scope: [
        'support.type.property-name',
        'meta.object-literal.key',
        'variable.other.property',
        'variable.other.object.property',
        'entity.name.tag',
        'entity.other.attribute-name',
        'variable.other.key',
        'variable.other.env',
        // Gherkin tags (@smoke) and Scenario Outline placeholders (<name>).
        'entity.name.type.class.tsx',
        'variable.other',
      ],
      settings: { foreground: slate },
    },
    {
      scope: [
        'string.json.comments support.type.property-name',
        'string.json support.type.property-name',
        'punctuation.support.type.property-name',
      ],
      settings: { foreground: slate },
    },
    {
      scope: ['variable.other.readwrite', 'variable.other.constant'],
      settings: { foreground: ink },
    },
    { scope: 'markup.bold', settings: { fontStyle: 'bold' } },
    { scope: 'markup.italic', settings: { fontStyle: 'italic' } },
    { scope: 'markup.heading', settings: { foreground: pickle } },
    { scope: 'markup.inserted', settings: { foreground: pickle } },
    { scope: 'markup.deleted', settings: { foreground: paprika } },
    { scope: 'invalid', settings: { foreground: paprika } },
  ],
}

/** Fumadocs emits both theme variables; the docs never enter dark mode, so both use the light theme. */
export const codeHighlightOptions = {
  themes: { light: pickleCodeTheme, dark: pickleCodeTheme },
} satisfies Partial<RehypeCodeOptions>
