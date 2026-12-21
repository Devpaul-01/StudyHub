import { expect, test } from '@playwright/test'
import { USERS } from './support/users'

// Carol is only used here (and for one privacy check), so changing her details cannot disturb other specs.
test.use({ storageState: USERS.carol.state })

test('the profile section opens by default and saving without changes is not possible', async ({ page }) => {
  await page.goto('/settings')
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible()
  await expect(page.getByLabel('Name', { exact: false }).first()).toHaveValue(USERS.carol.name)
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled()
})

test('editing name and bio is saved, shown in the header and kept after a reload', async ({ page }) => {
  await page.goto('/settings')
  const name = page.getByLabel(/^Name/)
  await name.fill('Carol Q. Davis')
  await page.getByLabel('Bio').fill('Chemistry and coffee.')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Profile saved')).toBeVisible()
  await page.reload()
  await expect(page.getByLabel(/^Name/)).toHaveValue('Carol Q. Davis')
  await page.goto('/profile')
  await expect(page.getByRole('heading', { level: 1, name: 'Carol Q. Davis' })).toBeVisible()
  await expect(page.getByText('Chemistry and coffee.')).toBeVisible()
  // put it back for the next run
  await page.goto('/settings')
  await page.getByLabel(/^Name/).fill(USERS.carol.name)
  await page.getByLabel('Bio').fill("Hi, I'm Carol Davis.")
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Profile saved')).toBeVisible()
})

test('a name that is too short is refused before anything is sent', async ({ page }) => {
  let sent = false
  page.on('request', (r) => { if (r.method() === 'PATCH' && r.url().includes('/profile/update')) sent = true })
  await page.goto('/settings')
  await page.getByLabel(/^Name/).fill('Al')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Name must be at least 3 characters')).toBeVisible()
  expect(sent).toBe(false)
})

test('skills and goals are added and removed one at a time and show on the profile', async ({ page }) => {
  await page.goto('/settings?section=skills')
  await page.getByLabel('Skills', { exact: true }).fill('Titration')
  await page.getByLabel('Skills', { exact: true }).press('Enter')
  await expect(page.getByRole('button', { name: 'Remove Titration' })).toBeVisible()
  await page.getByLabel('Learning goals').fill('Pass organic chemistry')
  await page.getByRole('button', { name: 'Add' }).nth(1).click()
  await expect(page.getByRole('button', { name: 'Remove Pass organic chemistry' })).toBeVisible()

  await page.goto('/u/carol_chem')
  await expect(page.getByText('Titration')).toBeVisible()
  await expect(page.getByText('Pass organic chemistry')).toBeVisible()

  await page.goto('/settings?section=skills')
  await page.getByRole('button', { name: 'Remove Titration' }).click()
  await page.getByRole('button', { name: 'Remove Pass organic chemistry' }).click()
  await expect(page.getByRole('button', { name: 'Remove Titration' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Remove Pass organic chemistry' })).toHaveCount(0)
})

test('privacy switches save on flip and survive a reload', async ({ page }) => {
  await page.goto('/settings?section=privacy')
  const sw = page.getByRole('switch', { name: 'Show when I’m active' })
  await expect(sw).toBeChecked()
  await sw.click()
  await expect(sw).not.toBeChecked()
  await page.reload()
  await expect(page.getByRole('switch', { name: 'Show when I’m active' })).not.toBeChecked()
  await page.getByRole('switch', { name: 'Show when I’m active' }).click()
  await expect(page.getByRole('switch', { name: 'Show when I’m active' })).toBeChecked()
})

test('the connection-sound switch shows its stored value (read back from the server)', async ({ page }) => {
  await page.goto('/settings?section=connections')
  const sw = page.getByRole('switch', { name: /play a sound/i })
  await expect(sw).toBeChecked()
  await sw.click()
  await expect(sw).not.toBeChecked()
  await page.reload()
  await expect(page.getByRole('switch', { name: /play a sound/i })).not.toBeChecked()
  await page.getByRole('switch', { name: /play a sound/i }).click()
  await expect(page.getByRole('switch', { name: /play a sound/i })).toBeChecked()
})

test('the study schedule is saved and kept', async ({ page }) => {
  await page.goto('/settings?section=schedule')
  const slot = page.getByRole('checkbox', { name: 'Monday morning' })
  await slot.click()
  await page.getByRole('button', { name: 'Save schedule' }).click()
  await expect(page.getByText('Study schedule saved')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('checkbox', { name: 'Monday morning' })).toBeChecked()
  await page.getByRole('checkbox', { name: 'Monday morning' }).click()
  await page.getByRole('button', { name: 'Save schedule' }).click()
  await expect(page.getByText('Study schedule saved')).toBeVisible()
})

test('academic info saves lists and a learning style', async ({ page }) => {
  await page.goto('/settings?section=academic')
  await page.getByLabel(/subjects I want help with/i).fill('Thermodynamics')
  await page.getByLabel(/subjects I want help with/i).press('Enter')
  await page.getByRole('checkbox', { name: 'Group study' }).click()
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Academic info saved')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Remove Thermodynamics' })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: 'Group study' })).toBeChecked()
  // undo
  await page.getByRole('button', { name: 'Remove Thermodynamics' }).click()
  await page.getByRole('checkbox', { name: 'Group study' }).click()
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Academic info saved')).toBeVisible()
})

test('a file that is not an image is refused for the profile picture', async ({ page }) => {
  await page.goto('/settings?section=avatar')
  await page.getByLabel('Choose a profile picture').setInputFiles({ name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') })
  await expect(page.getByRole('alert')).toContainText(/JPG, PNG, GIF or WebP/)
})

// A 1x1 PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

test('a profile picture can be uploaded, shows on the profile, and can be removed', async ({ page }) => {
  await page.goto('/settings?section=avatar')
  await expect(page.getByRole('button', { name: 'Upload picture' })).toBeVisible()
  await page.getByLabel('Choose a profile picture').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: PNG })
  await expect(page.getByText('Profile picture updated')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Change picture' })).toBeVisible()

  await page.goto('/profile')
  await expect(page.locator('img[src*="/files/"]').first()).toBeVisible()

  await page.goto('/settings?section=avatar')
  await page.getByRole('button', { name: 'Remove' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click()
  await expect(page.getByText('Profile picture removed')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Upload picture' })).toBeVisible()
})

test('an unknown section falls back to the profile section', async ({ page }) => {
  await page.goto('/settings?section=billing')
  await expect(page.getByLabel(/^Name/)).toBeVisible()
})
