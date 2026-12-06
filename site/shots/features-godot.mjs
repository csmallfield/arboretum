/*
 * site/shots/features-godot.mjs — Feature: using it in Godot. A small
 * Lantern Ferry conversation saved from the editor, built into a pack with
 * npm run bdf:pack, then loaded and played to its End by the Godot port
 * headless (a short GDScript host). When Godot is present (GODOT_PATH,
 * default /tmp/godot/godot), the sample game's screenshot is regenerated
 * with the xvfb approach in godot/README.md and annotated.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ferryProject, newConversation, writeLine, lineAfter, addAfter, rows, playStart } from './lib/ferry.mjs'

export const meta = { page: 'features/godot' }
const A = 'ferry/boarding'
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const GODOT = process.env.GODOT_PATH || '/tmp/godot/godot'

const HOST = `extends SceneTree
# A minimal host: loads the pack in BDF_PACK, plays BDF_CONV, picks option BDF_PICK at every menu.
const BdfProgramScript = preload("res://addons/bdf/bdf_program.gd")
const BdfRuntimeScript = preload("res://addons/bdf/bdf_runtime.gd")
const BdfHostScript = preload("res://addons/bdf/bdf_host.gd")
func _init() -> void:
	var program := BdfProgramScript.new()
	if not program.load_dir(OS.get_environment("BDF_PACK")):
		print("could not load the pack"); quit(1); return
	var rt = BdfRuntimeScript.new(program, BdfHostScript.new(), {"seed": 1})
	var step: Dictionary = rt.start(OS.get_environment("BDF_CONV"))
	var pick := int(OS.get_environment("BDF_PICK"))
	var n := 0
	while step.kind != "end" and n < 100:
		n += 1
		match step.kind:
			"line": print("LINE ", step.speaker, ": ", step.text); step = rt.advance()
			"options": print("OPTIONS ", step.options.size()); step = rt.choose(pick)
			"command": step = rt.command_done()
			"check": step = rt.check_done()
	print("END ", step.get("result", ""))
	quit(0 if step.kind == "end" else 1)
`

export default async function ({ page, ed, shot }) {
  await ferryProject(ed)
  const l1 = await newConversation(ed, A, 'Boarding the ferry')
  await writeLine(ed, l1, 'Step aboard. Mind the gap.')
  const ch = await addAfter(ed, l1, 'choice')
  const [o1] = await rows(ed, A, ch)
  await ed.editText(ch, 'Thank you.', { row: o1, key: 'Tab' })
  await page.keyboard.press('Control+A'); await page.keyboard.type('Is it far?'); await page.keyboard.press('Enter'); await ed.wait(200)
  const [, o2] = await rows(ed, A, ch)
  const a = await lineAfter(ed, { uid: ch, row: o1 }, 'Hold the rail, then.')
  const end = await addAfter(ed, a, 'end')
  await ed.typeField('[data-testid="field-result"]', 'boarded'); await ed.blurInspector()
  const b = await lineAfter(ed, { uid: ch, row: o2 }, 'Far enough to need a lantern.')
  await ed.clickEmpty(); await ed.show([a, b, end], { zoom: 1 }); await ed.wire(b, 'next', end)
  await ed.assertClean()
  await playStart(ed)
  await ed.playToEnd(['Is it far?'], { result: 'boarded' })
  // the project's files as the editor saves them, written to a folder
  const texts = await page.evaluate(() => { const d = window.__arboretum.project.getState().doc; return Object.fromEntries(d.paths().map(p => [p, d.textOf(p)])) })
  const work = mkdtempSync(join(tmpdir(), 'lantern-'))
  const proj = join(work, 'lantern-ferry'), pack = join(work, 'lantern-ferry.bdfpack')
  for (const [p, t] of Object.entries(texts)) { mkdirSync(dirname(join(proj, p)), { recursive: true }); writeFileSync(join(proj, p), t) }
  const out = execFileSync(process.execPath, [join(root, 'scripts', 'bdf-pack.mjs'), proj, pack], { cwd: root, encoding: 'utf8' })
  console.log('     ' + out.trim())
  if (!existsSync(GODOT)) { console.log('     (no Godot at ' + GODOT + ': the Godot steps are skipped)'); return }
  const gd = join(work, 'play_pack.gd'); writeFileSync(gd, HOST)
  const run = execFileSync(GODOT, ['--headless', '--path', join(root, 'godot'), '-s', gd], { env: { ...process.env, BDF_PACK: pack, BDF_CONV: A, BDF_PICK: '1' }, encoding: 'utf8', timeout: 60000 })
  const lines = run.split('\n').filter(l => /^(LINE|OPTIONS|END)/.test(l))
  console.log('     godot: ' + lines.join(' / '))
  if (lines.join('|') !== 'LINE odile: Step aboard. Mind the gap.|OPTIONS 2|LINE odile: Far enough to need a lantern.|END boarded') throw new Error('Godot played: ' + lines.join(' | '))
  // the sample game, from the UI smoke test's screenshots
  const shots = join(work, 'godot-shots'); mkdirSync(shots)
  try {
    if (!existsSync(join(root, 'godot', '.godot'))) execFileSync(GODOT, ['--headless', '--path', join(root, 'godot'), '--import'], { stdio: 'ignore', timeout: 180000 })
    execFileSync('xvfb-run', ['-a', '-s', '-screen 0 1100x720x24', GODOT, '--path', join(root, 'godot'), '--rendering-driver', 'opengl3', '-s', 'res://tests/ui_smoke.gd'], { env: { ...process.env, BDF_SHOTS: shots }, stdio: 'ignore', timeout: 240000 })
  } catch (e) { console.log('     (sample game screenshot skipped: ' + e.message.split('\n')[0] + ')'); return }
  const png = join(shots, '02-options.png')
  if (!existsSync(png)) { console.log('     (no sample game screenshot produced)'); return }
  const view = await page.context().newPage()
  await view.setViewportSize({ width: 1100, height: 720 })
  const { readFileSync } = await import('node:fs')
  await view.setContent(`<html><body style="margin:0;background:#000"><img id="g" src="data:image/png;base64,${readFileSync(png).toString('base64')}" style="display:block;width:1100px;height:720px"></body></html>`)
  await view.waitForTimeout(200)
  const box = (x, y, width, height) => ({ box: { x, y, width, height } })
  await shot.on(view, 'sample-game', {
    crop: box(0, 0, 1100, 720), pad: 0,
    callouts: [
      { target: box(12, 52, 296, 268), label: '**Talk**: every character, with what dispatch would play for them (`find(entity, "talk")`).' },
      { target: box(320, 94, 440, 156), label: 'The dialogue: each **line** step with its speaker.' },
      { target: box(320, 258, 440, 322), label: 'The **options** step: numbered buttons; a locked option is shown disabled.' },
      { target: box(774, 60, 300, 490), label: 'Game-owned state the runtime reads through the host (coins, time, weather…).' },
    ],
  })
  await view.close()
}
