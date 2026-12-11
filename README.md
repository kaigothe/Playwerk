<p align="center">
  <img src="assets/logo/playwerk-lockup-light-bg.svg" alt="playwerk." width="360">
</p>

<p align="center">
  <b>Die Desktop-App für Ansible, die zeigt, was bei jedem Server ankommt und woher es kommt.</b>
</p>

<p align="center">
  <b>Deutsch</b> · <a href="README.en.md">English</a>
</p>

<p align="center">
  <img src="docs/mockups/02-host-explorer.png" alt="Host-Explorer: Woher kommt der Wert von nginx_port auf web01?" width="900">
</p>

> **Stand:** v0.2.0 ist da (Editor, Inventar, Testen & Ausführen, Variablen-Herkunft, Secret-Scanner). An v0.3 („Am Server“) wird gearbeitet.
> Die Bilder in dieser README sind **Mockups** und zeigen das Zielbild. Die App sieht im Detail anders aus, und nicht alles ist schon gebaut: Der [Stand je Funktion](#stand-und-roadmap) steht weiter unten.

---

## Worum es geht

Wer Ansible pflegt, kennt diese Fragen:

- _„Warum steht auf web01 Port 8443 und nicht 8080?“_ Ansible kennt **22 Stufen**, in denen Variablen sich gegenseitig überschreiben. Die Antwort steckt irgendwo zwischen `defaults`, `group_vars`, `host_vars` und Extra-Vars.
- _„Was passiert, wenn ich das jetzt auf Produktion ausführe?“_ `--check --diff` hilft, aber die Ausgabe ist lang und schwer zu lesen.
- _„Steht da irgendwo ein Passwort im Klartext im Repo?“_
- _„Wie hieß noch mal das Modul, das einen Dienst nur bei geänderter Config neu startet?“_
- _„Ist der Server überhaupt erreichbar, und warum klappt die Anmeldung nicht?“_

Für jede dieser Fragen braucht man heute mehrere Terminals, `grep`, die Ansible-Doku und Erfahrung. **Playwerk beantwortet sie in einem Fenster**, direkt neben dem YAML.

Playwerk ersetzt Ansible nicht. Es ist eine Oberfläche **über** deinem bestehenden Ansible-Projekt: Du arbeitest weiter in deinem Git-Repo mit deinen YAML-Dateien, Playwerk macht sichtbar, was darin passiert.

## Was Admins davon haben

| Im Alltag                                               | Mit Playwerk                                                                                                  |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Variablen-Herkunft per `grep` über viele Dateien suchen | Pro Server jede Variable mit **Gewinner, Quelle (Datei und Zeile)** und den Werten, die sie überdeckt         |
| `ansible-inventory --host` lesen und vergleichen        | **Live-Werte** von Ansible direkt neben den Werten aus den Dateien, Abweichungen markiert                     |
| Langer `--check --diff`-Output im Terminal              | **Tabelle Task × Host** (ok, würde ändern, Fehler) und Diff pro Datei                                         |
| Versehentlich auf Produktion ausgeführt                 | **Farbige Umgebungen**; auf Produktion erst Vorschau, dann den Namen der Umgebung eintippen                   |
| Passwort aus Versehen committet                         | **Secret-Scanner** findet es, verschlüsselt es mit einem Klick in den Vault, ein Git-Hook hält den Commit auf |
| Kryptische SSH-Fehler                                   | **Verbindungstest** mit Ursache in Alltagssprache und Lösungshinweis                                          |
| Modulnamen und Parameter nachschlagen                   | **Hover-Hilfe im Editor** aus `ansible-doc`, bald Modulsuche in Alltagssprache                                |
| Undokumentierte Variablen, die keiner mehr versteht     | **Variablen-Bibliothek** mit Beschreibungen, die direkt ins Repo geschrieben werden                           |

Kurz: **weniger Rätselraten, weniger Fehler auf Produktion, schnelleres Einarbeiten.** Das hilft erfahrenen Admins mit vielen Servern genauso wie Leuten, die Ansible gerade lernen.

## Rundgang

### Editor, der Ansible versteht · ✅ v0.1 / v0.2

<img src="docs/mockups/01-editor.png" alt="Editor mit Hover-Hilfe, Markdown-Doku und Variablenwerten" width="900">

- **Hover-Hilfe** zu jedem Modul und Parameter, auch ohne Internet (aus `ansible-doc`)
- **Doku im Code:** Kommentare mit `#|` sind Markdown und erscheinen gerendert über dem Task
- **Werte direkt im Text:** neben `{{ nginx_port }}` steht, welcher Wert für den gewählten Server gilt und aus welcher Datei er kommt
- Lint-Befunde, Vervollständigung, Sprung zu Rollen und Includes, Git-Status im Projektbaum

### Host-Explorer: Was kommt bei diesem Server an? · ✅ v0.2

<img src="docs/mockups/02-host-explorer.png" alt="Host-Explorer mit Herkunftsgraph" width="900">

Das Herzstück. Für einen Server zeigt Playwerk alle Quellen in Ansibles Reihenfolge, welche Definition gewinnt und welche überdeckt werden. Ein Klick führt zur Zeile im Editor. Mit **„Live“** fragt Playwerk Ansible selbst und vergleicht dessen Werte mit den Dateien. Vault-Werte bleiben verdeckt, bis man sie bewusst anzeigt.

### Inventar-Manager mit Terminal · ✅ v0.1 · 🚧 Terminal, Systeminfo in v0.3

<img src="docs/mockups/07-inventar.png" alt="Inventar-Manager mit Verbindungstest, Systeminfo und Terminal" width="900">

- Server und Gruppen anlegen, ändern, verschieben, mit **Vorschau als Diff** (Kommentare und Reihenfolge im YAML bleiben erhalten)
- **Verbindungstest** für einen Server, eine Gruppe oder alle: erreichbar, SSH-Anmeldung, Python, sudo
- **Terminal pro Server** (mit optionaler Aufzeichnung), auf Produktion rot markiert
- Systeminfo und Auslastung der letzten 24 Stunden (in Arbeit)

### Testen & Ausführen · ✅ v0.1

<img src="docs/mockups/04-testen-ausfuehren.png" alt="Testen und Ausführen mit Task-Host-Matrix und Diff" width="900">

`ansible-lint`, Syntax-Check, `--check --diff` und echter Lauf mit einem Klick. Ergebnisse als Matrix Task × Host, Fehler mit Erklärung und Sprung in die Datei, Diff der geänderten Dateien, Abbruch jederzeit. Der Vault wird über den Schlüsselbund des Systems entsperrt, das Passwort steht in keiner Datei und keinem Log.

### Sicher auf Produktion · ✅ v0.2

<img src="docs/mockups/08-run-bestaetigen.png" alt="Bestätigungsdialog vor einem Lauf auf Produktion" width="900">

Jede Umgebung hat eine Farbe und eine Schutzstufe. Vor einem Lauf auf eine geschützte Umgebung zeigt Playwerk, **was sich ändern wird** (aus dem Check), welche Dienste neu starten und wo der Check schon scheitert. Erst wenn man den Namen der Umgebung eintippt, geht es los.

### Secret-Scanner · ✅ v0.2

<img src="docs/mockups/09-secret-scanner.png" alt="Secret-Scanner mit Vorschlag, das Passwort in den Vault zu verschieben" width="900">

Findet Passwörter, Zugangsschlüssel und private Schlüssel im Klartext. Ein Klick verschiebt den Wert in die Vault-Datei oder verschlüsselt ihn inline (`!vault`). Ein `pre-commit`-Hook verhindert, dass neue Geheimnisse ins Repo gelangen.

### Variablen-Bibliothek · ✅ v0.2

<img src="docs/mockups/05-variablen.png" alt="Variablen-Bibliothek mit Beschreibungen, Typen und Verwendungen" width="900">

Alle Variablen des Projekts mit Beschreibung, Typ, Definitionen und Verwendungen. Undokumentierte und ungenutzte fallen sofort auf. Beschreibungen landen in `meta/argument_specs.yml` der Rolle bzw. `docs/variables.yml`, also im Repo, nicht in der App.

### Was noch kommt

| Screen                                                     | Was er bringt                                                                                                                                             | Version       |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| <img src="docs/mockups/06-module.png" width="280">         | **Modul-Explorer:** „Was möchtest du tun?“ eingeben, passende Module mit Begründung bekommen. Die KI-Suche läuft lokal und offline.                       | 🗺 v0.3        |
| <img src="docs/mockups/11-template.png" width="280">       | **Template-Vorschau & Jinja-Spielwiese:** ein `.j2` für einen echten Server rendern, mit Diff zu einem anderen Server; Jinja-Ausdrücke live ausprobieren. | 🗺 v0.3        |
| <img src="docs/mockups/12-befehlspalette.png" width="280"> | **Befehlspalette (Strg+K) & Lernmodus:** alles per Tastatur; Erklärungen zu Ansible-Begriffen direkt am Code.                                             | 🗺 v0.3 / v1.0 |
| <img src="docs/mockups/03-baukasten.png" width="280">      | **Baukasten:** Playbooks aus Bausteinen zusammenklicken. Blöcke und YAML bleiben synchron, Kommentare und Reihenfolge bleiben erhalten.                   | 🗺 v0.4        |
| <img src="docs/mockups/10-drift.png" width="280">          | **Drift & Host-Vergleich:** Welche Server weichen vom Soll ab (z. B. von Hand geänderte Config)? Zwei Server nebeneinander vergleichen.                   | 🗺 v0.4        |
| <img src="docs/mockups/13-aufraeumen.png" width="280">     | **Aufräumen & Doku:** ungenutzte Variablen, Handler, Templates und Rollen finden; README oder HTML-Doku aus dem Projekt erzeugen.                         | 🗺 v1.0        |
| <img src="docs/mockups/14-role-assistent.png" width="280"> | **Role-Assistent:** neue Rolle Schritt für Schritt anlegen, mit Variablen-Doku und Tests.                                                                 | 🗺 v1.0        |

## Grundsätze

- **Ansible rechnet, Playwerk zeigt an.** Werte, Checks und Läufe kommen immer von `ansible-core`, nicht aus einer Nachbildung.
- **Dein Repo bleibt die einzige Wahrheit.** Alles Projektbezogene steht im YAML bzw. in `.playwerk/project.json`. Die App hält nichts Wichtiges nur bei sich.
- **Kein Agent auf den Servern.** Playwerk nutzt SSH wie Ansible selbst.
- **Offline und lokal.** Keine Cloud, kein Konto. Auch die KI-Suche läuft auf deinem Rechner.
- **Geheimnisse bleiben geheim.** Vault-Passwörter landen in keiner Datei, keinem Argument und keinem Log.
- **Läuft auf einem normalen Laptop.** Ziel: höchstens 1,5 GB RAM für alles.

## Für wen?

- **Admins mit vielen Servern**, die schnell sehen wollen, welcher Wert wo gilt und was ein Lauf ändert
- **Teams**, in denen nicht jeder jede Rolle kennt, und neue Kolleg:innen, die sich in ein bestehendes Projekt einarbeiten
- **Ansible-Einsteiger:innen**, die Hilfe brauchen, ohne gleich alles im Terminal zu machen

## Stand und Roadmap

| Version | Thema                | Inhalt                                                                                                                             | Stand        |
| ------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| v0.1    | Arbeitsfähig         | Editor mit Hover, Projekt-Explorer + Git, Inventar, Verbindungstest, Vault, Testen & Ausführen                                     | ✅ fertig    |
| v0.2    | Woher kommt was      | Host-Explorer (statisch + live), Variablen-Bibliothek, `#\|`-Doku, farbige Umgebungen, Run-Bestätigung, Secret-Scanner             | ✅ fertig    |
| v0.3    | Am Server            | Terminal + Aufzeichnung, Systeminfo + Auslastung, Modul-Explorer mit KI-Suche, Template-Vorschau, Jinja-Spielwiese, Befehlspalette | 🚧 in Arbeit |
| v0.4    | Klicken statt tippen | Baukasten, eigene Snippets, Run-Verlauf, Drift + Host-Vergleich                                                                    | 🗺 geplant    |
| v1.0    | Open-Source-Release  | Aufräum-Report, Doku-Export, Role-Assistent, Lernmodus, signierte Pakete                                                           | 🗺 geplant    |

Alle Änderungen: [CHANGELOG.md](CHANGELOG.md) · Roadmap im Detail: [docs/ROADMAP.md](docs/ROADMAP.md) · Umsetzungsplan: [docs/plan/](docs/plan/README.md) · Entscheidungen: [docs/DECISIONS.md](docs/DECISIONS.md)

## Ausprobieren

Fertige Installationspakete gibt es noch nicht (geplant für v1.0). Bis dahin startet Playwerk aus dem Quellcode.

**Voraussetzungen**

- Node.js 24 oder neuer
- Ansible (`ansible-core`): unter Linux und macOS direkt installiert, unter Windows in WSL2. Playwerk bringt Ansible nicht mit, sondern nutzt die vorhandene Installation und hilft beim Einrichten.
- Optional `ansible-lint` für die Prüfung

**Starten**

```bash
git clone https://github.com/kaigothe/Playwerk.git
cd Playwerk
npm install
npm run dev
```

Dann einen Ordner mit einem Ansible-Projekt öffnen (Dialog oder per Ziehen und Ablegen).

**Wenn der Start mit „Electron uninstall“ abbricht**

Dann fehlt das Electron-Programm selbst: `npm install` lädt es in einem eigenen Schritt (`postinstall` des Pakets `electron`) nach, und der ist nicht gelaufen. Ursachen sind ein abgebrochener Download, eine gesperrte Verbindung oder `ignore-scripts` (als Option oder in der npm-Einstellung). Abhilfe im Projektordner:

```bash
node node_modules/electron/install.js   # lädt das fehlende Programm nach
npm run dev
```

Hilft das nicht, das Paket neu installieren (`rm -rf node_modules/electron && npm install`). Prüfen, ob es geklappt hat: `ls node_modules/electron/dist` zeigt dann Dateien. Steht `npm config get ignore-scripts` auf `true`, mit `npm config set ignore-scripts false` zurückstellen und neu installieren.

**Plattformen:** macOS und Linux werden laufend genutzt und in der CI getestet. Windows mit WSL2 ist gebaut, aber noch nicht auf echter Hardware geprüft.

## Dokumentation und Beitragen

- Anwender-Doku: [Installation](docs/user/installation.md) · [Erste Schritte](docs/user/getting-started.md) · [`.playwerk/project.json`](docs/user/project-json.md) · [`#|`-Kommentare](docs/user/doc-comments.md)
- Entwickler-Doku: [Architektur](docs/dev/architecture.md) · [Ansible-Brücke](docs/dev/ansible-bridge.md) · [Callback-Plugin](docs/dev/callback-plugin.md) · [IPC-Vertrag](docs/dev/ipc.md)
- Mitmachen: [CONTRIBUTING.md](CONTRIBUTING.md) (englisch; Beiträge mit Signed-off-by, DCO) · [Verhaltenskodex](CODE_OF_CONDUCT.md) · Sicherheitslücken bitte privat melden: [SECURITY.md](SECURITY.md)

## Entwicklung

```bash
npm run typecheck   # TypeScript prüfen
npm run lint        # ESLint
npm test            # Unit-Tests (Vitest)
npm run test:e2e    # E2E-Tests (Playwright mit Electron)
```

Tech-Stack: Electron · electron-vite · React · TypeScript · shadcn/ui · Monaco · React Flow + ELK · xterm.js · ssh2 · Transformers.js

## Lizenz

Apache-2.0, siehe [LICENSE](LICENSE).

Ansible® ist eine eingetragene Marke von Red Hat, Inc. Playwerk ist ein unabhängiges Projekt und steht in keiner Verbindung zu Red Hat.
