import { describe, expect, it } from 'vitest'
import {
  applyExceptions,
  entropy,
  formatException,
  parseExceptions,
  rules,
  scanText,
  type RuleId,
} from './scan'

const rulesOf = (text: string, path = 'vars.yml') =>
  scanText(path, text).map((finding) => finding.rule)

// Secrets for the tests are assembled from parts so that this file is not itself a finding.
const awsKey = ['AKIA', 'IOSFODNN7EXAMPLE'].join('')
const githubToken = ['ghp_', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('')
const slackToken = ['xox', 'b-1234567890-abcdefghij'].join('')
const jwt = [
  'eyJhbGciOiJIUzI1NiJ9',
  'eyJzdWIiOiIxMjM0NTY3ODkwIn0',
  'abcdefghijklmnopqrstuvwxyz012345',
].join('.')

describe('known patterns', () => {
  const cases: Array<[RuleId, string, string]> = [
    [
      'private-key',
      `key: |\n  -----BEGIN ${'RSA PRIVATE KEY'}-----\n  abc\n`,
      'a text with no key',
    ],
    ['private-key', `-----BEGIN ${'OPENSSH PRIVATE KEY'}-----`, '-----BEGIN PUBLIC KEY-----'],
    ['aws-access-key', `aws_id: ${awsKey}`, 'id: AKIAshort'],
    ['github-token', `token_x: "${githubToken}"`, 'note: ghp_tooshort'],
    ['slack-token', `hook: ${slackToken}`, 'x: xoxb-1'],
    ['jwt', `bearer: ${jwt}`, 'a: eyJshort.eyJshort.short'],
  ]
  it.each(cases)('%s is found, and a near miss is not', (rule, positive, negative) => {
    expect(rulesOf(positive)).toContain(rule)
    expect(rulesOf(negative)).not.toContain(rule)
  })

  it('gives line and column, and never the secret itself', () => {
    const [finding] = scanText('a.yml', `a: 1\nkey_id: ${awsKey}\n`)
    expect(finding).toMatchObject({ rule: 'aws-access-key', line: 2, column: 9, path: 'a.yml' })
    expect(JSON.stringify(finding)).not.toContain(awsKey)
    expect(finding!.preview.endsWith('********')).toBe(true)
  })
})

describe('variables that look like secrets', () => {
  it.each([
    'db_password: hunter2hunter',
    'api_key: "abcd1234efgh5678"',
    "client_secret: 'topsecretvalue'",
    'github_token: notarealtoken',
    '  - admin_passphrase: correct horse',
    'ssh_private_key: abc123def456',
    'stripe_key: sk_live_abcdef',
    'DB_PASSWORD=abcdef123456',
  ])('finds %s', (line) => {
    expect(rulesOf(line)).toContain('ansible-secret-variable')
  })

  it.each([
    ['a reference', 'db_password: "{{ vault_db_password }}"'],
    ['a lookup', "api_key: \"{{ lookup('env', 'API_KEY') }}\""],
    ['an empty value', 'db_password:'],
    ['an empty string', 'db_password: ""'],
    ['null', 'db_password: null'],
    ['a boolean', 'use_token: true'],
    ['a placeholder', 'db_password: changeme'],
    ['a file path', 'ssh_private_key: /home/deploy/.ssh/id_ed25519'],
    ['a path next to the project', 'ssh_private_key: ~/.ssh/id_ed25519'],
    ['an address without credentials', 'token_url: https://auth.example.com/token'],
    ['a name that only ends in keys', 'allowed_keys: abc'],
    ['a short word', 'token: ab'],
    ['a name that is no secret', 'http_port: 8080'],
    ['a variable of a vault', 'password: !vault |'],
  ])('does not find %s', (_what, line) => {
    expect(rulesOf(line)).not.toContain('ansible-secret-variable')
  })

  it('records the variable name for the quick action', () => {
    expect(scanText('a.yml', 'db_password: hunter2hunter')[0]).toMatchObject({
      variable: 'db_password',
    })
  })

  it('also reads a comment after the value as no part of it', () => {
    expect(rulesOf('db_password: hunter2hunter # temporary')).toContain('ansible-secret-variable')
    expect(rulesOf('db_password: "{{ x }}" # hunter2hunter')).not.toContain(
      'ansible-secret-variable',
    )
  })
})

describe('encrypted values and files', () => {
  const block = [
    '$ANSIBLE_VAULT;1.1;AES256',
    '6162636465666768696a6b6c6d6e6f70',
    '7172737475767778797a303132333435',
  ]

  it('leaves an inline !vault value alone, with its text and the name it stands under', () => {
    const text = [
      'db_password: !vault |',
      ...block.map((line) => `  ${line}`),
      'other: 1',
      '',
    ].join('\n')
    expect(scanText('vars.yml', text)).toEqual([])
  })

  it('leaves a whole vault file alone', () => {
    expect(scanText('vault.yml', `${block.join('\n')}\n`)).toEqual([])
    expect(scanText('vault.yml', `\n${block.join('\n')}\n`)).toEqual([])
  })

  it('still finds a secret next to an encrypted value', () => {
    const text = [
      'a: !vault |',
      ...block.map((line) => `  ${line}`),
      'db_password: hunter2hunter',
    ].join('\n')
    expect(rulesOf(text)).toEqual(['ansible-secret-variable'])
  })
})

describe('random-looking values', () => {
  it('finds a long random value in a variable with any name', () => {
    expect(rulesOf('build_id: Zk3pQ9vL2mX7rT5wY8nB4cD6')).toContain('high-entropy')
  })

  it.each([
    ['a sentence', 'description: this is a long sentence about something'],
    ['a hex hash', 'checksum: 5d41402abc4b2a76b9719d911017c592'],
    ['a readable identifier', 'package_name: python3-virtualenv-wrapper'],
    ['a short value', 'build_id: Zk3pQ9'],
    ['a path', 'dest: /var/lib/something/long/path/to/file123'],
    ['all letters', 'name: abcdefghijklmnopqrstuvwxyzabcdef'],
  ])('does not find %s', (_what, line) => {
    expect(rulesOf(line)).not.toContain('high-entropy')
  })

  it('measures entropy', () => {
    expect(entropy('aaaa')).toBe(0)
    expect(entropy('abab')).toBeCloseTo(1)
    expect(entropy('')).toBe(0)
    expect(entropy('Zk3pQ9vL2mX7rT5wY8nB4cD6')).toBeGreaterThan(4.3)
  })
})

describe('what is not scanned', () => {
  it('skips very big files', () => {
    expect(scanText('big.yml', `db_password: hunter2hunter\n${'x'.repeat(1024 * 1024)}`)).toEqual(
      [],
    )
  })

  it('works with Windows line ends', () => {
    expect(scanText('a.yml', 'a: 1\r\ndb_password: hunter2hunter\r\n')[0]).toMatchObject({
      line: 2,
    })
  })
})

describe('exceptions', () => {
  it('are read with their reasons, and comments and problems are told apart', () => {
    const { exceptions, problems } = parseExceptions(`# the fixture holds a test password on purpose
test/fixtures/**  ansible-secret-variable  Test data, not a real secret.
docs/*.md\t*\tExamples in the manual

playbooks/x.yml  no-such-rule  Why
playbooks/y.yml  jwt
`)
    expect(exceptions).toEqual([
      {
        path: 'test/fixtures/**',
        rule: 'ansible-secret-variable',
        reason: 'Test data, not a real secret.',
      },
      { path: 'docs/*.md', rule: '*', reason: 'Examples in the manual' },
    ])
    expect(problems.map((problem) => problem.line)).toEqual([5, 6])
  })

  it('cover findings by path (with * and **) and rule', () => {
    const finding = (path: string, rule: RuleId) => ({
      rule,
      severity: rules[rule].severity,
      path,
      line: 1,
      column: 1,
      message: '',
      preview: '',
    })
    const found = [
      finding('test/fixtures/a/b.yml', 'ansible-secret-variable'),
      finding('docs/a.md', 'jwt'),
      finding('docs/sub/a.md', 'jwt'),
      finding('vars.yml', 'ansible-secret-variable'),
      finding('test/fixtures/a/b.yml', 'private-key'),
    ]
    const left = applyExceptions(found, [
      { path: 'test/fixtures/**', rule: 'ansible-secret-variable', reason: 'r' },
      { path: 'docs/*.md', rule: '*', reason: 'r' },
    ])
    expect(left.map((entry) => `${entry.path}:${entry.rule}`)).toEqual([
      'docs/sub/a.md:jwt',
      'vars.yml:ansible-secret-variable',
      'test/fixtures/a/b.yml:private-key',
    ])
  })

  it('are written as one line with the reason on a single line', () => {
    expect(formatException({ path: 'a.yml', rule: 'jwt', reason: 'a test\ntoken' })).toBe(
      'a.yml  jwt  a test token',
    )
  })
})

describe("what is not the project's own configuration", () => {
  it('leaves installed collections and other tool folders alone', () => {
    const text = 'password: hunter2hunter2\n'
    expect(scanText('roles/web/vars/main.yml', text)).toHaveLength(1)
    expect(scanText('.ansible/collections/ansible_collections/x/y/vars.yml', text)).toEqual([])
    expect(scanText('collections/ansible_collections/x/y/vars.yml', text)).toEqual([])
    expect(scanText('.venv/lib/site-packages/x/vars.yml', text)).toEqual([])
  })

  it('does not read source code or JSON as variables', () => {
    expect(scanText('plugins/client.py', 'password = str(data["password"])\n')).toEqual([])
    expect(scanText('plugins/client.py', 'self._auth_configs = auth_configs\n')).toEqual([])
    expect(
      scanText('package-lock.json', '"integrity": "sha512-Zk3Qd8Xv7LmN2pRtYw0aBcD9eFgHiJkL"\n'),
    ).toEqual([])
    // A secret of a known kind is found in any file.
    const key = '-----BEGIN RSA PRIVATE KEY-----\n'
    expect(scanText('plugins/client.py', key).map((f) => f.rule)).toEqual(['private-key'])
  })

  it('does not take a setting of a word for a secret', () => {
    expect(scanText('.github/workflows/docs.yml', '    id-token: write\n')).toEqual([])
    expect(scanText('vars.yml', 'auth: basic\n')).toEqual([])
    expect(scanText('vars.yml', 'db_password: s3cretValue\n')).toHaveLength(1)
  })

  it('still reads files of the inventory that have no extension', () => {
    expect(scanText('inventory/hosts', 'web ansible_password=hunter2hunter2\n').length).toBe(0)
    expect(scanText('inventory/hosts', 'ansible_password=hunter2hunter2\n')).toHaveLength(1)
  })
})
