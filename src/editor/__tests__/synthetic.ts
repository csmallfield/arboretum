/*
 * synthetic.ts — the scale test's project: editor/dev/synthetic.ts over
 * Wayside as read from disk.
 */

import { syntheticProject as generate } from '../dev/synthetic'
import { waysideTexts } from './helpers'

export function syntheticProject(conversations: number): { texts: Record<string, string>; nodes: number } {
  return generate(waysideTexts(), conversations)
}
