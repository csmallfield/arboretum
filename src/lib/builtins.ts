/*
 * lib/builtins.ts — the engine functions the expression language reserves.
 * One table feeds the validator (name + arity), autocomplete (signature +
 * doc) and the playtest runtime (which supplies stand-in implementations).
 * These are a contract with the game engine: the editor can only simulate them.
 */
export interface BuiltinDef {
  name: string
  signature: string
  doc: string
  minArgs: number
  maxArgs: number
}

export const BUILTIN_DEFS: BuiltinDef[] = [
  { name: 'has_item', signature: "has_item('id')", doc: 'True when the player holds the item with this external id.', minArgs: 1, maxArgs: 1 },
  { name: 'item_count', signature: "item_count('id')", doc: 'How many of the item the player holds.', minArgs: 1, maxArgs: 1 },
  { name: 'visited', signature: 'visited(entry)', doc: 'True when the entry (id, or "module:id") has been shown before.', minArgs: 1, maxArgs: 1 },
  { name: 'visit_count', signature: 'visit_count(entry)', doc: 'How many times the entry (id, or "module:id") has been shown.', minArgs: 1, maxArgs: 1 },
  { name: 'random', signature: 'random() / random(min, max)', doc: 'No arguments: a number in [0, 1). Two: a whole number from min to max inclusive.', minArgs: 0, maxArgs: 2 },
  { name: 'faction_rank', signature: "faction_rank('name')", doc: "Numeric rank of faction.<name>: the position of its value in the enum's member list.", minArgs: 1, maxArgs: 1 },
]

export const BUILTIN_BY_NAME: Record<string, BuiltinDef> = Object.fromEntries(BUILTIN_DEFS.map(b => [b.name, b]))
export const BUILTINS = new Set(BUILTIN_DEFS.map(b => b.name))
