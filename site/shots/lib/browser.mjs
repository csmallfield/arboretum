/*
 * site/shots/lib/browser.mjs — one fresh Chrome page on the editor for a
 * tutorial script: playwright-core (no bundled browser; the Chrome path
 * comes from CHROME_PATH, default /usr/bin/google-chrome), a 2× device
 * scale for crisp screenshots, fresh storage (no working copy, no theme),
 * the dark theme, and every console error, page error and native dialog
 * collected so the runner can fail the script on any of them.
 */

import { chromium } from 'playwright-core'

export const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome'

export async function openEditor(url, { width = 1440, height = 900, theme = 'dark', scale = 2 } = {}) {
  const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] })
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, acceptDownloads: true })
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(url).origin })
  const page = await ctx.newPage()
  const errors = []
  page.on('console', m => { if (m.type() === 'error') errors.push(`console: ${m.text()}`) })
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`))
  page.on('dialog', d => { errors.push('native dialog: ' + d.message()); void d.accept() })
  await page.goto(url)
  await page.evaluate(async (theme) => {
    await new Promise(r => { const q = indexedDB.deleteDatabase('arboretum'); q.onsuccess = q.onerror = q.onblocked = r })
    localStorage.clear()
    localStorage.setItem('arboretum_theme', theme)
  }, theme)
  await page.goto(url)
  await page.waitForSelector('[data-testid="canvas"]', { timeout: 20000 })
  await page.waitForTimeout(600)
  return { browser, page, errors }
}

/** Console noise that is not the product's (dev server, React's devtools hint). */
export const realErrors = errors => errors.filter(e => !e.includes('React DevTools') && !e.includes('[vite]') && !e.includes('Download the React'))
