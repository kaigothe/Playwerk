import { execFileSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, openProject, test } from './fixtures'
import { repoWith } from './git'

const hasAnsible = (() => {
  try {
    execFileSync('ansible-playbook', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()
test.skip(!hasAnsible && !process.env['CI'], 'ansible-playbook is not installed')

test('a template is rendered for a server, a mistake shows with its line, and saving renders again', async ({
  window: page,
}) => {
  const root = await repoWith({
    'inventory/hosts.yml': `all:
  hosts:
    here:
      ansible_connection: local
      ansible_python_interpreter: "{{ ansible_playbook_python }}"
      greeting: Hello
`,
    'ansible.cfg': '[defaults]\ninventory = inventory/hosts.yml\n',
    'templates/motd.j2': '{{ greeting }}, {{ inventory_hostname }}!\nsecond line\n',
  })
  await openProject(page, root)
  await page.getByTestId('row-templates').click()
  await page.getByTestId('row-templates/motd.j2').click()
  await expect(page.locator('.monaco-editor')).toBeVisible()

  // The preview tab of the side panel.
  if ((await page.getByTestId('panel-open').count()) > 0)
    await page.getByTestId('panel-open').click()
  await page.getByTestId('panel-tab-preview').click()
  await expect(page.getByTestId('preview-host')).toHaveValue('here', { timeout: 60_000 })

  await page.getByTestId('preview-render').click()
  await expect(page.getByTestId('preview-output')).toContainText('Hello, here!', {
    timeout: 120_000,
  })
  await expect(page.getByTestId('preview-output')).toContainText('second line')

  // A template with a mistake: the message and the line.
  await writeFile(join(root, 'templates/motd.j2'), 'ok\n{{ nothing_defined }}\n')
  await expect(page.getByTestId('tab-templates/motd.j2').getByTestId('dirty-marker')).toHaveCount(0)
  await page.getByTestId('preview-render').click()
  await expect(page.getByTestId('preview-problem')).toContainText('nothing_defined', {
    timeout: 120_000,
  })
  await expect(page.getByTestId('preview-goto-line')).toContainText('2')

  // Saving the template renders it again (the file on disk is changed in the editor).
  await page.locator('.monaco-editor .native-edit-context').focus()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Saved for {{ inventory_hostname }}\n')
  await page.keyboard.press('ControlOrMeta+s')
  await expect(page.getByTestId('preview-output')).toContainText('Saved for here', {
    timeout: 120_000,
  })
  expect(await readFile(join(root, 'templates/motd.j2'), 'utf8')).toContain('Saved for')

  // The difference to a file on the server (here the server is this computer): nothing is changed.
  const dest = join(root, 'motd.txt')
  await writeFile(dest, 'Hello, here!\n')
  await page.getByTestId('preview-dest').fill(dest)
  await page.getByTestId('preview-diff').click()
  await expect(page.getByTestId('preview-summary')).toContainText('Unterschiede', {
    timeout: 120_000,
  })
  await expect(page.getByTestId('preview-diff-output')).toContainText('+Saved for here')
  expect(await readFile(dest, 'utf8')).toBe('Hello, here!\n')
})
