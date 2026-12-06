/*
 * locales.test.ts — translations: the source revision, line statuses on
 * Wayside's German strings (one stale, the rest of a started file missing),
 * incremental refresh of a strings edit, per-locale string tables in the
 * pack with source fallback, refactorings keeping translations current,
 * and CSV out and back in (RFC 4180, BOM).
 */

import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildPack } from '../build'
import { formatFiles } from '../format'
import { memoryFs } from '../fs'
import { nodeFs } from '../fs-node'
import { parseJson } from '../json'
import { importTranslationsCsv, lineRows, linesCsv, markReviewed, parseCsv, setTranslation, toCsv, translationsOf, wordCount } from '../lines'
import { loadProject } from '../load'
import { sourceRev } from '../locales'
import { MockHost } from '../mock-host'
import { memorySource } from '../pack'
import { Program } from '../program'
import { renameVariable } from '../refactor-decl'
import { Runtime } from '../runtime'
import { validateProject } from '../validate'
import { Workspace } from '../workspace'

const fs = nodeFs(join(__dirname, '../../../examples/wayside.bdf'))
const files = Object.fromEntries(fs.list().map(p => [p, parseJson(fs.read(p)).value]))
const project = loadProject(memoryFs(formatFiles(files)))
const BARKS = 'locales/de/barks/marta_barks.strings.json'

describe('translations', () => {
  it('source_rev is the first 8 hex digits of SHA-256 of the UTF-8 text', () => {
    expect(sourceRev('')).toBe('e3b0c442')
    expect(sourceRev('Coming!')).toMatch(/^[0-9a-f]{8}$/)
    expect(sourceRev('Grüß')).not.toBe(sourceRev('Gruss'))
  })

  it('reads Wayside German strings: statuses ok / stale / missing, and the matching infos', () => {
    const rows = lineRows(project)
    const tr = translationsOf(project, rows, ['de'])
    const st = (uid: string) => tr.get(uid)!.de.status
    expect(st('l_gd8g5y16e6')).toBe('ok')
    expect(st('l_3k5sw00kv8')).toBe('stale')
    expect(st('l_2k1xrxnh2a')).toBe('missing')
    const codes = validateProject(project).map(d => `${d.code} ${d.file}`)
    expect(codes).toEqual(['locale.stale locales/de/barks/marta_barks.strings.json', 'locale.missing locales/de/inn/marta_greeting.strings.json'])
  })

  it('a strings edit refreshes incrementally and equals a full load', () => {
    const ws = new Workspace(Object.fromEntries(Object.entries(files).map(([p, v]) => [p, { value: v }])))
    const reviewed = markReviewed(ws.project, files, 'de', 'l_3k5sw00kv8')!
    const r = ws.set(BARKS, { value: reviewed[BARKS] })
    expect(r.revalidated).toEqual(['barks/marta_barks'])
    expect(ws.diagnostics).toEqual(validateProject(loadProject(memoryFs(formatFiles({ ...files, ...reviewed })))))
    expect(ws.diagnostics.some(d => d.code === 'locale.stale')).toBe(false)
    const bad = { ...(reviewed[BARKS] as object), strings: { ...(reviewed[BARKS] as { strings: object }).strings, l_zzzzzzzzzz: { text: 'x', source_rev: '0' } } }
    ws.set(BARKS, { value: bad })
    expect(ws.diagnostics.some(d => d.code === 'locale.orphan')).toBe(true)
    expect(ws.diagnostics).toEqual(validateProject(loadProject(memoryFs(formatFiles({ ...files, [BARKS]: bad })))))
  })

  it('builds a string table per locale; the runtime renders German and falls back to the source per line', () => {
    const built = buildPack(project)
    if (!built.ok) throw new Error('build')
    expect(built.pack.index.locales).toEqual(['en', 'de'])
    const program = new Program(memorySource(built.pack))
    const rt = new Runtime(program, { host: new MockHost(program), locale: 'de' })
    let step = rt.start('inn/marta_greeting', { partner: 'marta' })
    expect(step.kind === 'line' && step.text).toBe('Dir läuft der Regen ja in Strömen herunter. Setz dich, bevor du mir den Boden flutest.')
    step = rt.advance()
    expect(step.kind).toBe('options')
    if (step.kind === 'options') expect(step.options.map(o => o.text)).toContain('Heard anything about a lost ledger?')   // untranslated: source
    rt.setLocale('en')
    expect(rt.locale).toBe('en')
  })

  it('a rename rewrites translations too and keeps current ones current', () => {
    const r = renameVariable(project, files, 'inn.rounds', 'inn.drinks')
    if (!r.ok) throw new Error(r.error)
    const after = loadProject(memoryFs(formatFiles({ ...files, ...r.changes })))
    const t = after.translations.get('inn/marta_greeting')![0].file.strings.l_tzzrw47fgz
    expect(t.text).toContain('{inn.drinks, plural')
    expect(validateProject(after).map(d => d.code).sort()).toEqual(validateProject(project).map(d => d.code).sort())
  })
})

describe('CSV', () => {
  it('quotes per RFC 4180 and reads back what it wrote, BOM or not', () => {
    const rows = [['uid', 'text'], ['l_1', 'plain'], ['l_2', 'comma, "quoted"\nand a line break'], ['l_3', ' padded '], ['l_4', '']]
    for (const bom of [false, true]) expect(parseCsv(toCsv(rows, { bom }))).toEqual(rows)
    expect(toCsv([['a', 'b,c']])).toBe('a,"b,c"\r\n')
    expect(wordCount("That's {inn.rounds, plural, one {# round} other {# rounds}} tonight.")).toBe(3)
  })

  it('exports lines with translations and imports them back (round trip; unknown uids reported)', () => {
    const rows = lineRows(project)
    const csv = linesCsv(project, rows, ['de'], { bom: true })
    const table = parseCsv(csv)
    expect(table[0]).toEqual(['uid', 'conversation', 'speaker', 'text', 'direction', 'context', 'tags', 'words', 'de', 'de status'])
    expect(table.length).toBe(rows.length + 1)
    // re-importing the export changes nothing but the stale line (made current from the current source)
    const back = importTranslationsCsv(project, files, csv, 'de')
    if (!back.ok) throw new Error(back.error)
    expect(back.preview!.map(p => p.uid)).toEqual(['l_3k5sw00kv8'])
    // a translator fills one more line, and one row names a uid that does not exist
    const edited = table.map(r => [...r])
    const i = edited.findIndex(r => r[0] === 'l_2k1xrxnh2a')
    edited[i][8] = 'Noch eins? Du hältst mich im Geschäft.'
    edited.push(['l_nonexisten', '', '', '', '', '', '', '', 'x', ''])
    const imp = importTranslationsCsv(project, files, toCsv(edited), 'de')
    if (!imp.ok) throw new Error(imp.error)
    expect(imp.preview!.some(p => p.uid === 'l_2k1xrxnh2a')).toBe(true)
    expect(imp.report.some(l => l.includes('unknown uid'))).toBe(true)
    const after = loadProject(memoryFs(formatFiles({ ...files, ...imp.changes })))
    expect(translationsOf(after, lineRows(after), ['de']).get('l_2k1xrxnh2a')!.de.status).toBe('ok')
    // set and clear one translation
    const set = setTranslation(project, files, 'de', 'l_b7215nvksb', '')
    expect(Object.keys(set!)).toEqual([BARKS])
  })
})
