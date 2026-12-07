import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ClipboardCopy, FileInput } from 'lucide-react'
import type { DocOption, DocReturn, ModuleDetail as Detail } from '@shared/modules'
import { exampleTask } from '@shared/task-insert'
import { Button } from '@renderer/components/ui/button'
import { Busy } from '@renderer/components/ui/spinner'
import { useEditorStore } from '@renderer/stores/editor-store'
import { useModulesStore } from '@renderer/stores/modules-store'
import { useNavigationStore } from '@renderer/stores/navigation-store'
import { DocMarkdown } from './doc-markdown'

/** The documentation text of a module has Markdown escapes; a task name wants plain text. */
const plain = (markdown: string): string =>
  markdown.replace(/\\([\\`*_{}[\]()#+\-.!|<>~])/g, '$1').replace(/`/g, '')

function OptionRow({ option, depth }: { option: DocOption; depth: number }) {
  const { t } = useTranslation()
  return (
    <li className="border-t py-2 first:border-t-0" data-testid={`option-${option.name}`}>
      <div
        className="flex flex-wrap items-baseline gap-x-2 gap-y-1"
        style={{ paddingLeft: `${depth * 1}rem` }}
      >
        <code className="font-mono text-[13px] font-semibold">{option.name}</code>
        {option.type && (
          <span className="text-xs text-muted-foreground">
            {option.type}
            {option.elements ? ` of ${option.elements}` : ''}
          </span>
        )}
        {option.required && <span className="pw-badge-warning">{t('modules.required')}</span>}
        {option.aliases.length > 0 && (
          <span className="text-xs text-muted-foreground">
            {t('modules.aliases')}: {option.aliases.join(', ')}
          </span>
        )}
      </div>
      <div style={{ paddingLeft: `${depth * 1}rem` }} className="mt-1">
        {option.description.map((text, index) => (
          <DocMarkdown key={index} markdown={text} />
        ))}
        {option.choices.length > 0 && (
          <p className="text-xs text-muted-foreground">
            {t('modules.choices')}: <code>{option.choices.join(' | ')}</code>
          </p>
        )}
        {option.default !== undefined && (
          <p className="text-xs text-muted-foreground">
            {t('modules.default')}: <code>{option.default}</code>
          </p>
        )}
      </div>
      {option.suboptions.length > 0 && (
        <ul>
          {option.suboptions.map((sub) => (
            <OptionRow key={sub.name} option={sub} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  )
}

function ReturnRow({ value, depth }: { value: DocReturn; depth: number }) {
  return (
    <li className="border-t py-2 first:border-t-0">
      <div
        className="flex flex-wrap items-baseline gap-x-2"
        style={{ paddingLeft: `${depth * 1}rem` }}
      >
        <code className="font-mono text-[13px] font-semibold">{value.name}</code>
        {value.type && <span className="text-xs text-muted-foreground">{value.type}</span>}
        {value.returned && (
          <span className="text-xs text-muted-foreground">· {value.returned}</span>
        )}
      </div>
      <div style={{ paddingLeft: `${depth * 1}rem` }}>
        {value.description.map((text, index) => (
          <DocMarkdown key={index} markdown={text} />
        ))}
        {value.sample !== undefined && (
          <p className="text-xs text-muted-foreground">
            <code>{value.sample}</code>
          </p>
        )}
      </div>
      {value.contains.length > 0 && (
        <ul>
          {value.contains.map((sub) => (
            <ReturnRow key={sub.name} value={sub} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="pw-section-label pt-2">{title}</h3>
      {children}
    </section>
  )
}

/** The documentation of one module: what it does, its parameters, examples and return values; and "insert into the editor". */
export function ModuleDetail() {
  const { t } = useTranslation()
  const detail = useModulesStore((state) => state.detail)
  const insertTask = useEditorStore((state) => state.insertTask)
  const setSection = useNavigationStore((state) => state.setSection)
  const [notice, setNotice] = useState<string>()

  if (detail === undefined) {
    return (
      <p className="p-6 text-sm text-muted-foreground" data-testid="module-detail-empty">
        {t('modules.pick')}
      </p>
    )
  }
  if (detail === 'loading') return <Busy label={t('modules.loadingDetail')} className="p-6" />
  if (detail.status !== 'ok') {
    return (
      <p
        className="p-6 text-sm text-muted-foreground"
        role="alert"
        data-testid="module-detail-missing"
      >
        {detail.status === 'no-ansible' ? t('modules.noAnsible') : t('modules.notFound')}
      </p>
    )
  }
  const doc: Detail = detail.detail
  const isModule = doc.type === 'module'
  const task = () => exampleTask(doc.examples, doc.name, plain(doc.shortDescription), doc.options)

  const insert = async () => {
    const result = await insertTask(task())
    if (result === 'inserted') {
      setNotice(undefined)
      setSection('editor')
    } else {
      setNotice(t(result === 'not-yaml' ? 'modules.insertNotYaml' : 'modules.insertNoFile'))
    }
  }

  return (
    <article className="flex flex-col gap-2 p-5" data-testid="module-detail">
      <header className="flex flex-col gap-1">
        <h2 className="font-mono text-lg font-semibold break-all" data-testid="module-title">
          {doc.name}
        </h2>
        <p className="text-xs text-muted-foreground">
          {t(`modules.type.${doc.type}`)} · {doc.collection}
          {doc.versionAdded && /^\d/.test(doc.versionAdded)
            ? ` · ${t('modules.since', { version: doc.versionAdded })}`
            : ''}
        </p>
        <DocMarkdown markdown={doc.shortDescription} className="text-base" />
        {doc.deprecated !== undefined && (
          <p className="text-sm text-destructive" role="note">
            {t('modules.deprecated')} {plain(doc.deprecated)}
          </p>
        )}
      </header>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          onClick={() => void insert()}
          disabled={!isModule}
          title={isModule ? undefined : t('modules.insertOnlyModules')}
          data-testid="module-insert"
        >
          <FileInput className="size-4" aria-hidden />
          {t('modules.insert')}
        </Button>
        <Button
          variant="ghost"
          onClick={() => void navigator.clipboard.writeText(isModule ? task() : doc.examples)}
          data-testid="module-copy"
        >
          <ClipboardCopy className="size-4" aria-hidden />
          {t('modules.copyExample')}
        </Button>
        {notice && (
          <span
            className="text-sm text-destructive"
            role="status"
            data-testid="module-insert-notice"
          >
            {notice}
          </span>
        )}
      </div>

      {doc.description.length > 0 && (
        <Section title={t('modules.description')}>
          {doc.description.map((text, index) => (
            <DocMarkdown key={index} markdown={text} />
          ))}
        </Section>
      )}

      {doc.options.length > 0 && (
        <Section title={t('modules.parameters')}>
          <ul data-testid="module-options">
            {[...doc.options]
              .sort(
                (a, b) => Number(b.required) - Number(a.required) || a.name.localeCompare(b.name),
              )
              .map((option) => (
                <OptionRow key={option.name} option={option} depth={0} />
              ))}
          </ul>
        </Section>
      )}

      {doc.examples !== '' && (
        <Section title={t('modules.examples')}>
          <pre
            className="overflow-x-auto rounded-md border bg-card p-3 font-mono text-xs"
            data-testid="module-examples"
          >
            {doc.examples}
          </pre>
        </Section>
      )}

      {doc.returns.length > 0 && (
        <Section title={t('modules.returns')}>
          <ul>
            {doc.returns.map((value) => (
              <ReturnRow key={value.name} value={value} depth={0} />
            ))}
          </ul>
        </Section>
      )}

      {doc.notes.length > 0 && (
        <Section title={t('modules.notes')}>
          <ul className="list-disc pl-5">
            {doc.notes.map((text, index) => (
              <li key={index}>
                <DocMarkdown markdown={text} />
              </li>
            ))}
          </ul>
        </Section>
      )}

      {doc.authors.length > 0 && (
        <p className="pt-2 text-xs text-muted-foreground">
          {t('modules.authors')}: {doc.authors.join(', ')}
        </p>
      )}
    </article>
  )
}
