# Entscheidungen

| Thema | Entscheidung |
| --- | --- |
| Name | Playwerk. „Ansible“ nicht im Produktnamen, da Marke von Red Hat |
| Logo | „Herkunftspfad“: Quelle → ein Server mit roter Status-LED. Schriftzug „playwerk.“ in Space Grotesk. Dateien in `assets/logo/` |
| Farben | Türkis #3FB8AF · Türkis dunkel #2A8A83 · Signalrot #EF4B4B · Nacht #0F1115 |
| Lizenz & Geschäftsmodell | Apache-2.0 für den Kern, Open Core: Firmen-Features (Team, SSO, zentrale Audit-Logs, Support) später als bezahltes Modul; Beiträge mit DCO; Ansible wird nicht mitgeliefert |
| Plattformen | Linux, macOS, Windows (WSL2). Keine iPad-/Mobil-Version |
| UI-Stack | electron-vite + React + TypeScript; shadcn/ui (Radix + Tailwind); Zustand für den App-Zustand |
| Paket-Abhängigkeiten | `dependencies` nur für Pakete, die der Hauptprozess zur Laufzeit lädt; alles für den Renderer ist `devDependencies`, weil Vite es bündelt. Sonst landet es doppelt im App-Paket |
| Sprache der Oberfläche | Übersetzbar mit i18next (react-i18next) von Anfang an; Deutsch ist Standard und Rückfallsprache, Englisch folgt. Keine festen Texte in Komponenten |
| Sicherheit Electron | `contextIsolation` an, `nodeIntegration` aus; Renderer greift nur über Preload-Funktionen zu |
| IPC | Ein Vertrag in `src/shared/ipc/contract.ts` (zod-Schema pro Eingabe, Rückgabetyp). Der Hauptprozess muss jeden Eintrag implementieren, prüft jede Eingabe und nimmt nur Aufrufe der eigenen Seite an. Antworten sind immer `{ ok, value }` oder `{ ok: false, error: { code, message } }`; die Oberfläche übersetzt anhand von `code`. Ströme laufen über einen eigenen `MessagePort` und sind abbrechbar |
| Content-Security-Policy | Als `<meta>` beim Build eingefügt (`config/csp.ts`). Im Build nur eigene Dateien, kein `unsafe-inline`, kein `eval`; Ausnahmen nur mit Begründung im Code. Im Dev-Modus zusätzlich Inline-Skripte/-Styles und WebSocket für Vite |
| Berechtigungen und Navigation | Alle Berechtigungsanfragen (Kamera, Benachrichtigungen …) abgelehnt; spätere Features schalten einzelne gezielt frei. Keine Navigation weg von der App, keine neuen Fenster; https-Links öffnen im System-Browser |
| Logs | Werte, die als geheim registriert sind, werden in jeder Logzeile durch `$REDACTED$` ersetzt (gleicher Platzhalter wie ansible-core 2.22) |
| Variablen-Auflösung | Beides: statische Analyse (Zeilen, Herkunft) und live über Ansible (exakte Werte) |
| Baukasten | Bidirektional; YAML bleibt die Quelle, Kommentare und Reihenfolge bleiben erhalten (`yaml` von eemeli) |
| Beschreibungen | Eine pro Variable; Role-Variablen in `meta/argument_specs.yml`, Inventar-Variablen in `docs/variables.yml` |
| Markdown im YAML | `#\|`-Kommentare, gerendert wie Xcode-Doku, Ansible ignoriert sie |
| Projektumfang | Lokale Ordner, Collections, Git; AWX/Semaphore später |
| Auslastung | Momentwert plus 24-h-Verlauf; Messung alle 5 Min. (288 Werte pro Server), lokal in SQLite |
| Hintergrund (Tray) | App läuft nach dem Schließen als Tray-Symbol weiter: Messung, Drift-Check, Benachrichtigungen. Fenster wird ganz geschlossen; Autostart und Tray-Modus abschaltbar |
| Molecule | Optional: nur aktiv, wenn Docker gefunden wird |
| KI-Suche | bekko-embedding a8m über Transformers.js, Standard an, Download beim ersten Start (ca. 125 MB) |
| KI-Assistent | Optional, aus: Qwen3.5 0.8B (Q4) oder eigener Ollama-/API-Endpunkt |
| RAM-Budget | Höchstens 1 GB; KI in eigenem Prozess, nie zwei Modelle gleichzeitig, Entladen bei Leerlauf |
| Terminal | zsh pro Server per SSH; Trennen pro Server und global; Aufzeichnung lokal, nie im Repo (bei Produktion an) |
| Sicherheit | Farbige Umgebungen, Bestätigung durch Eintippen, Secret-Scanner mit Git-Hook |
| Ansible-Brücke | Alle Werkzeug-Aufrufe laufen über die Schnittstelle `Controller` (`src/main/bridge/`): `spawn` ohne Shell, Argumente als Array, eigene Prozessgruppe, Abbruch trifft den ganzen Prozessbaum (SIGTERM, nach 3 s SIGKILL). PATH kommt aus der Login-Shell (`$SHELL -ilc env`, 5 s Limit; sonst Homebrew-, `/usr/local`- und `~/.local/bin`-Ordner als Rückfall). Ausgabe über das mitgelieferte Callback-Plugin `playwerk` als NDJSON mit Protokollversion (`src/shared/bridge/events.ts`). Mindestversion ansible-core: 2.17 (`MIN_ANSIBLE_CORE`) |
| Ansible installieren | Modal in der App (`install-dialog`), Plan und Befehle fest im Hauptprozess (`src/main/bridge/installer.ts`); der Renderer wählt nur eine Methode per Name. macOS: Homebrew (`brew install ansible ansible-lint`, kein Passwort). Sonst eigenes venv in `userData/ansible-venv` mit `ansible-core>=2.17` (Python ab 3.10 mit venv). Linux ohne passendes Python: Voraussetzungen über die Paketverwaltung per `pkexec`, also **der Passwortdialog kommt vom System, Playwerk sieht kein Passwort**; Ansible selbst kommt nie aus Distributionspaketen (oft älter als 2.17). Ohne Weg zeigt das Modal den Befehl zum Kopieren. Homebrew wird nie automatisch installiert. Windows folgt mit WSL2 (M1-15) |
| Projekt und Einstellungen | Das Projekt ist ein Ordner; `playwerk.yml` im Wurzelordner ist optional (`version: 1`, `inventory`, `vault_ids`; Pfade nur innerhalb des Projekts; ungültige Datei ergibt eine verständliche Meldung, das Projekt öffnet trotzdem). Persönliche Einstellungen (Theme, Sprache, Ansible-Ordner, zuletzt geöffnete Projekte, Fenstergröße) liegen als `settings.json` mit Schema-Version in `userData`; eine unlesbare Datei bleibt als `.broken` erhalten. Der Hauptprozess ist die Wahrheit für das offene Projekt, das Fenster fragt bei jedem Laden. Der Renderer darf nur einen vorhandenen Ordner öffnen, Pfade kommen per Dialog, Drag & Drop (`webUtils.getPathForFile`) oder aus der Liste |
| Dateibaum und Git | Der Baum liest nur den Ordner, der aufgeklappt wird (ein `readdir`), nicht das ganze Projekt; `.git`, `node_modules` und `.venv` werden weder gezeigt noch beobachtet. Beobachtung mit chokidar v4 im Hauptprozess, entprellt (250 ms); von `.git` zählen nur `HEAD`, `index` und `refs`. Git über den Controller: `git --no-optional-locks status --porcelain=v2 -z --branch --ignored`, damit ein `git commit` des Nutzers nie am Index-Lock scheitert; Pfade werden relativ zum Projektordner gemacht, auch wenn das Projekt ein Unterordner eines Repos ist. Kein Git oder kein Repo ergibt `isRepo: false`, nie eine Fehlermeldung. Das Fenster gibt nur Pfade relativ zum Projekt weiter; der Hauptprozess prüft jeden (kein `..`, kein Verlassen über Symlinks, `.git` und der Projektordner sind geschützt). Löschen geht nur in den Papierkorb (`shell.trashItem`) |
