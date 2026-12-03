import 'i18next'
import type { defaultNS, resources } from './index'

// Makes translation keys type-checked: t('app.tagline') compiles, t('app.typo') does not.
declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: typeof defaultNS
    resources: (typeof resources)['de']
  }
}
