import { cp, mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { LocalController } from '../../src/main/bridge/local-controller'
import { LiveService } from '../../src/main/live/service'
import { TemplateService } from '../../src/main/template/service'
import { fixtureProject, hasCommand, isCI } from './helpers'

const available = (await hasCommand('ansible-inventory')) && (await hasCommand('ansible-playbook'))
const env = process.env as Record<string, string>
const controller = new LocalController(env)
const roleTemplate = 'roles/webserver/templates/site.conf.j2'

/** The real Ansible, with the test project: every host there runs on this computer. */
describe.skipIf(!available && !isCI)('template preview with ansible', () => {
  let root: string
  let service: TemplateService

  beforeAll(async () => {
    const base = await mkdtemp(join(tmpdir(), 'playwerk-template-'))
    root = join(base, 'project')
    await cp(fixtureProject, root, { recursive: true })
    await mkdir(join(root, 'templates'), { recursive: true })
    // An inventory without the encrypted prod group: a run that reads a play needs no vault password.
    await writeFile(
      join(root, 'inventory/dev-only.yml'),
      `all:
  children:
    webservers:
      hosts:
        dev-web-01:
          ansible_host: 10.1.2.3
    dev:
      hosts:
        dev-web-01:
`,
    )
    await writeFile(
      join(root, 'templates/undefined.j2'),
      'line one\n{{ http_port }}\n{{ no_such_variable }}\n',
    )
    await writeFile(join(root, 'templates/unclosed.j2'), 'a\n{% if http_port %}\nb\n')
    await writeFile(join(root, 'templates/filter.j2'), 'x\ny {{ 1 | nosuchfilter }}\n')
    await writeFile(
      join(root, 'playbooks/web.yml'),
      `- name: Web play
  hosts: webservers
  vars:
    webserver_server_name: from.the.play
  tasks:
    - name: Config
      ansible.builtin.template:
        src: site.conf.j2
        dest: /etc/nginx/conf.d/site.conf
    - name: Must never run
      ansible.builtin.fail:
        msg: the project's tasks are not run
`,
    )
    const sources = { sources: ['inventory/hosts.yml'], preferred: 'inventory/hosts.yml' }
    const live = new LiveService({
      getRoot: () => Promise.resolve(root),
      inventory: { sources: () => Promise.resolve(sources) },
      controller: () => Promise.resolve(controller),
      locateTool: (tool: string) => controller.which(tool),
      toolEnv: () => Promise.resolve(env),
      vaultSession: () => Promise.resolve(undefined),
      cacheDir: () => join(base, 'cache'),
    } as never)
    service = new TemplateService({
      getRoot: () => Promise.resolve(root),
      inventory: { sources: () => Promise.resolve(sources) },
      live,
      controller: () => Promise.resolve(controller),
      locateTool: (tool) => controller.which(tool),
      toolEnv: () => Promise.resolve(env),
      vaultSession: () => Promise.resolve(undefined),
    })
  })

  it('renders a role template for two servers, each with its own values', async () => {
    const dev = await service.render({ path: roleTemplate, host: 'dev-web-01' })
    const stage = await service.render({ path: roleTemplate, host: 'stage-web-01' })
    if (dev.status !== 'ok' || stage.status !== 'ok')
      throw new Error(JSON.stringify({ dev, stage }))
    expect(dev.text).toContain('server_name dev-web-01;')
    expect(dev.text).toContain('# environment: dev')
    expect(stage.text).toContain('server_name stage-web-01;')
    expect(stage.text).toContain('# environment: staging')
    expect(dev.text).not.toEqual(stage.text)
    // The role's defaults fill in what the inventory does not define.
    expect(dev.fromRole).toEqual(expect.arrayContaining(['webserver_server_name']))
  }, 180_000)

  it('lets the values the user typed win, and the values of a chosen play over the role defaults', async () => {
    const typed = await service.render({
      path: roleTemplate,
      host: 'dev-web-01',
      extraVars: 'http_port: 9999\nwebserver_server_name: typed.example\n',
    })
    if (typed.status !== 'ok') throw new Error(JSON.stringify(typed))
    expect(typed.text).toContain('listen 9999;')
    expect(typed.text).toContain('server_name typed.example;')

    const withPlay = await service.render({
      path: roleTemplate,
      host: 'dev-web-01',
      source: 'inventory/dev-only.yml',
      play: { playbook: 'playbooks/web.yml', play: 'Web play' },
    })
    if (withPlay.status !== 'ok') throw new Error(JSON.stringify(withPlay))
    expect(withPlay.text).toContain('server_name from.the.play;')
  }, 180_000)

  it('shows a mistake in the template with its line', async () => {
    const undefinedName = await service.render({
      path: 'templates/undefined.j2',
      host: 'dev-web-01',
    })
    expect(undefinedName).toMatchObject({ status: 'error', line: 3 })
    expect(undefinedName.status === 'error' && undefinedName.message).toContain('no_such_variable')

    const unclosed = await service.render({ path: 'templates/unclosed.j2', host: 'dev-web-01' })
    expect(unclosed).toMatchObject({ status: 'error', line: 2 })

    const filter = await service.render({ path: 'templates/filter.j2', host: 'dev-web-01' })
    expect(filter).toMatchObject({ status: 'error', line: 2 })
  }, 180_000)

  it('says what is wrong with the input, instead of running', async () => {
    expect(await service.render({ path: 'templates/gone.j2', host: 'dev-web-01' })).toEqual({
      status: 'not-found',
    })
    expect(
      (await service.render({ path: roleTemplate, host: 'dev-web-01', extraVars: '- a\n- b\n' }))
        .status,
    ).toBe('invalid-extra')
    expect(
      (await service.render({ path: roleTemplate, host: 'dev-web-01', extraVars: 'a: [1\n' }))
        .status,
    ).toBe('invalid-extra')
    await expect(service.render({ path: '../outside.j2', host: 'dev-web-01' })).rejects.toThrow()
    await expect(service.render({ path: roleTemplate, host: 'bad host; rm' })).rejects.toThrow()
  })

  it('runs no task of the project, and leaves no helper file behind', async () => {
    await service.render({
      path: roleTemplate,
      host: 'dev-web-01',
      source: 'inventory/dev-only.yml',
      play: { playbook: 'playbooks/web.yml', play: 'Web play' },
      extraVars: 'a: 1',
    })
    for (const dir of ['.', 'playbooks'])
      expect(
        (await readdir(join(root, dir))).filter((name) => name.startsWith('.playwerk-')),
      ).toEqual([])
  }, 180_000)

  it('gives the difference to the file on the server, as a check that changes nothing', async () => {
    const dest = join(root, 'dest.conf')
    await writeFile(dest, 'server {\n    listen 80;\n}\n')
    const different = await service.diff({ path: roleTemplate, host: 'dev-web-01', dest })
    if (different.status !== 'ok') throw new Error(JSON.stringify(different))
    expect(different.changed).toBe(true)
    expect(different.diff).toContain('-    listen 80;')
    expect(different.diff).toContain('+    listen 8000;')
    expect(await readFile(dest, 'utf8')).toBe('server {\n    listen 80;\n}\n')

    // The file as the template makes it: no difference.
    const rendered = await service.render({ path: roleTemplate, host: 'dev-web-01' })
    if (rendered.status !== 'ok') throw new Error(JSON.stringify(rendered))
    await writeFile(dest, rendered.text)
    const same = await service.diff({ path: roleTemplate, host: 'dev-web-01', dest })
    expect(same).toMatchObject({ status: 'ok', changed: false, diff: '' })
  }, 180_000)

  it('finds the plays of the project and the targets its tasks give for a template', async () => {
    const context = await service.context(roleTemplate)
    expect(context.plays).toEqual(
      expect.arrayContaining([{ playbook: 'playbooks/web.yml', play: 'Web play' }]),
    )
    expect(context.dests).toContain('/etc/nginx/conf.d/site.conf')
  })
  describe('the Jinja playground', () => {
    const expression = (input: string, rest: Record<string, unknown> = {}) =>
      service.evaluate({ input, ...rest })

    it('evaluates an expression with its type, with or without the braces', async () => {
      expect(await expression('{{ [3,1,2] | sort }}')).toMatchObject({
        status: 'ok',
        type: 'list',
        value: [1, 2, 3],
      })
      expect(await expression('[3,1,2] | sort')).toMatchObject({
        status: 'ok',
        type: 'list',
        value: [1, 2, 3],
      })
      expect(await expression('1 + 2')).toMatchObject({ status: 'ok', type: 'number', value: 3 })
      expect(await expression("{'a': 1, 'b': [1, 2]}")).toMatchObject({
        status: 'ok',
        type: 'dict',
        value: { a: 1, b: [1, 2] },
      })
      expect(await expression('1 == 1')).toMatchObject({
        status: 'ok',
        type: 'boolean',
        value: true,
      })
      expect(await expression("'abc' | upper")).toMatchObject({
        status: 'ok',
        type: 'string',
        value: 'ABC',
      })
      expect(await expression('none')).toMatchObject({ status: 'ok', type: 'none', text: 'None' })
    }, 180_000)

    it('knows the filters by their full name, also of a collection', async () => {
      expect(await expression("'abc' | ansible.builtin.upper")).toMatchObject({
        status: 'ok',
        value: 'ABC',
      })
      const collections = await import('node:child_process')
        .then(({ execFileSync }) =>
          execFileSync(
            'ansible-galaxy',
            ['collection', 'list', 'ansible.utils', '--format', 'json'],
            { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
          ),
        )
        .catch(() => '')
      if (collections.includes('ansible.utils'))
        expect(await expression("'10.0.0.1/24' | ansible.utils.ipaddr('address')")).toMatchObject({
          status: 'ok',
          value: '10.0.0.1',
        })
    }, 180_000)

    it('has the values of a server from the inventory, or the own values only', async () => {
      const onHost = await expression('{{ hostvars[inventory_hostname].ansible_host }}', {
        host: 'dev-web-01',
        source: 'inventory/dev-only.yml',
      })
      expect(onHost).toMatchObject({ status: 'ok', type: 'string', value: '10.1.2.3' })
      expect(await expression('name ~ "!"', { extraVars: 'name: world' })).toMatchObject({
        status: 'ok',
        value: 'world!',
      })
      // The own values win over the server's.
      expect(
        await expression('ansible_host', {
          host: 'dev-web-01',
          source: 'inventory/dev-only.yml',
          extraVars: 'ansible_host: typed',
        }),
      ).toMatchObject({ value: 'typed' })
    }, 180_000)

    it('renders a template with text around its tags as text', async () => {
      const result = await expression(
        'Hi {{ name }}!\n{% for i in [1, 2] %}{{ i }}{% endfor %}\n',
        { extraVars: 'name: you' },
      )
      expect(result).toMatchObject({ status: 'ok', type: 'text', text: 'Hi you!\n12\n' })
    }, 180_000)

    it('says what is wrong, with the line in a template, and keeps nothing behind', async () => {
      const undefinedName = await expression('nosuch | upper')
      expect(undefinedName.status).toBe('error')
      expect(undefinedName.status === 'error' && undefinedName.message).toContain('nosuch')
      expect(await expression('a\n{{ missing }}\n')).toMatchObject({ status: 'error', line: 2 })
      expect((await expression('1', { extraVars: '- a' })).status).toBe('invalid-extra')
      expect(await expression('   ')).toMatchObject({ status: 'error' })
      expect((await readdir(root)).filter((name) => name.startsWith('.playwerk-'))).toEqual([])
      expect(
        (await readdir(tmpdir())).filter((name) => name.startsWith('playwerk-jinja-')),
      ).toEqual([])
    }, 180_000)
  })
})
