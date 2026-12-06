/*
 * site/shots/kinds-bark.mjs — Conversation kind: Bark. A bark conversation
 * with one shuffled Line, dispatched for Odile with the tag bark, played
 * from Playtest's Tools tab three times; a Choice added to show the warning
 * barks get, then undone.
 */
import { CANVAS, INSPECTOR, STRIP, PLAY, ferryProject, newConversation, writeLine, addAfter, variants } from './lib/ferry.mjs'

export const meta = { page: 'kinds/bark' }
const B = 'ferry/odile_barks'

export default async function ({ page, ed, shot }) {
  await ferryProject(ed)
  const l1 = await newConversation(ed, B, 'Odile, ambient', 'bark')
  await writeLine(ed, l1, 'x')
  await variants(ed, l1, [{ text: 'Lantern’s lit. Who is crossing?' }, { text: 'Mind the mooring ropes.' }, { text: 'River’s high tonight.' }])
  await page.selectOption('[data-testid="field-pick"]', 'shuffle'); await ed.wait(300)
  const end = await addAfter(ed, l1, 'end')
  await ed.clickEmpty()
  await page.locator(`${INSPECTOR} button:has-text("+ dispatch block")`).click(); await ed.wait(300)
  await ed.pickFrom('dispatch-entity', 'odile')
  const tags = page.locator(`${INSPECTOR} [class*="tags"]`).filter({ has: page.locator('button[aria-label="Remove talk"]') }).first()
  await tags.locator(':text("+ dispatch tag")').click(); await ed.wait(150)
  await page.keyboard.type('bark'); await page.keyboard.press('Enter'); await ed.wait(300)
  await page.click(`${INSPECTOR} button[aria-label="Remove talk"]`); await ed.wait(300)
  const d = (await ed.conv(B)).dispatch
  if (JSON.stringify(d.tags) !== '["bark"]') throw new Error('dispatch tags: ' + JSON.stringify(d))
  await ed.assertClean()
  await shot('dispatch', {
    crop: [`${INSPECTOR} [data-testid="dispatch-entity"]`, page.locator(`${INSPECTOR} input[placeholder="0"]`).last()], pad: 12, span: INSPECTOR,
    callouts: [{ target: page.locator(`${INSPECTOR} button[aria-label="Remove bark"]`).locator('xpath=..'), label: 'Dispatch tag **bark**: what the game asks for when Odile should say something to nobody in particular.' }],
  })
  await ed.clickEmpty()
  await ed.show([l1, end], { zoom: 1.1, align: 'top' })
  await shot('finished', {
    crop: [ed.nodeEl(l1), ed.nodeEl(end), STRIP], pad: 16, within: CANVAS,
    callouts: [
      { target: STRIP, label: '**BARK**, dispatched for Odile with the tag **bark**.' },
      { target: ed.nodeEl(l1), label: 'One Line, three variants, **shuffle**: each once in random order, then again.' },
    ],
  })
  // the rule barks obey: no Choice
  await ed.pick(l1)
  const extra = await ed.palette('choice')
  await ed.settle()
  await page.click(`header[class*="toolbar"] button:has-text("Problems")`); await ed.wait(300)
  await shot('choice-warning', {
    crop: 'section[aria-label="Problems"]', pad: 4,
    callouts: [{ target: 'section[aria-label="Problems"] >> text=flow.choice_in_bark', label: 'A Choice in a bark is a warning: a bark never waits for the player, and stops at the first Choice.' }],
  })
  await page.click(`header[class*="toolbar"] button:has-text("Problems")`); await ed.wait(200)
  await page.keyboard.press('Control+z'); await ed.wait(300)
  if ((await ed.conv(B)).nodes.some(n => n.uid === extra)) throw new Error('undo did not remove the Choice')
  await ed.assertClean()
  // play it as the game would: Tools ▸ Bark
  await ed.openPlay()
  const first = (await ed.playToEnd([])).filter(i => i.k === 'line').map(i => i.text)[0]
  await page.locator(`${PLAY} button[role="tab"]`, { hasText: 'Tools' }).click(); await ed.wait(200)
  await page.selectOption(`${PLAY} select[aria-label="Entity"]`, 'odile')
  await page.selectOption(`${PLAY} select[aria-label="Tag"]`, 'bark')
  const said = []
  for (let i = 0; i < 3; i++) {
    await page.locator(`${PLAY} button:has-text("Bark")`).last().click(); await ed.wait(300)
    said.push(await page.evaluate(() => window.__arboretum.play.getState().controller.tools.bark?.lines.map(l => l.text).join(' ')))
  }
  await shot('tools-bark', {
    crop: [`${PLAY} h4:has-text("Bark")`, page.locator(`${PLAY} h4:has-text("Bark") ~ *`).nth(1)], pad: 12, span: PLAY,
    callouts: [{ target: `${PLAY} button:has-text("Bark") >> nth=-1`, label: '**Bark**: plays what dispatch finds for Odile and **bark**, beside any running dialogue.' }],
  })
  console.log('     barks:', said.join(' / '))
  // the run above used the first of the shuffled bag; the next two barks finish the bag
  if (new Set([first, said[0], said[1]]).size < 3) throw new Error('shuffle should say each line once per bag: ' + [first, ...said].join(' / '))
}
