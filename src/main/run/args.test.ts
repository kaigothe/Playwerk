import { describe, expect, it } from 'vitest'
import type { RunOptions } from '@shared/run'
import { buildRunArgs, isValidLimit, parseListHosts, parseTags, RunInputError } from './args'

const base: RunOptions = {
  playbook: 'playbooks/site.yml',
  tags: [],
  skipTags: [],
  mode: 'run',
  diff: false,
  become: false,
  extraVars: {},
  verbosity: 0,
}

describe('buildRunArgs', () => {
  it('is only the playbook for the plainest run', () => {
    expect(buildRunArgs(base, 'playbooks/site.yml', undefined)).toEqual([
      '--',
      'playbooks/site.yml',
    ])
  })

  it('check mode always shows the diff, a run only when asked', () => {
    expect(buildRunArgs({ ...base, mode: 'check' }, 'p.yml', 'inventory')).toEqual([
      '-i',
      'inventory',
      '--check',
      '--diff',
      '--',
      'p.yml',
    ])
    expect(buildRunArgs({ ...base, diff: true }, 'p.yml', undefined)).toEqual([
      '--diff',
      '--',
      'p.yml',
    ])
    expect(buildRunArgs(base, 'p.yml', undefined)).not.toContain('--diff')
  })

  it('passes limit, tags, become, verbosity and extra variables as separate arguments', () => {
    const args = buildRunArgs(
      {
        ...base,
        limit: 'prod,dev-web-01',
        tags: ['setup', 'web'],
        skipTags: ['slow'],
        become: true,
        verbosity: 2,
        extraVars: { target: 'a b; rm -rf /', port: '80' },
      },
      'p.yml',
      'inv',
    )
    expect(args).toEqual([
      '-i',
      'inv',
      '--limit',
      'prod,dev-web-01',
      '--tags',
      'setup,web',
      '--skip-tags',
      'slow',
      '--become',
      '-vv',
      '-e',
      '{"target":"a b; rm -rf /","port":"80"}',
      '--',
      'p.yml',
    ])
  })

  it.each([
    [{ limit: '-m shell' }],
    [{ limit: 'a:b' }],
    [{ limit: 'a;b' }],
    [{ limit: '!prod' }],
    [{ tags: ['a b'] }],
    [{ tags: ['--list-hosts'] }],
    [{ skipTags: ['x,y'] }],
    [{ extraVars: { 'a b': '1' } }],
    [{ extraVars: { '-x': '1' } }],
    [{ verbosity: 5 }],
    [{ verbosity: -1 }],
    [{ verbosity: 1.5 }],
  ] as Array<[Partial<RunOptions>]>)('refuses %j', (change) => {
    expect(() => buildRunArgs({ ...base, ...change }, 'p.yml', undefined)).toThrow(RunInputError)
  })

  it('knows what a limit may be', () => {
    expect(isValidLimit('all')).toBe(true)
    expect(isValidLimit('web01,db_group')).toBe(true)
    expect(isValidLimit('web*')).toBe(false)
    expect(isValidLimit('')).toBe(false)
  })
})

describe('parseTags', () => {
  it('reads the tags of all plays, once each and sorted, without always and never', () => {
    const output = `
playbook: playbooks/site.yml

  play #1 (all): Base setup\tTAGS: []
      TASK TAGS: [always, common, setup]

  play #2 (web): Web\tTAGS: []
      TASK TAGS: [never, setup, web]
`
    expect(parseTags(output)).toEqual(['common', 'setup', 'web'])
  })

  it('has none for a playbook without tags', () => {
    expect(parseTags('  play #1 (all): x\tTAGS: []\n      TASK TAGS: []\n')).toEqual([])
    expect(parseTags('')).toEqual([])
  })

  it('leaves out names that are no tags', () => {
    expect(parseTags('TASK TAGS: [ok, a b, --x]')).toEqual(['ok'])
  })
})

describe('parseListHosts', () => {
  const output = `
playbook: playbooks/site.yml

  play #1 (all): Base setup\tTAGS: []
    pattern: ['all']
    hosts (3):
      prod-web-01
      dev-db-01
      stage-web-01

  play #2 (webservers): Web servers\tTAGS: []
    pattern: ['webservers']
    hosts (2):
      stage-web-01
      dev-web-01
`

  it('lists the hosts of every play, each once, in the order they come', () => {
    expect(parseListHosts(output)).toEqual([
      'prod-web-01',
      'dev-db-01',
      'stage-web-01',
      'dev-web-01',
    ])
  })

  it('has none for a play that matches no host, and for text that is no listing', () => {
    expect(
      parseListHosts("  play #1 (x): y\tTAGS: []\n    pattern: ['x']\n    hosts (0):\n"),
    ).toEqual([])
    expect(parseListHosts('')).toEqual([])
    expect(parseListHosts('[WARNING]: no hosts matched')).toEqual([])
  })

  it('leaves out lines that are not host names', () => {
    expect(parseListHosts('    hosts (2):\n      good-1\n      bad name; rm\n')).toEqual(['good-1'])
  })
})
