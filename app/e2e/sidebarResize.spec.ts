import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('drags the sidebar edge wider and narrower, and keeps the width', async () => {
  const app = await electron.launch({ args: [join(import.meta.dirname, '../out/main/index.js')], env: {
    ...process.env, YOGURT_FAKE: '1', YOGURT_USER_DATA: mkdtempSync(join(tmpdir(), 'yogurt-sidebar-resize-')),
  } })
  try {
    const page = await app.firstWindow()
    await expect(page.getByTestId('home')).toBeVisible()
    const win = await app.browserWindow(page)
    const setWindowWidth = (width: number) => win.evaluate((window, width) => window.setContentSize(width, 760), width)
    await setWindowWidth(1100)
    if (await page.getByTestId('sidebar-expand').count()) await page.getByTestId('sidebar-expand').click()
    const edge = page.getByTestId('sidebar-resize')
    await expect(edge).toBeVisible()
    const widths = () => page.evaluate(() => {
      const content = document.querySelector('.workspace-content')!.getBoundingClientRect()
      return {
        sidebar: Math.round(document.getElementById('workspace-sidebar')!.getBoundingClientRect().width),
        page: Math.round(document.dir === 'rtl' ? innerWidth - content.right : content.left),
      }
    })
    const drag = async (by: number) => {
      const start = (await widths()).sidebar
      const direction = await page.evaluate(() => document.dir === 'rtl' ? -1 : 1)
      const box = (await edge.boundingBox())!
      const x = box.x + box.width / 2, y = box.y + box.height / 2
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x + by / 2, y, { steps: 4 })
      const mid = Math.min(320, Math.max(180, Math.round(start + direction * by / 2)))
      await expect.poll(widths).toEqual({ sidebar: mid, page: mid })
      await page.mouse.move(x + by, y, { steps: 4 })
      await expect(page.locator('.workspace-sidebar-gap')).toHaveAttribute('data-resizing', '')
      await page.mouse.up()
    }
    expect(await widths()).toEqual({ sidebar: 231, page: 231 })
    await expect(edge).toHaveCSS('cursor', 'col-resize')

    // the sidebar and the page follow the pointer
    await drag(60)
    await expect.poll(widths).toEqual({ sidebar: 291, page: 291 })
    await expect(edge).toHaveAttribute('aria-valuenow', '291')
    // and stop at the widest and narrowest
    await drag(400)
    await expect.poll(widths).toEqual({ sidebar: 320, page: 320 })
    await drag(-350)
    await expect.poll(widths).toEqual({ sidebar: 180, page: 180 })

    // the width is kept for the next visit
    await drag(60)
    await page.reload()
    await expect(page.getByTestId('home')).toBeVisible()
    await expect.poll(widths).toEqual({ sidebar: 240, page: 240 })

    // the arrow keys step it
    await edge.focus()
    await page.keyboard.press('ArrowRight')
    await expect.poll(widths).toEqual({ sidebar: 256, page: 256 })
    await page.evaluate(() => { document.documentElement.dir = 'rtl' })
    await page.keyboard.press('ArrowLeft')
    await expect.poll(widths).toEqual({ sidebar: 272, page: 272 })
    await drag(-32)
    await expect.poll(widths).toEqual({ sidebar: 304, page: 304 })
    await page.keyboard.press('End')
    await expect.poll(widths).toEqual({ sidebar: 320, page: 320 })

    // a hidden sidebar has no edge to drag
    await page.getByTestId('sidebar-collapse').click()
    await expect(edge).toHaveCount(0)
    await page.getByTestId('sidebar-expand').press('ArrowDown')
    await expect(page.getByRole('complementary', { name: 'Main navigation' })).toBeVisible()
    await expect.poll(widths).toEqual({ sidebar: 320, page: 0 })
    await expect(edge).toHaveCount(0)
    await setWindowWidth(720)
    await page.getByTestId('sidebar-expand').click()
    await expect(edge).toHaveAttribute('aria-valuemax', '240')
    await expect.poll(widths).toEqual({ sidebar: 240, page: 240 })
    await edge.press('ArrowLeft')
    await setWindowWidth(1100)
    await expect.poll(widths).toEqual({ sidebar: 320, page: 320 })
  } finally { await app.close() }
})
