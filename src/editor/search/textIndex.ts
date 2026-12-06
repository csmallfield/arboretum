/*
 * editor/search/textIndex.ts — the open project's text index (bdf4
 * search.ts), one per ProjectDoc, synced lazily before each query (only
 * conversations whose file changed are re-indexed).
 */

import { TextIndex } from '@/bdf4'
import type { ProjectDoc } from '../doc/ProjectDoc'

const indexes = new WeakMap<ProjectDoc, { ix: TextIndex; rev: number }>()

export function textIndexFor(doc: ProjectDoc): TextIndex {
  let e = indexes.get(doc)
  if (!e) { e = { ix: new TextIndex(doc.project), rev: doc.revision }; indexes.set(doc, e) }
  else if (e.rev !== doc.revision) { e.ix.sync(doc.project); e.rev = doc.revision }
  return e.ix
}
