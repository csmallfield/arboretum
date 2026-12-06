/*
 * components/Inspector/choiceChecks.ts — the `problems` callbacks pickers
 * take (Fields.tsx Picker): which choices would produce a diagnostic if
 * picked, from the library (bdf4/choices.ts), as messages per key.
 */

import { conversationChoiceProblems, nodeChoiceProblems, type ConversationFile, type Diagnostic, type Node, type Project } from '@/bdf4'

/** Choice problems as the Picker shows them: the messages per candidate. */
const firstMessages = (m: ReadonlyMap<string, readonly Diagnostic[]>): ReadonlyMap<string, string> => new Map([...m].map(([k, ds]) => [k, ds.map(d => d.message).join('; ')]))

/** Choices for a member of a node (`member` relative to the node); `flow` for routes (checked against the whole file's flow). */
export const nodeProblems = (project: Project, address: string, node: Node, member: string, nodeFor: (key: string) => Node, flow = false) =>
  (keys: readonly string[]) => firstMessages(nodeChoiceProblems(project, address, node, member, keys, nodeFor, { flow }))

/** Choices for a member of the conversation itself. */
export const conversationProblems = (project: Project, address: string, member: string, fileFor: (key: string) => ConversationFile) =>
  (keys: readonly string[]) => firstMessages(conversationChoiceProblems(project, address, member, keys, fileFor))
