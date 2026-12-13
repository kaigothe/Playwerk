# Playwerk – Hinweise für Claude Code

Electron-App (electron-vite, React, TypeScript). Oberfläche unter `src/renderer/src/`.
Doku-Übersicht: [docs/README.md](docs/README.md), Architektur: [docs/dev/architecture.md](docs/dev/architecture.md).

## Begriffe für die Fensterbereiche

Bugs und Features beschreiben wir mit festen Namen für die Flächen des Fensters:
**[docs/dev/ui-begriffe.md](docs/dev/ui-begriffe.md)** ist maßgeblich.

- Kopfleiste (`AppHeader`), Navigationsleiste (`Sidebar`), Dateiexplorer (`ExplorerPanel`),
  Arbeitsbereich (`<main>`) mit Tab-Leiste, Hinweisleiste, Editorfläche und Seitenpanel
  (`EditorSidePanel`), Statusleiste (`StatusBar`).
- Links heißt es **Navigationsleiste**, nicht „Seitenleiste“: Das verwechselt man sonst mit dem
  **Seitenpanel** rechts im Editor.
- Beschreibungen des Users über dieses Glossar den Komponenten zuordnen. In Plänen, Issues und
  Commits dieselben Begriffe verwenden.

## Befehle

- `npm run dev`: App starten
- `npm run typecheck`, `npm run lint`, `npm run format:check`
- `npm test` (Vitest), `npm run test:e2e` (Playwright, baut vorher)
