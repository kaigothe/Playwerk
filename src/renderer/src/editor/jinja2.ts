import type { languages } from 'monaco-editor'

/*
 * A small Monarch grammar for Jinja2, as Ansible uses it in templates (`.j2`): `{{ expression }}`,
 * `{% statement %}` and `{# comment #}` are marked; the text around them is left plain, because
 * a template can be anything (a config file, HTML, a script). It does not try to nest another
 * language around the tags.
 */

export const jinja2Configuration: languages.LanguageConfiguration = {
  comments: { blockComment: ['{#', '#}'] },
  brackets: [
    ['{{', '}}'],
    ['{%', '%}'],
    ['{#', '#}'],
    ['(', ')'],
    ['[', ']'],
    ['{', '}'],
  ],
  autoClosingPairs: [
    { open: '{{', close: ' }}' },
    { open: '{%', close: ' %}' },
    { open: '{#', close: ' #}' },
    { open: '"', close: '"', notIn: ['string'] },
    { open: "'", close: "'", notIn: ['string'] },
    { open: '(', close: ')' },
    { open: '[', close: ']' },
  ],
  surroundingPairs: [
    { open: '"', close: '"' },
    { open: "'", close: "'" },
    { open: '(', close: ')' },
    { open: '[', close: ']' },
  ],
}

const keywords = [
  'if',
  'elif',
  'else',
  'endif',
  'for',
  'endfor',
  'in',
  'not',
  'and',
  'or',
  'is',
  'set',
  'endset',
  'block',
  'endblock',
  'extends',
  'include',
  'import',
  'from',
  'as',
  'macro',
  'endmacro',
  'call',
  'endcall',
  'filter',
  'endfilter',
  'raw',
  'endraw',
  'with',
  'endwith',
  'do',
  'break',
  'continue',
  'recursive',
  'scoped',
  'ignore',
  'missing',
  'without',
  'context',
]

export const jinja2Language: languages.IMonarchLanguage = {
  defaultToken: '',
  tokenPostfix: '.jinja2',
  keywords,
  tokenizer: {
    root: [
      [/\{#/, { token: 'comment.jinja2', next: '@comment' }],
      [/\{%[-+]?/, { token: 'delimiter.jinja2', next: '@statement' }],
      [/\{\{[-+]?/, { token: 'delimiter.jinja2', next: '@expression' }],
    ],
    comment: [
      [/#\}/, { token: 'comment.jinja2', next: '@pop' }],
      [/[^#]+|#/, 'comment.jinja2'],
    ],
    statement: [[/[-+]?%\}/, { token: 'delimiter.jinja2', next: '@pop' }], { include: '@code' }],
    expression: [[/[-+]?\}\}/, { token: 'delimiter.jinja2', next: '@pop' }], { include: '@code' }],
    code: [
      [/\s+/, ''],
      [/"([^"\\]|\\.)*"/, 'string'],
      [/'([^'\\]|\\.)*'/, 'string'],
      [/\d+(\.\d+)?/, 'number'],
      [/\|\s*[A-Za-z_][\w]*/, 'type.identifier'],
      [/[A-Za-z_][\w]*/, { cases: { '@keywords': 'keyword', '@default': 'identifier' } }],
      [/[=!<>]=?|[+\-*/%~]|\/\//, 'operator'],
      [/[()[\]{},.:|]/, 'delimiter'],
    ],
  },
}
