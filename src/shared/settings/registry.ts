import { z } from 'zod'
import {
  ALERT_LIMIT_MAX,
  ALERT_LIMIT_MIN,
  DEFAULT_ALERT_LIMITS,
  type AlertLimits,
} from '../monitor'
import {
  AUTO_SAVE_DELAY_MAX_MS,
  AUTO_SAVE_DELAY_MIN_MS,
  BUILDER_PALETTE_WIDTH_DEFAULT,
  BUILDER_PROPERTIES_WIDTH_DEFAULT,
  EXPLORER_WIDTH_DEFAULT,
  EXPLORER_WIDTH_MAX,
  EXPLORER_WIDTH_MIN,
  PANEL_WIDTH_MAX,
  PANEL_WIDTH_MIN,
  autoSaveModes,
  languages,
  themes,
} from '../project'

// The window shows these settings too, and its content security policy forbids eval: without this,
// zod tries to compile its checks on the first schema and the browser reports a violation.
z.config({ jitless: true })

/*
 * Every setting of the app is described once, here (M8-02). From this list come the type of the
 * settings, the defaults, the checks of the saved file and of every change, and the settings
 * view with its categories and its search. A new setting is one entry, plus its texts in the
 * language files (docs/dev/neue-einstellung.md).
 */

/** The groups the settings view shows on the left, in this order. */
export const settingCategories = [
  { key: 'general', titleKey: 'settings.category.general', icon: 'SlidersHorizontal' },
  { key: 'editor', titleKey: 'settings.category.editor', icon: 'FileCode' },
  { key: 'terminal', titleKey: 'settings.category.terminal', icon: 'Terminal' },
  { key: 'monitor', titleKey: 'settings.category.monitor', icon: 'Activity' },
  { key: 'git', titleKey: 'settings.category.git', icon: 'GitBranch' },
  { key: 'ai', titleKey: 'settings.category.ai', icon: 'Sparkles' },
  { key: 'ansible', titleKey: 'settings.category.ansible', icon: 'Wrench' },
] as const
export type SettingCategoryKey = (typeof settingCategories)[number]['key']

export type SettingPlatform = 'darwin' | 'win32' | 'linux'

interface Base {
  key: string
  category: SettingCategoryKey
  /** i18n key of the title. */
  titleKey: string
  /** i18n key of the explanation below the title. */
  descriptionKey?: string
  /** Extra words the search finds this setting by (any language). */
  keywords?: readonly string[]
  /** Only shown (and offered) on these systems; all when left out. */
  platforms?: readonly SettingPlatform[]
  /** Not shown in the view (but still saved and changed through the same path). */
  hidden?: boolean
  /** Shown only while another setting has this value. */
  /**
   * Shown only while another setting has this value; otherwise hidden (the default) or, with
   * `otherwise: 'dim'`, still shown but quieter (as VS Code does).
   */
  when?: { key: string; equals: unknown; otherwise?: 'hide' | 'dim' }
  testId?: string
  /** A component of the view that replaces the standard control (see `settings/custom.tsx`). */
  component?: string
  /** A component shown below the standard control. */
  extra?: string
}

interface BooleanDef extends Base {
  type: 'boolean'
  default: boolean
}
interface EnumDef extends Base {
  type: 'enum'
  options: readonly string[]
  default: string
  /** i18n prefix of the option labels: `<prefix>.<option>`. */
  optionKeyPrefix: string
  /** i18n prefix of an explanation for every option: `<prefix>.<option>`, shown for the chosen one. */
  optionDescriptionPrefix?: string
  /** Radio buttons (the default up to 4 options) or a drop-down list. */
  control?: 'radio' | 'select'
}
interface NumberDef extends Base {
  type: 'number'
  default: number
  min: number
  max: number
  step?: number
  /** i18n key of the unit shown after the number. */
  unitKey?: string
}
interface TextDef extends Base {
  type: 'text' | 'path'
  /** There is no default: the setting is either given or not. */
  optional: true
  /** The own component has its own reset button. */
  ownReset?: boolean
}
interface CustomDef extends Base {
  type: 'custom'
  default: unknown
  schema: z.ZodType
}
/** Not a value, only a place in the view (for example the environment check). */
interface PanelDef extends Base {
  type: 'panel'
}

export type SettingDef = BooleanDef | EnumDef | NumberDef | TextDef | CustomDef | PanelDef

const alertLimitSchema = z.object({
  enabled: z.boolean(),
  percent: z.int().min(ALERT_LIMIT_MIN).max(ALERT_LIMIT_MAX),
})
const monitorLimitsSchema: z.ZodType<AlertLimits> = z.object({
  disk: alertLimitSchema,
  mem: alertLimitSchema,
  cpu: alertLimitSchema,
})

/** Checks the type of an entry list while keeping the exact types of every entry. */
function defineSettings<const T extends readonly SettingDef[]>(defs: T): T {
  return defs
}

export const settingDefs = defineSettings([
  {
    key: 'theme',
    type: 'enum',
    category: 'general',
    titleKey: 'settings.appearance',
    keywords: ['theme', 'dark', 'light', 'dunkel', 'hell', 'farben'],
    options: themes,
    default: 'dark',
    optionKeyPrefix: 'theme',
    testId: 'settings-theme',
  },
  {
    key: 'language',
    type: 'enum',
    category: 'general',
    titleKey: 'settings.language',
    keywords: ['language', 'deutsch', 'english', 'locale'],
    options: languages,
    default: 'de',
    optionKeyPrefix: 'settings.languages',
    testId: 'settings-language',
  },
  {
    key: 'learnMode',
    type: 'boolean',
    category: 'general',
    titleKey: 'learn.setting',
    descriptionKey: 'learn.settingHint',
    keywords: ['learn', 'lernen', 'tour', 'anfänger', 'beginner'],
    default: false,
    testId: 'settings-learn-mode',
  },
  {
    key: 'runInTray',
    type: 'boolean',
    category: 'general',
    titleKey: 'settings.tray',
    descriptionKey: 'settings.trayHint',
    keywords: ['tray', 'menüleiste', 'menu bar', 'hintergrund', 'background', 'schließen', 'close'],
    default: true,
    testId: 'settings-tray',
  },
  {
    key: 'autostart',
    type: 'boolean',
    category: 'general',
    titleKey: 'settings.autostart',
    descriptionKey: 'settings.autostartHint',
    keywords: ['autostart', 'login', 'anmelden', 'startup'],
    default: false,
    when: { key: 'runInTray', equals: true },
    testId: 'settings-autostart',
  },
  {
    key: 'trimTrailingWhitespace',
    type: 'boolean',
    category: 'editor',
    titleKey: 'settings.trimTrailing',
    descriptionKey: 'settings.trimTrailingHint',
    keywords: ['whitespace', 'leerzeichen', 'newline', 'zeilenumbruch', 'lint'],
    default: true,
    testId: 'settings-trim',
  },
  {
    key: 'autoSave',
    type: 'enum',
    category: 'editor',
    titleKey: 'settings.autoSave',
    descriptionKey: 'settings.autoSaveHint',
    keywords: ['autosave', 'auto save', 'speichern', 'save', 'files.autoSave'],
    optionDescriptionPrefix: 'settings.autoSaveModeHint',
    options: autoSaveModes,
    default: 'off',
    optionKeyPrefix: 'settings.autoSaveMode',
    control: 'select',
    testId: 'settings-autosave',
  },
  {
    key: 'autoSaveDelayMs',
    type: 'number',
    category: 'editor',
    titleKey: 'settings.autoSaveDelay',
    descriptionKey: 'settings.autoSaveDelayHint',
    keywords: ['autosave', 'delay', 'verzögerung', 'pause', 'files.autoSaveDelay'],
    default: 1000,
    min: AUTO_SAVE_DELAY_MIN_MS,
    max: AUTO_SAVE_DELAY_MAX_MS,
    step: 100,
    unitKey: 'settings.unit.ms',
    when: { key: 'autoSave', equals: 'afterDelay', otherwise: 'dim' },
    testId: 'settings-autosave-delay',
  },
  {
    key: 'autoSaveWhenNoErrors',
    type: 'boolean',
    category: 'editor',
    titleKey: 'settings.autoSaveWhenNoErrors',
    descriptionKey: 'settings.autoSaveWhenNoErrorsHint',
    keywords: ['autosave', 'auto save', 'errors', 'fehler', 'files.autoSaveWhenNoErrors'],
    default: false,
    testId: 'settings-autosave-no-errors',
  },
  {
    key: 'renderDocBlocks',
    type: 'boolean',
    category: 'editor',
    titleKey: 'settings.renderDocs',
    descriptionKey: 'settings.renderDocsHint',
    keywords: ['docs', 'dokumentation', 'markdown', 'kommentar', 'comment'],
    default: true,
    testId: 'settings-render-docs',
  },
  {
    key: 'recordingRetentionDays',
    type: 'number',
    category: 'terminal',
    titleKey: 'settings.retention',
    descriptionKey: 'settings.retentionHint',
    keywords: ['recording', 'aufzeichnung', 'aufbewahren', 'löschen', 'retention'],
    default: 90,
    min: 1,
    max: 3650,
    unitKey: 'settings.unit.days',
    testId: 'settings-retention',
  },
  {
    key: 'runHistoryDays',
    type: 'number',
    category: 'terminal',
    titleKey: 'settings.historyDays',
    descriptionKey: 'settings.historyHint',
    keywords: ['history', 'verlauf', 'runs', 'läufe', 'aufbewahren', 'retention'],
    default: 90,
    min: 1,
    max: 3650,
    unitKey: 'settings.unit.days',
    testId: 'settings-history-days',
  },
  {
    key: 'monitorAlerts',
    type: 'boolean',
    category: 'monitor',
    titleKey: 'settings.monitorAlerts',
    descriptionKey: 'settings.monitorAlertsHint',
    keywords: ['alert', 'benachrichtigung', 'notification', 'disk', 'festplatte', 'warnung'],
    default: true,
    testId: 'settings-monitor-alerts',
  },
  {
    key: 'monitorLimits',
    type: 'custom',
    category: 'monitor',
    titleKey: 'settings.monitorLimits',
    keywords: ['grenze', 'limit', 'cpu', 'arbeitsspeicher', 'memory', 'ram', 'prozent', 'percent'],
    default: DEFAULT_ALERT_LIMITS,
    schema: monitorLimitsSchema,
    component: 'monitor-limits',
  },
  {
    key: 'gitAutoFetch',
    type: 'boolean',
    category: 'git',
    titleKey: 'settings.gitAutoFetch',
    descriptionKey: 'settings.gitAutoFetchHint',
    keywords: ['fetch', 'remote', 'abrufen', 'hintergrund'],
    default: true,
    testId: 'settings-git-auto-fetch',
  },
  {
    key: 'aiSearch',
    type: 'boolean',
    category: 'ai',
    titleKey: 'settings.aiSearch',
    descriptionKey: 'settings.aiSearchHint',
    keywords: ['ai', 'ki', 'modell', 'model', 'suche', 'search', 'embedding', 'download'],
    default: true,
    extra: 'ai-model',
    testId: 'settings-ai-search',
  },
  {
    key: 'ansibleBinDir',
    type: 'path',
    category: 'ansible',
    titleKey: 'settings.ansiblePath',
    descriptionKey: 'settings.ansiblePathHint',
    keywords: ['venv', 'pipx', 'bin', 'pfad', 'path', 'ansible-playbook'],
    optional: true,
    ownReset: true,
    component: 'ansible-path',
  },
  {
    key: 'environment',
    type: 'panel',
    category: 'ansible',
    titleKey: 'environment.title',
    keywords: [
      'umgebung',
      'environment',
      'ansible',
      'python',
      'version',
      'installieren',
      'install',
    ],
    component: 'environment',
  },
  {
    key: 'builderPaletteWidth',
    type: 'number',
    category: 'general',
    titleKey: 'builder.tab.palette',
    hidden: true,
    default: BUILDER_PALETTE_WIDTH_DEFAULT,
    min: PANEL_WIDTH_MIN,
    max: PANEL_WIDTH_MAX,
  },
  {
    key: 'builderPropertiesWidth',
    type: 'number',
    category: 'general',
    titleKey: 'builder.tab.form',
    hidden: true,
    default: BUILDER_PROPERTIES_WIDTH_DEFAULT,
    min: PANEL_WIDTH_MIN,
    max: PANEL_WIDTH_MAX,
  },
  {
    key: 'explorerWidth',
    type: 'number',
    category: 'general',
    titleKey: 'explorer.resize',
    hidden: true,
    default: EXPLORER_WIDTH_DEFAULT,
    min: EXPLORER_WIDTH_MIN,
    max: EXPLORER_WIDTH_MAX,
  },
] as const satisfies readonly SettingDef[])

export type SettingEntry = (typeof settingDefs)[number]

type ValueOf<D> = D extends { type: 'boolean' }
  ? boolean
  : D extends { type: 'enum'; options: infer O extends readonly string[] }
    ? O[number]
    : D extends { type: 'number' }
      ? number
      : D extends { type: 'text' | 'path' }
        ? string
        : D extends { type: 'custom'; schema: infer S extends z.ZodType }
          ? z.infer<S>
          : never

type ValueDef = Exclude<SettingEntry, { type: 'panel' }>
type OptionalDef = Extract<ValueDef, { optional: true }>
type RequiredDef = Exclude<ValueDef, { optional: true }>

/** The settings and their values (what the view and the app read). */
export type SettingsValues = { [D in RequiredDef as D['key']]: ValueOf<D> } & {
  [D in OptionalDef as D['key']]?: ValueOf<D>
}

/** A change: any of the settings; a text setting is removed with `null`. */
export type SettingsPatch = {
  [D in RequiredDef as D['key']]?: ValueOf<D>
} & { [D in OptionalDef as D['key']]?: ValueOf<D> | null }

export type SettingKey = keyof SettingsValues

/** The entries that hold a value (not the panels). */
export const valueDefs = settingDefs.filter(
  (def): def is Extract<SettingEntry, { type: Exclude<SettingDef['type'], 'panel'> }> =>
    def.type !== 'panel',
) as readonly SettingDef[] as readonly Exclude<SettingDef, PanelDef>[]

function checkOf(def: Exclude<SettingDef, PanelDef>): z.ZodType {
  switch (def.type) {
    case 'boolean':
      return z.boolean()
    case 'enum':
      return z.enum(def.options as [string, ...string[]])
    case 'number':
      return z.int().min(def.min).max(def.max)
    case 'text':
    case 'path':
      return z.string().min(1).max(4096)
    case 'custom':
      return def.schema
  }
}

/** The fields of the saved file: a missing or new setting gets its default. */
export function storedShape(): Record<string, z.ZodType> {
  const shape: Record<string, z.ZodType> = {}
  for (const def of valueDefs) {
    const check = checkOf(def)
    shape[def.key] = 'optional' in def ? check.optional() : check.default(def.default as never)
  }
  return shape
}

/** The fields of a change: every one may be left out; a text setting may be removed with null. */
export function patchShape(): Record<string, z.ZodType> {
  const shape: Record<string, z.ZodType> = {}
  for (const def of valueDefs) {
    const check = checkOf(def)
    shape[def.key] = 'optional' in def ? check.nullable().optional() : check.optional()
  }
  return shape
}

/** The value a setting has when nothing was chosen; undefined for a text setting without default. */
export function defaultOf(key: string): unknown {
  const def = valueDefs.find((entry) => entry.key === key)
  return def && 'default' in def ? def.default : undefined
}

export function defaultSettingValues(): Record<string, unknown> {
  const values: Record<string, unknown> = {}
  for (const def of valueDefs) if ('default' in def) values[def.key] = def.default
  return values
}
