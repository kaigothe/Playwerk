import { useTranslation } from 'react-i18next'

/**
 * `t` for keys that come from data (the registry names its texts), so they cannot be checked
 * against the language files by the type system; a test checks every key of the registry instead.
 */
export function useText(): (key: string, options?: Record<string, unknown>) => string {
  const { t } = useTranslation()
  return t as unknown as (key: string, options?: Record<string, unknown>) => string
}
