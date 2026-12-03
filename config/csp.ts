import type { Plugin } from 'vite'

/*
 * Content-Security-Policy of the renderer, injected into index.html as a <meta> tag
 * (the built app loads from file://, where response headers cannot be set).
 *
 * Production allows only the app's own files. Exceptions, each with its reason:
 * - img-src data: Vite inlines small images as data URLs.
 * No 'unsafe-inline' for styles: React and Radix set styles through the CSSOM
 * (element.style), which CSP does not block. Never set a `style` attribute as a string.
 * Monaco (M1-07) will need worker-src additions; add them there, with a reason.
 */

type Directives = Record<string, string[]>

const production: Directives = {
  'default-src': ["'none'"],
  'script-src': ["'self'"],
  'style-src': ["'self'"],
  'img-src': ["'self'", 'data:'],
  'font-src': ["'self'"],
  'connect-src': ["'self'"],
  'base-uri': ["'none'"],
  'form-action': ["'none'"],
  'object-src': ["'none'"],
}

/**
 * Development only: Vite's React refresh preamble is an inline script, Vite injects CSS as
 * <style> tags, and HMR uses a WebSocket.
 */
const development: Directives = {
  ...production,
  'script-src': ["'self'", "'unsafe-inline'"],
  'style-src': ["'self'", "'unsafe-inline'"],
  'connect-src': ["'self'", 'ws://localhost:*', 'http://localhost:*'],
}

export function contentSecurityPolicy(mode: 'production' | 'development'): string {
  const directives = mode === 'development' ? development : production
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.join(' ')}`)
    .join('; ')
}

/** Vite plugin that adds the CSP <meta> tag to index.html. */
export function cspPlugin(): Plugin {
  let mode: 'production' | 'development' = 'production'
  return {
    name: 'playwerk-csp',
    configResolved(config) {
      mode = config.command === 'serve' ? 'development' : 'production'
    },
    transformIndexHtml() {
      return [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: contentSecurityPolicy(mode) },
          injectTo: 'head-prepend',
        },
      ]
    },
  }
}
