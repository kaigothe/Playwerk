import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { repoWith } from './git'

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  )

test('several entries are chosen with Shift and Cmd/Ctrl, and moved or copied by dragging', async ({
  window: page,
}) => {
  const root = await repoWith({
    'a.yml': 'a\n',
    'b.yml': 'b\n',
    'c.yml': 'c\n',
    'docs/x.yml': 'x\n',
    'docs/sub/y.yml': 'y\n',
    'roles/common/tasks/main.yml': '---\n',
  })
  await openProject(page, root)
  const row = (path: string) => page.getByTestId(`row-${path}`)
  const chosen = () => page.locator('[role=treeitem][aria-selected=true]')

  // A range with Shift: from the first click to the one with Shift.
  await row('a.yml').click()
  await row('c.yml').click({ modifiers: ['Shift'] })
  await expect(chosen()).toHaveCount(3)
  // Cmd/Ctrl adds and removes single entries.
  await row('b.yml').click({ modifiers: ['ControlOrMeta'] })
  await expect(chosen()).toHaveCount(2)
  await expect(row('b.yml')).toHaveAttribute('aria-selected', 'false')
  await row('b.yml').click({ modifiers: ['ControlOrMeta'] })
  await expect(chosen()).toHaveCount(3)

  // The menu applies to all of them: delete asks about three entries.
  await row('b.yml').click({ button: 'right' })
  await expect(page.getByTestId('menu-rename')).toHaveAttribute('data-disabled', '')
  await page.getByTestId('menu-delete').click()
  await expect(page.getByTestId('trash-dialog')).toContainText('3')
  await page.getByRole('button', { name: 'Abbrechen' }).click()

  // Drag the three onto a folder: all of them move.
  await row('a.yml').dragTo(row('docs'))
  await expect(row('docs/a.yml')).toBeVisible()
  await expect(row('docs/b.yml')).toBeVisible()
  await expect(row('docs/c.yml')).toBeVisible()
  expect(await exists(join(root, 'a.yml'))).toBe(false)
  expect(await readFile(join(root, 'docs/c.yml'), 'utf8')).toBe('c\n')

  // Drag one entry that is not chosen: only it moves, the others stay.
  await row('docs/sub').click()
  await row('docs/x.yml').dragTo(row('roles'))
  await expect(row('roles/x.yml')).toBeVisible()
  expect(await exists(join(root, 'docs/a.yml'))).toBe(true)

  // A folder does not go into its own subfolder; nothing changes and the folder stays.
  await row('docs').dragTo(row('docs/sub'))
  expect(await exists(join(root, 'docs/sub/docs'))).toBe(false)
  await expect(row('docs')).toBeVisible()

  // Dropped on a file, the entry goes into the folder that file is in.
  await row('roles/x.yml').dragTo(row('docs/b.yml'))
  await expect(row('docs/x.yml')).toBeVisible()
  expect(await exists(join(root, 'roles/x.yml'))).toBe(false)

  // Dropped on the empty part of the tree, an entry goes to the project folder.
  const area = page.getByTestId('explorer-scroll')
  const box = (await area.boundingBox())!
  // Near the lower edge, below the last row, whatever the size of the window.
  await row('docs/x.yml').dragTo(area, { targetPosition: { x: 100, y: box.height - 8 } })
  await expect(row('x.yml')).toBeVisible()
  expect(await exists(join(root, 'x.yml'))).toBe(true)

  // With Alt (Option) held it copies: the original stays and the copy has a free name.
  await page.keyboard.down('Alt')
  await row('x.yml').dragTo(row('docs'))
  await page.keyboard.up('Alt')
  await expect(row('docs/x.yml')).toBeVisible()
  expect(await exists(join(root, 'x.yml'))).toBe(true)
})
