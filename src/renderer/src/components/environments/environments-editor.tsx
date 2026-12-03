import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, Trash2 } from 'lucide-react'
import {
  environmentColors,
  MAX_ENVIRONMENTS,
  type EnvironmentColor,
  type ProjectEnvironment,
} from '@shared/project'
import { environmentStyle } from '@shared/environments'
import { Button } from '@renderer/components/ui/button'
import { cn } from '@renderer/lib/utils'
import { useInventoryModel, useProjectEnvironments } from '@renderer/hooks/use-environments'
import { useProjectStore } from '@renderer/stores/project-store'

const field =
  'rounded-md border bg-background px-2 py-1.5 text-sm outline-none focus-visible:ring-[2px] focus-visible:ring-ring/60'

const NAME = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,39}$/
const GROUP = /^[A-Za-z_][A-Za-z0-9_]*$/

const splitGroups = (text: string): string[] =>
  text
    .split(/[,\s]+/)
    .map((group) => group.trim())
    .filter((group) => group !== '')

interface Row {
  name: string
  groups: string
  color: EnvironmentColor
  protection: 'none' | 'high'
}

const toRow = (environment: ProjectEnvironment): Row => ({
  ...environment,
  groups: environment.groups.join(', '),
})

/**
 * Environments of the project (dev, staging, prod): which groups belong to each, its colour and
 * whether it is protected. Saved in `.playwerk/project.json`, so the repository stays the truth.
 */
export function EnvironmentsEditor() {
  const { t } = useTranslation()
  const saved = useProjectEnvironments()
  const model = useInventoryModel()
  const setProject = useProjectStore((state) => state.setProject)
  const listId = useId()
  const [rows, setRows] = useState<Row[]>(() => saved.map(toRow))
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle')

  const errors = rows.map((row, index) => {
    if (!NAME.test(row.name)) return 'name'
    if (rows.findIndex((other) => other.name.toLowerCase() === row.name.toLowerCase()) !== index)
      return 'duplicate'
    if (!splitGroups(row.groups).every((group) => GROUP.test(group))) return 'groups'
    return undefined
  })
  const valid = errors.every((error) => error === undefined)
  const update = (index: number, change: Partial<Row>) => {
    setState('idle')
    setRows(rows.map((row, i) => (i === index ? { ...row, ...change } : row)))
  }

  const save = async () => {
    setState('saving')
    const result = await window.playwerk.project.saveEnvironments({
      environments: rows.map((row) => ({ ...row, groups: splitGroups(row.groups) })),
    })
    if (result.ok) {
      setProject(result.value)
      setState('saved')
    } else {
      console.error('Could not save the environments', result.error)
      setState('failed')
    }
  }

  return (
    <div className="flex flex-col gap-3" data-testid="environments-editor">
      <p className="text-sm text-muted-foreground">{t('environments.help')}</p>
      <datalist id={listId}>
        {Object.keys(model?.groups ?? {})
          .filter((group) => group !== 'all')
          .map((group) => (
            <option key={group} value={group} />
          ))}
      </datalist>
      {rows.map((row, index) => (
        <div
          key={index}
          className="grid grid-cols-[1fr_1.5fr_auto_auto_auto] items-start gap-2"
          data-testid="environment-row"
        >
          <label className="flex flex-col gap-1 text-xs">
            {t('environments.name')}
            <input
              value={row.name}
              onChange={(event) => update(index, { name: event.target.value })}
              className={cn(field, errors[index] === 'name' && 'border-destructive')}
              data-testid="environment-name"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            {t('environments.groups')}
            <input
              value={row.groups}
              list={listId}
              onChange={(event) => update(index, { groups: event.target.value })}
              placeholder="prod, prod_eu"
              className={cn(field, errors[index] === 'groups' && 'border-destructive')}
              data-testid="environment-groups"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            {t('environments.color')}
            <select
              value={row.color}
              onChange={(event) => update(index, { color: event.target.value as EnvironmentColor })}
              className={field}
              data-testid="environment-color"
            >
              {environmentColors.map((color) => (
                <option key={color} value={color}>
                  {t(`environments.colors.${color}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5 self-end py-2 text-xs">
            <input
              type="checkbox"
              checked={row.protection === 'high'}
              onChange={(event) =>
                update(index, { protection: event.target.checked ? 'high' : 'none' })
              }
              data-testid="environment-protection"
            />
            {t('environments.protection')}
          </label>
          <div className="flex items-center gap-2 self-end py-1.5">
            <span
              className={cn('size-3 rounded-full', environmentStyle[row.color].dot)}
              aria-hidden
            />
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-7"
              onClick={() => setRows(rows.filter((_, i) => i !== index))}
              aria-label={t('environments.remove', { name: row.name })}
              data-testid="environment-remove"
            >
              <Trash2 aria-hidden />
            </Button>
          </div>
          {errors[index] && (
            <p
              className="col-span-full text-xs text-destructive"
              role="alert"
              data-testid="environment-error"
            >
              {t(`environments.error.${errors[index]}`)}
            </p>
          )}
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={rows.length >= MAX_ENVIRONMENTS}
          onClick={() =>
            setRows([...rows, { name: '', groups: '', color: 'blue', protection: 'none' }])
          }
          data-testid="environment-add"
        >
          <Plus aria-hidden />
          {t('environments.add')}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={!valid || state === 'saving'}
          onClick={() => void save()}
          data-testid="environments-save"
        >
          {t('environments.save')}
        </Button>
        {state === 'saved' && (
          <span
            className="text-xs text-muted-foreground"
            role="status"
            data-testid="environments-saved"
          >
            {t('environments.saved')}
          </span>
        )}
        {state === 'failed' && (
          <span className="text-xs text-destructive" role="alert">
            {t('environments.failed')}
          </span>
        )}
      </div>
    </div>
  )
}
