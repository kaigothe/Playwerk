import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Trash2 } from 'lucide-react'
import type { Block } from '@shared/blocks/model'
import { roleDetails } from '@shared/blocks/role'
import { Button } from '@renderer/components/ui/button'
import { loadRoleInfo, type RoleInfo } from '@renderer/lib/role-info'
import { useProjectStore } from '@renderer/stores/project-store'

const inputClass =
  'rounded-md border bg-background px-2 py-1 text-sm outline-none focus-visible:ring-[2px] focus-visible:ring-ring/60'

/**
 * The properties of a role in a play: its `when` and `tags`, the variables it is given, and the
 * variables the role itself offers (from its `defaults/main.yml`), to take over with one click.
 */
export function RoleForm({
  text,
  block,
  onValue,
  onTags,
}: {
  text: string
  block: Block
  /** Sets a value (empty removes the key). */
  onValue: (route: string[], raw: string) => void
  onTags: (tags: string[]) => void
}) {
  const { t } = useTranslation()
  const project = useProjectStore((state) => state.project?.path)
  const details = roleDetails(text, block)
  const [info, setInfo] = useState<RoleInfo>()
  const [name, setName] = useState('')
  const [value, setValue] = useState('')
  useEffect(() => {
    if (!project || !block.name) return
    let current = true
    void loadRoleInfo(project, block.name).then((loaded) => current && setInfo(loaded))
    return () => {
      current = false
    }
  }, [project, block.name])
  if (!details) return null
  const given = new Set(details.variables.map((variable) => variable.name))
  const offered = (info?.defaults ?? []).filter((variable) => !given.has(variable.name))

  return (
    <div className="flex flex-col gap-3 p-3 text-sm" data-testid="role-form">
      <div>
        <p className="text-xs font-medium text-muted-foreground uppercase">
          {t('builder.type.role')}
        </p>
        <p className="font-mono" data-testid="role-name">
          {details.name}
        </p>
        {block.compact && (
          <p className="pt-1 text-xs text-muted-foreground">{t('builder.role.compact')}</p>
        )}
      </div>

      <label className="flex flex-col gap-1">
        when
        <input
          key={`when-${details.when}`}
          defaultValue={details.when}
          placeholder={t('builder.role.whenPlaceholder')}
          className={inputClass}
          data-testid="role-when"
          onBlur={(event) => {
            if (event.target.value !== details.when) onValue(['when'], event.target.value)
          }}
        />
      </label>

      <label className="flex flex-col gap-1">
        tags
        <textarea
          key={`tags-${details.tags.join('\n')}`}
          defaultValue={details.tags.join('\n')}
          rows={2}
          placeholder={t('builder.role.tagsPlaceholder')}
          className={inputClass}
          data-testid="role-tags"
          onBlur={(event) => {
            const tags = event.target.value
              .split('\n')
              .map((line) => line.trim())
              .filter(Boolean)
            if (tags.join('\n') !== details.tags.join('\n')) onTags(tags)
          }}
        />
      </label>

      <section aria-label={t('builder.role.variables')} className="flex flex-col gap-2">
        <h3 className="text-xs font-medium text-muted-foreground uppercase">
          {t('builder.role.variables')}
        </h3>
        {details.variables.length === 0 && (
          <p className="text-xs text-muted-foreground">{t('builder.role.noVariables')}</p>
        )}
        {details.variables.map((variable) => (
          <div
            key={variable.route.join('.')}
            className="flex items-center gap-2"
            data-testid="role-variable"
            data-name={variable.name}
          >
            <span className="w-28 truncate font-mono text-xs" title={variable.name}>
              {variable.name}
            </span>
            <input
              key={`${variable.route.join('.')}-${variable.value}`}
              defaultValue={variable.value}
              aria-label={variable.name}
              className={`${inputClass} min-w-0 flex-1`}
              data-testid="role-variable-value"
              onBlur={(event) => {
                if (event.target.value !== variable.value)
                  onValue(variable.route, event.target.value)
              }}
            />
            <Button
              size="sm"
              variant="ghost"
              aria-label={t('builder.role.removeVariable', { name: variable.name })}
              onClick={() => onValue(variable.route, '')}
              data-testid="role-variable-remove"
            >
              <Trash2 aria-hidden />
            </Button>
          </div>
        ))}
        <div className="flex items-center gap-2">
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t('builder.role.newName')}
            aria-label={t('builder.role.newName')}
            className={`${inputClass} w-28`}
            data-testid="role-new-name"
          />
          <input
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder={t('builder.role.newValue')}
            aria-label={t('builder.role.newValue')}
            className={`${inputClass} min-w-0 flex-1`}
            data-testid="role-new-value"
          />
          <Button
            size="sm"
            variant="outline"
            disabled={!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || value === ''}
            onClick={() => {
              onValue([name], value)
              setName('')
              setValue('')
            }}
            data-testid="role-new-add"
          >
            {t('builder.role.addVariable')}
          </Button>
        </div>
      </section>

      {offered.length > 0 && (
        <section aria-label={t('builder.role.offered')} className="flex flex-col gap-1">
          <h3 className="text-xs font-medium text-muted-foreground uppercase">
            {t('builder.role.offered')}
          </h3>
          <ul className="flex flex-col gap-1">
            {offered.slice(0, 30).map((variable) => (
              <li
                key={variable.name}
                className="flex items-center gap-2 text-xs"
                data-testid="role-offered"
                data-name={variable.name}
              >
                <span className="font-mono">{variable.name}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">
                  {variable.value}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onValue([variable.name], variable.value)}
                  data-testid="role-offered-take"
                >
                  {t('builder.role.take')}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
