# UI-Begriffe: Namen der Fensterbereiche

Feste Namen für die Flächen des Playwerk-Fensters. Sie gelten für Issues, Bug-Reports,
Feature-Wünsche, Pläne und Commit-Nachrichten.

```
┌──────────────────────────────────────────────────────────────────────┐
│ A  Kopfleiste                                                        │
├────┬──────────────┬──────────────────────────────────────────────────┤
│    │              │ D1 Tab-Leiste                                    │
│ B  │ C            ├────────────────────────────────┬─────────────────┤
│    │              │ D2 Hinweisleiste               │                 │
│ N  │ Datei-       ├────────────────────────────────┤ D4 Seitenpanel  │
│ a  │ explorer     │                                │ (Lint, Vorschau,│
│ v  │              │ D3 Editorfläche                │  Jinja,         │
│ i  │              │                                │  KI-Suche)      │
│    │              │        D  Arbeitsbereich       │                 │
│    │              ├────────────────────────────────┴─────────────────┤
│    │              │ E  Statusleiste                                  │
└────┴──────────────┴──────────────────────────────────────────────────┘
  F Lernhilfe, G Umgebungsrahmen, H Befehlspalette liegen darüber.
```

Die Skizze zeigt den Bereich Editor, weil er die meisten Teilflächen hat.

## Glossar

| | Name | auch | Inhalt | Code |
|---|---|---|---|---|
| A | **Kopfleiste** | Header | Logo, Projekt und offene Datei, Auswahl des Ziel-Servers, Knöpfe Check und Run, Laufanzeige | `components/layout/app-header.tsx` (`AppHeader`) |
| B | **Navigationsleiste** | Sidebar, Icon-Leiste | Schmale Icon-Spalte links: oben die Bereiche, unten Einstellungen und Hell/Dunkel | `components/layout/sidebar.tsx` (`Sidebar`) |
| C | **Dateiexplorer** | Explorer, Dateibaum | Dateibaum des Projekts mit Git-Markierungen und Kontextmenü; nur mit offenem Projekt, nicht in den Einstellungen | `components/explorer/explorer-panel.tsx` (`ExplorerPanel`) |
| D | **Arbeitsbereich** | Content, Hauptbereich | Alles rechts vom Dateiexplorer über der Statusleiste; zeigt den gewählten Bereich | `App.tsx` (`<main>`, `CurrentView`) |
| D1 | **Tab-Leiste** | | Die offenen Dateien als Tabs (Editor) | `components/editor/editor-view.tsx` (`TabBar`) |
| D2 | **Hinweisleiste** | Banner | Hinweise zur Datei, z. B. „außerhalb geändert“ (Editor) | `components/editor/editor-view.tsx` (`ExternalBanner`) |
| D3 | **Editorfläche** | | Der Code-Editor (Monaco); im Split daneben der Baukasten | `components/editor/monaco-host.tsx` |
| D4 | **Seitenpanel** | | Rechts im Editor, mit den Reitern Lint, Vorschau, Jinja, KI-Suche | `components/editor/side-panel.tsx` (`EditorSidePanel`) |
| E | **Statusleiste** | Statusbar | Unterste Zeile: Git-Branch, Vault-Status, SSH-Verbindungen, Sprachserver | `components/layout/status-bar.tsx` (`StatusBar`) |
| F | **Lernhilfe** | Learn-Dock | Knopf unten rechts im Lernmodus: Touren und Glossar | `learn/learn-dock.tsx` (`LearnDock`) |
| G | **Umgebungsrahmen** | Environment-Frame | Farbiger Rahmen ums ganze Fenster, solange auf geschützte Server gezielt wird | `components/environments/environment-frame.tsx` |
| H | **Befehlspalette** | Command Palette | Suchfeld per Tastenkürzel, mittig über dem Fenster | `components/palette/command-palette.tsx` |

Pfade relativ zu `src/renderer/src/`.

## Abgrenzungen

- **Navigationsleiste, nicht „Seitenleiste“.** „Seitenleiste“ liegt zu nah am
  **Seitenpanel** (rechts im Editor, so heißt es schon in der Oberfläche).
- **Bereich** heißt, was man in der Navigationsleiste wählt: Projekt, Editor, Git,
  Inventar, Variablen, Module, Baukasten, Testen & Ausführen, Terminal, Vault,
  Einstellungen. Der **Arbeitsbereich** ist die Fläche, in der er angezeigt wird.
- **Tabs** sind die offenen Dateien in der Tab-Leiste; **Reiter** sind die Teile des
  Seitenpanels (Lint, Vorschau, Jinja, KI-Suche).

## Beispiele

- Bug: Im Bereich Editor springt die Tab-Leiste nach links, wenn ich im Dateiexplorer eine zweite Datei öffne.
- Bug: Im Seitenpanel, Reiter Lint, bleibt die Liste leer, obwohl die Editorfläche Fehler markiert.
- Feature: In der Statusleiste anzeigen, auf welche Umgebung die Kopfleiste gerade zielt.

Ein Schaubild mit farbig markierten Flächen gibt es als Artifact:
<https://claude.ai/artifact/GKkgUQzLjE6fcWotfxjZMc> (privat, nur für den Besitzer sichtbar, solange es nicht geteilt ist).
