import { jinjaSpans, localsIn, namesInExpression } from './project-model/jinja'

/**
 * The variables a Jinja template uses, once each, in order of first use: what the Baukasten shows
 * as "variables in the template". Names a `{% for %}` or `{% set %}` makes up are not variables of
 * the project, and neither are filters, tests, attributes and keywords.
 */
export function templateVariables(text: string): string[] {
  const spans = jinjaSpans(text)
  const locals = new Set(spans.flatMap((span) => localsIn(span.expression)))
  const found: string[] = []
  for (const span of spans) {
    for (const name of namesInExpression(span.expression, locals)) {
      if (!found.includes(name)) found.push(name)
    }
  }
  return found
}

/** Where the file named by a template task's `src` may be: next to the playbook, in `templates/`, or in a role. */
export function templateCandidates(
  src: string,
  playbook: string,
  roles: readonly string[],
): string[] {
  if (src === '' || src.includes('{{') || src.startsWith('/') || src.split('/').includes('..')) {
    return []
  }
  const dir = playbook.includes('/') ? playbook.slice(0, playbook.lastIndexOf('/') + 1) : ''
  return [
    `${dir}templates/${src}`,
    `templates/${src}`,
    `${dir}${src}`,
    ...roles.map((role) => `roles/${role}/templates/${src}`),
  ]
}
