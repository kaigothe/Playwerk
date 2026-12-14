import type { ComponentType } from 'react'
import { AiModel, AnsiblePath, EnvironmentPanel, MonitorLimits, type CustomProps } from './custom'

/** The components entries can name (`component` replaces the control, `extra` goes below it). */
export const customComponents: Record<string, ComponentType<CustomProps>> = {
  'monitor-limits': MonitorLimits,
  'ansible-path': AnsiblePath,
  environment: EnvironmentPanel,
  'ai-model': AiModel,
}
