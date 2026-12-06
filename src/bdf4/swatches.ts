/*
 * bdf4/swatches.ts — the named colours a layout may use.
 *
 * A backdrop's `color` is one of these names, never a CSS colour: a name
 * reads the same in a dark and a light theme (each editor theme maps it to
 * its own pair of colours) and two writers cannot pick 150 shades of
 * almost-blue. The editor's design tokens define --swatch-<name> and
 * --swatch-<name>-surface for every entry (a test checks it); the validator
 * reports any other value as layout.bad_color.
 */

export const SWATCHES = [
  'amber', 'sage', 'sky', 'sand', 'violet', 'rose', 'slate', 'fog',
  'crimson', 'emerald', 'cobalt', 'gold', 'coral', 'lilac', 'teal', 'pine',
  'rust', 'mauve', 'periwinkle', 'mint', 'ochre', 'lavender', 'jade', 'wine',
] as const

export type Swatch = typeof SWATCHES[number]

export function isSwatch(s: string): s is Swatch {
  return (SWATCHES as readonly string[]).includes(s)
}
