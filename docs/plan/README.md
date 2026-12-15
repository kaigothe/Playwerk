# Playwerk – Umsetzungsplan

Stand: 2026-12-03 · Grundlage: [ROADMAP.md](../ROADMAP.md) und [DECISIONS.md](../DECISIONS.md)

Dieser Plan zerlegt die Roadmap in Meilensteine und Aufgaben, die Claude Code nacheinander abarbeitet. Jede Phase der Roadmap ist ein Meilenstein.

| Meilenstein | Datei | Aufgaben |
| --- | --- | --- |
| M1 · v0.1 Arbeitsfähig | [M1-v0.1-arbeitsfaehig.md](M1-v0.1-arbeitsfaehig.md) | 16 |
| M2 · v0.2 Woher kommt was | [M2-v0.2-woher-kommt-was.md](M2-v0.2-woher-kommt-was.md) | 11 |
| M3 · v0.3 Am Server | [M3-v0.3-am-server.md](M3-v0.3-am-server.md) | 14 |
| M4 · v0.4 Klicken statt tippen | [M4-v0.4-klicken-statt-tippen.md](M4-v0.4-klicken-statt-tippen.md) | 9 |
| M5 · v1.0 Open-Source-Release | [M5-v1.0-open-source-release.md](M5-v1.0-open-source-release.md) | 10 |
| M6 · v1.0 Git-Ansicht | [M6-v1.0-git-ansicht.md](M6-v1.0-git-ansicht.md) | 12 |
| M7 · Vault-Ansicht (vor v1.0, Umfang offen) | [M7-vault-ansicht.md](M7-vault-ansicht.md) | 4 |
| M8 · Bugs und Verbesserungen (umgesetzt, Prüfung offen) | [M8-bugs-und-verbesserungen.md](M8-bugs-und-verbesserungen.md) | 11 |
| M9 · Projektweit umbenennen (M9-01 umgesetzt, Rest offen) | [M9-umbenennen.md](M9-umbenennen.md) | 4 |

## Aufbau einer Aufgabe

```markdown
### M1-07 · Titel
Status: offen · Aufwand: M · Braucht: M1-03, M1-06

Was die Aufgabe liefert und warum.

**Technische Voraussetzungen** – Bibliotheken, Werkzeuge, Plattform-Eigenheiten
**Unteraufgaben** – optional, als Checkliste mit IDs (M1-07.1, M1-07.2 …)
**Abnahme** – Tests und Prüfungen; erst wenn alle erfüllt sind, ist die Aufgabe fertig
```

- **Status:** `offen` → `in Arbeit` → `fertig`. Bei Blockade: `blockiert (Grund)`.
- **Aufwand:** S = Tage, M = 1–3 Wochen, L = mehr als 3 Wochen (wie in der Roadmap).
- **Braucht:** Aufgaben, die vorher `fertig` sein müssen. Abhängigkeiten über Meilensteine hinweg sind möglich.
- **Spike:** Eine Unteraufgabe mit „Spike“ ist ein kurzer Versuch, der eine offene technische Frage klärt. Das Ergebnis wird als Zeile in [DECISIONS.md](../DECISIONS.md) festgehalten, bevor der Rest der Aufgabe beginnt.

## Definition of Done (gilt für jede Aufgabe)

Eine Aufgabe ist erst fertig, wenn ihre Umsetzung getestet ist:

1. Alle Punkte unter **Abnahme** sind erfüllt.
2. Logik im Hauptprozess hat **Unit-Tests** (Vitest). Sichtbare Abläufe haben einen **E2E-Test** (Playwright mit Electron).
3. `npm run typecheck`, `npm run lint` und `npm test` laufen ohne Fehler, lokal und in der CI.
4. Punkte mit **(manuell)** prüft Kai in der laufenden App. Claude Code nennt diese Punkte am Ende der Aufgabe und setzt den Status erst nach Bestätigung auf `fertig`.
5. Neue Entscheidungen stehen in DECISIONS.md, und die Checkboxen in diesem Plan sind aktualisiert.

## Arbeitsweise für Claude Code

1. **Nächste Aufgabe wählen:** die erste Aufgabe mit Status `offen`, deren „Braucht“-Aufgaben alle `fertig` sind. Innerhalb eines Meilensteins gilt die Reihenfolge in der Datei.
2. **Branch:** `task/<ID>-<kurzname>`, z. B. `task/M1-04-ansible-bridge`. Nie direkt auf `main` arbeiten.
3. **Offene Entscheidungen zuerst:** Steht die Aufgabe unten bei „Offene Entscheidungen“, wird Kai gefragt, bevor Code entsteht.
4. **Tests schreiben,** während die Aufgabe umgesetzt wird, nicht erst danach.
5. **Abschluss:** Status und Checkboxen im Plan aktualisieren, die manuellen Prüfpunkte nennen, Commit (Conventional Commits, z. B. `feat(inventory): …`), Pull Request mit der Aufgaben-ID im Titel.
6. **Scope halten:** Was nicht in der Aufgabe steht, kommt als Notiz unter „Nachträge“ am Ende der Meilenstein-Datei und wird nicht nebenbei gebaut.

## Grundregeln für den Code

Diese Regeln folgen aus Roadmap und Entscheidungen und gelten in jeder Aufgabe:

- **Ansible rechnet, Playwerk zeigt an.** Variablen-Werte, Checks und Runs kommen von ansible-core. Eigene Berechnungen (statische Analyse) werden gegen Ansible getestet.
- **Das Repo ist die einzige Wahrheit.** Projektbezogenes landet im Repo (YAML und `.playwerk/project.json`). In den App-Daten liegen nur Caches, Verläufe, Aufzeichnungen und persönliche Einstellungen.
- **Electron-Sicherheit:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`. Der Renderer erreicht den Hauptprozess nur über typisierte Preload-Funktionen, und jede IPC-Eingabe wird im Hauptprozess geprüft.
- **Alle externen Prozesse laufen über die Ansible-Brücke (M1-04).** Kein verstreutes `child_process.spawn`.
- **Keine Secrets in Logs,** Fehlermeldungen, Verläufen oder Crash-Reports. Vault-Passwörter verlassen den Hauptprozess nie im Klartext.
- **Offline-fähig:** keine CDN-Ladungen (auch nicht für Monaco). Netzwerk nur für SSH zu Servern und den einmaligen KI-Modell-Download.
- **RAM-Budget 1,5 GB (von Kai am 2026-12-03 von 1 GB angehoben)** inklusive KI. Wird ab M1-02 automatisch gemessen.

## Entwicklungsumgebung

Auf Kais Rechner geprüft (2026-12-03, macOS arm64):

| Werkzeug | Vorhanden | Gebraucht für |
| --- | --- | --- |
| Node.js 24, npm 11 | ja | alles |
| git 2.39, gh | ja | Git-Status, PRs |
| ansible-core 2.21 (Homebrew, Python 3.15) | ja | Brücke, Tests |
| ansible-lint | **fehlt** → `brew install ansible-lint` oder `pipx install ansible-lint` | M1-13 |
| Docker (OrbStack, Colima oder Docker Desktop) | **fehlt** | SSH-Testserver ab M1-12 |
| Windows-Rechner oder Windows-VM mit WSL2 | unklar | M1-15 |

Die meisten Ansible-Tests laufen mit `ansible_connection=local` und brauchen keinen Server. Nur Tests mit echtem SSH (Verbindungstest, Terminal, Systeminfo) brauchen die Docker-Testserver aus M1-02.

## Abhängigkeiten zwischen den Meilensteinen

Die wichtigsten Verbindungen (vollständig in den Meilenstein-Dateien):

```mermaid
flowchart LR
  subgraph M1["M1 · v0.1"]
    F["Fundament<br/>M1-01…05"] --> BR["Ansible-Brücke<br/>M1-04"]
    F --> ED["Editor<br/>M1-07/08"]
    BR --> INV["Inventar<br/>M1-10…12"]
    BR --> RUN["Testen & Ausführen<br/>M1-13/14"]
  end
  subgraph M2["M2 · v0.2"]
    PM["Projekt-Modell<br/>M2-01/02"] --> HX["Host-Explorer<br/>M2-03/04"]
    PM --> VB["Variablen-Bibliothek<br/>M2-06"]
    ENV["Umgebungen<br/>M2-07/08"]
  end
  subgraph M3["M3 · v0.3"]
    SSH["SSH-Schicht<br/>M3-01"] --> TERM["Terminal<br/>M3-02/03"]
    SSH --> SYS["Systeminfo + Auslastung<br/>M3-06/07"]
    MOD["Modul-Explorer<br/>M3-08…10"]
    TPL["Template/Jinja<br/>M3-11/12"]
  end
  subgraph M4["M4 · v0.4"]
    BK["Baukasten<br/>M4-01…04"]
    DR["Verlauf + Drift<br/>M4-05…07"]
  end
  subgraph M5["M5 · v1.0"]
    REL["Release<br/>M5-06…10"]
  end
  subgraph M6["M6 · v1.0"]
    GIT["Git-Ansicht<br/>M6-01…12"]
  end
  ED --> PM
  INV --> PM
  RUN --> ENV
  INV --> SSH
  HX --> TPL
  HX --> SYS
  PM --> BK
  MOD --> BK
  RUN --> DR
  VB --> M5
  BK --> M5
  F --> GIT
  GIT --> REL
```

## Feature-Liste → Aufgaben

Jedes Feature aus der Roadmap ist mindestens einer Aufgabe zugeordnet:

| Feature (Roadmap) | Aufgaben |
| --- | --- |
| Editor mit Hover (Monaco + Language Server) | M1-07, M1-08 |
| Projekt-Explorer + Git-Status | M1-06 |
| Inventar-Manager: Server anlegen, Verbindung testen, Gruppen | M1-10, M1-11, M1-12 |
| Vault entsperren (Schlüsselbund) | M1-09 |
| Testen & Ausführen: lint, Syntax, --check --diff, Run, Log | M1-13, M1-14 |
| Host-Explorer statisch | M2-01, M2-02, M2-03 |
| Host-Explorer live | M2-04 |
| Markdown-Kommentare `#\|` | M2-05 |
| Variablen-Bibliothek + Beschreibungen | M2-06 |
| Farbige Umgebungen + Run-Bestätigung | M2-07, M2-08 |
| Secret-Scanner + Git-Hook | M2-09, M2-10 |
| Terminal pro Server + Aufzeichnung | M3-01, M3-02, M3-03 |
| Systeminfo & Auslastung (24 h) | M3-04, M3-05, M3-06, M3-07 |
| Modul-Explorer: Stichwortsuche | M3-08 |
| Modul-Explorer: KI-Suche | M3-09, M3-10 |
| Template-Vorschau | M3-11 |
| Jinja-Spielwiese | M3-12 |
| Befehlspalette | M3-13 |
| Baukasten, bidirektional | M4-01, M4-02, M4-03 |
| Eigene Snippets | M4-04 |
| Run-Verlauf | M4-05 |
| Drift-Erkennung + Host-Vergleich | M4-06, M4-07 |
| Aufräum-Report | M5-01 |
| Doku-Export | M5-02 |
| Role-Assistent | M5-03 |
| Lernmodus | M5-04 |
| KI-Assistent | M5-05 |
| *(neu)* Fundament, Tests, CI | M1-01 … M1-05 |
| *(neu)* Windows/WSL2 früh prüfen | M1-15 |
| *(neu)* Release, Signatur, Updates | M5-06 … M5-10 |
| *(neu)* Git-Ansicht mit Einrichten-Assistent | M6-01 … M6-12 |

## Offene Entscheidungen

Diese Fragen klärt Kai, bevor die genannte Aufgabe beginnt. Die Empfehlung ist ein Vorschlag.

| # | Frage | Vor Aufgabe | Empfehlung |
| --- | --- | --- | --- |
| 1 | ~~Sprache der Oberfläche~~ | M1-01 | **Entschieden:** übersetzbar mit i18next, Deutsch zuerst |
| 2 | Name und Format der Projekt-Konfiguration im Repo | M1-05 | `.playwerk/project.json` im Projekt-Wurzelordner (entschieden) |
| 3 | Anbindung des Language Servers an Monaco | M1-08 | Spike entscheidet; Favorit: eigener schlanker LSP-Client |
| 4 | ~~Übergabe des Vault-Passworts an Ansible~~ | M1-09 | **Entschieden:** Vault-Client-Skript (`--vault-id <id>@<skript>`), das das Passwort über einen Unix-Socket im 0700-Ordner vom Hauptprozess holt. Keine Datei, kein Argument, keine Umgebungsvariable mit dem Passwort |
| 5 | ~~INI-Inventare in v0.1 nur lesen oder auch bearbeiten?~~ | M1-11 | **Entschieden:** Nur lesen; Bearbeiten nur für YAML-Inventare; Umwandlung nach YAML als eigene bestätigte Aktion |
| 6 | Windows-Testumgebung | M1-15 | Windows-VM oder GitHub-Actions-Runner mit WSL |
| 7 | ~~Wie der Git-Hook die App findet~~ | M2-10 | **Entschieden:** CLI `playwerk scan`; der Hook ruft ein kleines Startskript (`<Datenordner>/bin/playwerk`) mit dem absoluten Pfad, das das Programm der App mit `ELECTRON_RUN_AS_NODE=1` und `out/main/cli.js` startet. Fehlt das Skript, überspringt der Hook den Scan mit einer Meldung, statt Commits zu blockieren. Ein Befehl `playwerk` im PATH (Symlink) kommt mit dem Paket (M5) |
| 8 | SQLite-Bibliothek | M3-04 | `node:sqlite` (in Electron eingebaut), sonst `better-sqlite3` |
| 9 | Eigene Snippets: im Repo oder persönlich? | M4-04 | Beides: `.playwerk/snippets/` im Repo und persönlich in den App-Daten |
| 10 | Laufzeit für den KI-Assistenten | M5-05 | `node-llama-cpp` lokal, alternativ OpenAI-kompatibler Endpunkt (Ollama) |
| 11 | Apple-Developer-Konto für Signatur und Notarisierung | M5-08 | Nötig für eine macOS-App ohne Gatekeeper-Warnung |
| 12 | ~~Einordnung der Git-Ansicht~~ | M6-01 | **Entschieden (Kai, 2026-12-07):** M6 gehört zu v1.0; M5-10 braucht M6-12 |
| 13 | ~~Teilweise Commits (Abschnitte, Zeilen)~~ | M6-06 | **Entschieden:** nur ganze Dateien |
| 14 | ~~Auswahl des Repositorys~~ | M6-03 | **Entschieden:** das Repository ist immer das geöffnete Projekt, keine eigene Auswahl |
| 15 | ~~Pull: Merge oder Rebase~~ | M6-09 | **Entschieden:** Rebase, außer der Nutzer hat `pull.rebase=false` gesetzt |
| 16 | Anmeldung bei Remotes | M6-09 | Nur vorhandene Zugänge (SSH-Agent, Credential-Helper); eigene Anmeldung später |
