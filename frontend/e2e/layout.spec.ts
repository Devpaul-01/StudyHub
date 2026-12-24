import { expect, test, type Page } from '@playwright/test'
import { signedIn } from './support/session'
import { USERS } from './support/users'

/**
 * Every Growth & AI screen on a 390 px phone, in light and dark: nothing may scroll or be cut off sideways,
 * and no script error may happen. A screenshot of each is attached to the report for a human to look at.
 */
test.use({ storageState: USERS.alice.state })

const SCREENS = [
  '/profile', '/u/bob_math',
  '/settings', '/settings?section=avatar', '/settings?section=academic', '/settings?section=skills',
  '/settings?section=schedule', '/settings?section=privacy', '/settings?section=connections',
  '/homework', '/homework?tab=feed', '/homework?tab=requests', '/homework?tab=helping', '/homework?tab=insights',
  '/activity', '/activity?tab=pulse',
  '/learnora', '/learnora?new', 'CONVERSATION',
  '/leaderboard', '/leaderboard?scope=department', '/leaderboard?scope=connections', '/leaderboard?scope=score',
  '/badges', '/badges?tab=all', '/badges?tab=progress', '/badges?tab=top',
  '/reputation', '/analytics',
]

let conversationPath = '/learnora'

test.beforeAll(async ({ browser }, info) => {
  // Give the screens something to show: an assignment and a conversation with a long, code-heavy message.
  const me = await signedIn(browser, 'alice', info.project.use.baseURL as string)
  await me.api.post('/student/assignments', {
    title: 'A very long assignment title about eigenvalues, eigenvectors and diagonalisation of matrices',
    subject: 'Linear algebra',
    description: 'Averyveryveryveryveryveryveryveryveryveryveryveryveryveryverylongunbrokenwordtotestwrapping',
    due_date: new Date(Date.now() + 2 * 86_400_000).toISOString(),
    share_for_help: true,
  })
  await me.page.goto('/learnora?new')
  await me.page.getByRole('textbox', { name: 'Message Learnora' }).fill('```\nconst aVeryLongLineOfCode = "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"\n```')
  await me.page.getByRole('button', { name: 'Send' }).click()
  await me.page.waitForURL(/\/learnora\/\d+$/)
  conversationPath = new URL(me.page.url()).pathname
  await me.close()
})

async function settle(page: Page) {
  await expect(page.locator('#main, main').first()).toBeVisible()
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0)
  await page.waitForLoadState('networkidle').catch(() => undefined)
}

/** Elements that stick out past the viewport and are not inside something that scrolls or clips on purpose. */
async function overflowing(page: Page) {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth
    const contained = (el: Element) => {
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const x = getComputedStyle(p).overflowX
        if ((x === 'auto' || x === 'scroll' || x === 'hidden') && p.getBoundingClientRect().right <= width + 1) return true
      }
      return false
    }
    const bad: string[] = []
    for (const el of Array.from(document.querySelectorAll('body *'))) {
      const box = el.getBoundingClientRect()
      if (box.width === 0 || box.height === 0) continue
      if (box.right > width + 1 && !contained(el) && getComputedStyle(el).position !== 'fixed') {
        bad.push(`${el.tagName.toLowerCase()}.${String(el.getAttribute('class')).slice(0, 60)} right=${Math.round(box.right)}`)
      }
    }
    if (document.documentElement.scrollWidth > width) bad.push(`page scrolls sideways: ${document.documentElement.scrollWidth} > ${width}`)
    return bad.slice(0, 5)
  })
}

/** Things a width check misses: cut-off table columns, an off-screen selected tab, unreadable code, a gap under full-screen pages. */
async function usability(page: Page) {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth
    const bad: string[] = []
    for (const table of Array.from(document.querySelectorAll('table'))) {
      const box = table.parentElement as HTMLElement
      if (box.scrollWidth > box.clientWidth + 1) bad.push(`table columns are cut off (${box.scrollWidth} > ${box.clientWidth})`)
    }
    for (const tab of Array.from(document.querySelectorAll('[role="tab"][aria-selected="true"]'))) {
      const r = tab.getBoundingClientRect()
      if (r.left < -1 || r.right > width + 1) bad.push(`selected tab "${tab.textContent}" is off screen`)
    }
    // Contrast of code text against its background (WCAG AA wants 4.5).
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D
    const luminance = (css: string) => {
      ctx.fillStyle = css
      ctx.fillRect(0, 0, 1, 1)
      const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3).map((v) => {
        const c = v / 255
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      }) as [number, number, number]
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    for (const pre of Array.from(document.querySelectorAll('pre'))) {
      const style = getComputedStyle(pre)
      const [a, b] = [luminance(style.color), luminance(style.backgroundColor)].sort((x, y) => y - x) as [number, number]
      const ratio = (a + 0.05) / (b + 0.05)
      if (ratio < 4.5) bad.push(`code block is hard to read (contrast ${ratio.toFixed(2)})`)
    }
    // A full-screen page (the chat) should reach the bottom bar, with no strip of background in between.
    const main = document.querySelector('main')
    const bar = Array.from(document.querySelectorAll('nav')).find((n) => getComputedStyle(n).position === 'fixed' && n.getBoundingClientRect().bottom >= window.innerHeight - 1)
    if (main && bar && main.classList.contains('flex-col') && main.firstElementChild) {
      const gap = bar.getBoundingClientRect().top - main.firstElementChild.getBoundingClientRect().bottom
      if (gap > 2) bad.push(`${Math.round(gap)}px gap above the bottom bar`)
    }
    return [...new Set(bad)]
  })
}

for (const scheme of ['light', 'dark'] as const) {
  test(`phone layout, ${scheme} mode`, async ({ page }, info) => {
    test.setTimeout(150_000)
    await page.emulateMedia({ colorScheme: scheme })
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`))

    const problems: string[] = []
    for (const screen of SCREENS) {
      const path = screen === 'CONVERSATION' ? conversationPath : screen
      await page.goto(path)
      await settle(page)
      const bad = [...(await overflowing(page)), ...(await usability(page))]
      if (bad.length) problems.push(`${screen}: ${bad.join(' | ')}`)
      const name = `${screen.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '')}-${scheme}`
      await page.screenshot({ path: `test-results/screens/${name}.png` })
      await info.attach(name, { path: `test-results/screens/${name}.png`, contentType: 'image/png' })
    }

    // Dialogs too: the assignment form is the tallest one.
    await page.goto('/homework')
    await settle(page)
    await page.getByRole('button', { name: 'New assignment' }).first().click()
    await expect(page.getByRole('dialog')).toBeVisible()
    const inDialog = await overflowing(page)
    if (inDialog.length) problems.push(`new-assignment dialog: ${inDialog.join(' | ')}`)
    await page.screenshot({ path: `test-results/screens/dialog_new_assignment-${scheme}.png` })

    expect(errors, 'script errors').toEqual([])
    expect(problems, 'content wider than the phone').toEqual([])
  })
}
