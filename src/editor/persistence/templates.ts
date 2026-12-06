/*
 * editor/persistence/templates.ts — what File ▸ New project starts from.
 *
 *   empty     project.json; one schema file with the built-in dispatch tag
 *             namespace, a Character type that speaks (a name field) and
 *             one check model; an entities file with the player and one
 *             character to talk to; one scene that plays at once (a Line,
 *             a Choice, an End) with its layout
 *   wayside   a copy of the example, renamed
 *
 * Texts are the canonical writer's (formatFiles), so a new project is
 * canonical before it is first saved. Uids are fresh for every project.
 */

import { formatFiles, newUid, type ConversationFile, type EntitiesFile, type LayoutFile, type ProjectFile, type SchemaFile } from '@/bdf4'
import { exampleFiles } from './example'

export type Template = 'empty' | 'wayside'

const H = { format: 'bdf', version: '0.4' } as const

/** The files of a new project (path → canonical text). */
export function templateFiles(template: Template, name: string, gen: (k: 'c' | 'n' | 'l' | 'k') => string = k => newUid(k)): Record<string, string> {
  if (template === 'wayside') {
    const files = exampleFiles()
    const project = JSON.parse(files['project.json']) as ProjectFile
    return { ...files, ...formatFiles({ 'project.json': { ...project, name } }) }
  }
  const project: ProjectFile = { ...H, name, source_locale: 'en' }
  const schema: SchemaFile = {
    ...H,
    types: { Character: { speaks: true, fields: { name: 'string' }, doc: 'Anyone who can speak a line.' } },
    check_models: { skill: { roll: '1d20', compare: 'roll + input >= difficulty', outcomes: ['success', 'failure'], doc: 'A d20 roll plus a skill against a difficulty.' } },
    tags: { dispatch: ['talk', 'bark'] },
  }
  const entities: EntitiesFile = {
    ...H,
    entities: {
      player: { type: 'Character', player: true, fields: { name: 'You' } },
      stranger: { type: 'Character', fields: { name: 'Stranger' } },
    },
  }
  const [line, choice, end] = [gen('n'), gen('n'), gen('n')]
  const scene: ConversationFile = {
    ...H, uid: gen('c'), title: 'A first conversation',
    entries: { start: line },
    nodes: [
      { uid: line, type: 'line', speaker: 'stranger', variants: [{ uid: gen('l'), text: 'Hello, {pc.name}. Write your first line here.' }], next: choice },
      { uid: choice, type: 'choice', options: [{ uid: gen('l'), text: 'Hello.', next: end }, { uid: gen('l'), text: 'Goodbye.', next: end }] },
      { uid: end, type: 'end' },
    ],
  }
  const layout: LayoutFile = { ...H, positions: { [line]: { x: 0, y: 0 }, [choice]: { x: 380, y: 0 }, [end]: { x: 780, y: 0 } } }
  return formatFiles({
    'project.json': project,
    'schema/core.schema.json': schema,
    'entities/cast.entities.json': entities,
    'dialogue/start.conv.json': scene,
    'dialogue/start.layout.json': layout,
  })
}
