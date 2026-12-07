import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { cspPlugin } from './config/csp'

const sharedAlias = {
  '@shared': resolve(__dirname, 'src/shared'),
}

export default defineConfig({
  main: {
    resolve: {
      alias: {
        ...sharedAlias,
        '@main': resolve(__dirname, 'src/main'),
      },
    },
    build: {
      rolldownOptions: {
        // Entries: the app, the command line (`playwerk scan`, run by the Git hook), and the AI process.
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          cli: resolve(__dirname, 'src/main/cli.ts'),
          // The process that runs the AI model (a utility process, see src/main/ai/).
          'ai-worker': resolve(__dirname, 'src/main/ai/worker.ts'),
        },
      },
    },
  },
  preload: {
    resolve: { alias: sharedAlias },
    build: {
      // A sandboxed preload can only require 'electron': bundle everything else (e.g. zod).
      externalizeDeps: false,
      rolldownOptions: {
        // Sandboxed preload scripts cannot be ES modules.
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    resolve: {
      alias: {
        ...sharedAlias,
        '@renderer': resolve(__dirname, 'src/renderer/src'),
        '@assets': resolve(__dirname, 'assets'),
        // Monaco's package exports cannot reach its CSS files; this points at its sources.
        'monaco-esm': resolve(__dirname, 'node_modules/monaco-editor/esm/vs'),
      },
    },
    plugins: [react(), tailwindcss(), cspPlugin()],
    build: {
      minify: true,
      // The CSP allows fonts only from 'self' (font-src), so small font files must not be
      // inlined as data: URIs. Everything else keeps Vite's default.
      assetsInlineLimit: (file) => (/\.woff2?$/.test(file) ? false : undefined),
    },
  },
})
