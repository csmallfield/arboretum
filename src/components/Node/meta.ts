/*
 * components/Node/meta.ts — how each node type and conversation kind is
 * labelled and coloured: one table, read by the canvas, the tree, the
 * inspector and Playtest. Swatches are names of the --swatch-* tokens.
 */

import type { ConversationKind, Node } from '@/bdf4'

export const NODE_META: Record<Node['type'], { label: string; swatch: string; hint: string }> = {
  line:   { label: 'Line',   swatch: 'sky',      hint: 'A speaker says one of its variants' },
  choice: { label: 'Choice', swatch: 'amber',    hint: 'The player picks one option' },
  do:     { label: 'Do',     swatch: 'sage',     hint: 'Runs assignments and commands' },
  select: { label: 'Select', swatch: 'violet',   hint: 'Takes one case by condition, at random or in turn' },
  check:  { label: 'Check',  swatch: 'rose',     hint: 'Resolves a test; one output per outcome' },
  call:   { label: 'Call',   swatch: 'teal',     hint: 'Runs another conversation, then continues' },
  jump:   { label: 'Jump',   swatch: 'lavender', hint: 'Goes elsewhere and does not come back' },
  end:    { label: 'End',    swatch: 'fog',      hint: 'Ends the conversation (or returns from a call)' },
}

export const KIND_META: Record<ConversationKind, { glyph: string; label: string; swatch: string }> = {
  scene: { glyph: '◆', label: 'scene', swatch: 'sky' },
  topic: { glyph: '❖', label: 'topic', swatch: 'amber' },
  bark:  { glyph: '❝', label: 'bark',  swatch: 'sage' },
  logic: { glyph: '⑂', label: 'logic', swatch: 'violet' },
}
