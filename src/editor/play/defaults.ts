/*
 * editor/play/defaults.ts — who a conversation is played with when the
 * author has not said: its partner (the dispatch entity when it names one,
 * else the first entity of the declared type that is not the player) and
 * one entity per role (of the role's type, not the partner or the player).
 * The Playtest panel shows these choices and lets the author change them.
 */

import type { Project } from '@/bdf4'

export function startDefaults(project: Project, address: string): { partner?: string; roles: Record<string, string> } {
  const f = project.index.conversationByAddress.get(address)?.file
  if (!f) return { roles: {} }
  const ofType = (t: string) => [...project.entities.entries].filter(([id, e]) => e.decl.type === t && id !== project.entities.player).map(([id]) => id)
  const type = f.partner?.startsWith('ref:') ? f.partner.slice(4) : null
  const d = f.dispatch?.entity
  const partner = type ? (d && project.entities.entries.get(d)?.decl.type === type ? d : ofType(type)[0]) : undefined
  const roles: Record<string, string> = {}
  for (const [r, t] of Object.entries(f.roles ?? {})) {
    const pick = ofType(t.slice(4)).find(id => id !== partner)
    if (pick) roles[r] = pick
  }
  return { ...(partner ? { partner } : {}), roles }
}

/** Whether `options` fit the conversation (its partner of the declared type, every role bound): else the defaults are used. */
export function fitOptions(project: Project, address: string, options: { partner?: string; roles?: Record<string, string> }): { partner?: string; roles: Record<string, string> } {
  const f = project.index.conversationByAddress.get(address)?.file
  const def = startDefaults(project, address)
  if (!f) return def
  const type = f.partner?.startsWith('ref:') ? f.partner.slice(4) : null
  const partnerOk = !type || (options.partner !== undefined && (options.partner.includes(':') || project.entities.entries.get(options.partner)?.decl.type === type))
  const roles: Record<string, string> = {}
  for (const r of Object.keys(f.roles ?? {})) {
    const given = options.roles?.[r]
    if (given) roles[r] = given
    else if (def.roles[r]) roles[r] = def.roles[r]
  }
  return { ...(type ? { partner: partnerOk ? options.partner : def.partner } : {}), roles }
}
