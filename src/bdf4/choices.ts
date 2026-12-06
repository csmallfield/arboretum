/*
 * bdf4/choices.ts — what picking a value would make the validator say.
 *
 * An editor offers lists of choices for a member (a Call's target, an
 * include's topic, a speaker, the variable an action sets, a command, a
 * check model, a node to route to, the entity a dispatch block answers…).
 * A choice that would produce a diagnostic if picked is shown as such, with
 * the reason. The answer comes from the validator itself, never from a
 * second list of rules: each candidate is applied to a copy and checked.
 *
 *   nodeChoiceProblems   a member of one node: the node alone in a copy of
 *                        its conversation (same kind, partner, roles,
 *                        params, memory) through validateConversation —
 *                        node-level checks, cheap enough for hundreds of
 *                        candidates; with `flow`, the whole file through
 *                        validateFlow (a route can close a cycle elsewhere;
 *                        what becomes unreachable is the rewiring itself,
 *                        not the choice, and is not counted)
 *   conversationChoiceProblems   a member of the conversation itself
 *                        (dispatch.entity, partner): the file without its
 *                        nodes through validateConversation
 *
 * A candidate's problems are the diagnostics at or under the member, plus
 * any other diagnostic of the node (or, for flow, of the file) that the
 * current value does not already have. retargetNode() is the one way a Call
 * or Jump changes target (the inspector uses it too), so a target is judged
 * as it would really be written: bindings the new target still declares
 * kept, required ones filled with a placeholder.
 */

import type { Diagnostic } from './diagnostics'
import type { LoadedConversation, Project } from './model'
import { literalFor } from './nodekit'
import type { ConversationFile, Node } from './types'
import { validateConversation } from './validate-conversation'
import { validateFlow } from './validate-flow'

/** A Call or Jump pointed at another conversation: bindings it still declares kept, required ones filled with placeholders, entry and partner kept only where they still apply. */
export function retargetNode(project: Pick<Project, 'schema' | 'entities' | 'index'>, node: Node, address: string): Node {
  if (node.type !== 'call' && node.type !== 'jump') return node
  const t = project.index.conversationByAddress.get(address)?.file
  const declared = new Set([...Object.keys(t?.params ?? {}), ...Object.keys(t?.roles ?? {})])
  const args: Record<string, string> = Object.fromEntries(Object.entries(node.args ?? {}).filter(([k]) => declared.has(k)))
  for (const [r, ty] of Object.entries(t?.roles ?? {})) if (!(r in args)) args[r] = literalFor(ty, project)
  for (const [p, d] of Object.entries(t?.params ?? {})) if (!(p in args) && d.default === undefined) args[p] = literalFor(d.type, project)
  const out = { ...node, target: address, args: Object.keys(args).length ? args : undefined, entry: node.entry && t?.entries[node.entry] ? node.entry : undefined, partner: t?.partner ? node.partner : undefined }
  return JSON.parse(JSON.stringify(out)) as Node
}

const keyOf = (d: Diagnostic, rel: string) => `${d.code}|${rel}|${d.message}`

/** The loaded conversation with another file (a trial copy). */
const withFile = (conv: LoadedConversation, file: ConversationFile): LoadedConversation => ({ ...conv, file })

/** A member path relative to a node: `next`, `options[2].include`, `do[0].set`. Matches the member itself and anything under it. */
const under = (rel: string, member: string) => rel === member || rel.startsWith(`${member}.`) || rel.startsWith(`${member}[`)

/**
 * For each candidate value of a member of `node` (in conversation `address`; the node may be one not
 * yet in the file, e.g. a Call about to be created): the diagnostics picking it would produce.
 * `nodeFor(value)` is the node as it would be written with that value. Candidates without problems
 * are left out of the result.
 */
export function nodeChoiceProblems(
  project: Project, address: string, node: Node, member: string, candidates: readonly string[],
  nodeFor: (value: string) => Node, opts: { flow?: boolean } = {},
): Map<string, Diagnostic[]> {
  const conv = project.index.conversationByAddress.get(address)
  const out = new Map<string, Diagnostic[]>()
  if (!conv) return out
  if (opts.flow) {
    const index = conv.file.nodes.findIndex(n => n.uid === node.uid)
    if (index < 0) return out
    const fileWith = (n: Node): ConversationFile => ({ ...conv.file, nodes: conv.file.nodes.map((m, i) => (i === index ? n : m)) })
    const prefix = `nodes[${index}].`
    const rel = (d: Diagnostic) => (d.path?.startsWith(prefix) ? d.path.slice(prefix.length) : `@${d.path ?? ''}`)
    const base = new Set(validateFlow(withFile(conv, fileWith(node))).filter(d => !(d.uid === node.uid && under(rel(d), member))).map(d => keyOf(d, rel(d))))
    for (const c of candidates) {
      // re-pointing a route leaves its old target unreachable whatever is picked: that is the rewiring, not the choice
      const found = validateFlow(withFile(conv, fileWith(nodeFor(c)))).filter(d => d.code !== 'flow.unreachable' && ((d.uid === node.uid && under(rel(d), member)) || !base.has(keyOf(d, rel(d)))))
      if (found.length) out.set(c, found)
    }
    return out
  }
  // the node alone, in a copy of its conversation: its own checks, in its conversation's scope
  const alone = (n: Node): ConversationFile => ({ ...conv.file, nodes: [n], entries: { start: n.uid } })
  const mine = (d: Diagnostic) => d.path?.startsWith('nodes[0]') === true
  const rel = (d: Diagnostic) => (d.path ?? '').replace(/^nodes\[0\]\.?/, '')
  const base = new Set(validateConversation(project, withFile(conv, alone(node))).filter(d => mine(d) && !under(rel(d), member)).map(d => keyOf(d, rel(d))))
  for (const c of candidates) {
    const found = validateConversation(project, withFile(conv, alone(nodeFor(c)))).filter(d => mine(d) && (under(rel(d), member) || !base.has(keyOf(d, rel(d)))))
    if (found.length) out.set(c, found)
  }
  return out
}

/** For each candidate value of a member of the conversation itself: the diagnostics at or under it that picking it would produce. */
export function conversationChoiceProblems(
  project: Project, address: string, member: string, candidates: readonly string[], fileFor: (value: string) => ConversationFile,
): Map<string, Diagnostic[]> {
  const conv = project.index.conversationByAddress.get(address)
  const out = new Map<string, Diagnostic[]>()
  if (!conv) return out
  const bare = (f: ConversationFile): ConversationFile => ({ ...f, nodes: [] })
  for (const c of candidates) {
    const found = validateConversation(project, withFile(conv, bare(fileFor(c)))).filter(d => d.path !== undefined && under(d.path, member))
    if (found.length) out.set(c, found)
  }
  return out
}
