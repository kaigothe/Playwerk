import type { Plugin } from 'vite'

/*
 * Content-Security-Policy of the renderer, injected into index.html as a <meta> tag
 * (the built app loads from file://, where response headers cannot be set).
 *
 * Production allows only the app's own files. Exceptions, each with its reason:
 * - img-src data: Vite inlines small images as data URLs.
 * No 'unsafe-inline' for style elements: React and Radix set styles through the CSSOM
 * (element.style), which CSP does not block. Never set a `style` attribute as a string.
 * - style-src-attr 'unsafe-inline': Monaco (the editor) draws its lines, selections and line
 *   numbers as HTML strings with style="left:12px;width:30px" attributes and cannot work
 *   without it. This is the narrowest exception that works: it allows style *attributes* only.
 *   Style elements (style-src-elem, so injected <style> blocks) stay limited to the app's own
 *   files; scripts, images and fonts are unaffected, so a style attribute cannot load or run
 *   anything from outside.
 * - style-src hash of the empty string: Monaco creates empty <style> elements and fills them
 *   through the CSSOM (insertRule); Chromium blocks even an empty one without a source that
 *   matches. The hash of "" allows exactly the empty element and nothing with content, so an
 *   injected <style> block stays blocked. Where Monaco writes CSS as text, the app redirects it
 *   to the CSSOM (src/renderer/src/editor/style-shim.ts).
 */

/** SHA-256 of the empty string, base64: the one inline <style> content that is allowed. */
export const EMPTY_STYLE_HASH = "'sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU='"

type Directives = Record<string, string[]>

const production: Directives = {
  'default-src': ["'none'"],
  'script-src': ["'self'"],
  'style-src': ["'self'", EMPTY_STYLE_HASH],
  'style-src-attr': ["'unsafe-inline'"],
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
