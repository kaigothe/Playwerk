# M8 · Bugs und Verbesserungen aus dem Alltag

Zurück zur [Übersicht](README.md) · Begriffe: [UI-Begriffe](../dev/ui-begriffe.md)

Stand: 2026-12-14 · Status des Meilensteins: **M8-01 bis M8-11 umgesetzt und gemerged, manuelle Prüfung durch Kai offen**; weitere Aufgaben kommen, wenn Kai sie beschreibt

## Ziel

Kleine Fehler und Wünsche, die beim täglichen Arbeiten mit Playwerk auffallen, als einzelne, unabhängig umsetzbare Aufgaben. Jede Aufgabe ist entweder ein **Bug** (etwas verhält sich falsch) oder ein **Feature** (etwas fehlt oder soll anders sein).

## Hinweise für den Agenten

Zusätzlich zur [Arbeitsweise](README.md#arbeitsweise-für-claude-code) und der [Definition of Done](README.md#definition-of-done-gilt-für-jede-aufgabe):

- **Begriffe:** Alle Orte im Fenster sind mit den Namen aus [docs/dev/ui-begriffe.md](../dev/ui-begriffe.md) beschrieben (Kopfleiste, Navigationsleiste, Dateiexplorer, Arbeitsbereich, Tab-Leiste, Editorfläche, Seitenpanel, Statusleiste …). Dort steht auch, welche Komponente zu welchem Namen gehört.
- **Reihenfolge:** Die Aufgaben hängen nur dann voneinander ab, wenn es bei „Braucht“ steht. Sonst gilt die Reihenfolge in der Datei; Bugs vor Features, wenn nichts anderes vermerkt ist.
- **Bugs zuerst nachstellen:** Bei einem Bug entsteht zuerst ein Test, der den Fehler zeigt (rot), dann die Korrektur (grün). Lässt sich der Fehler nicht nachstellen, wird Kai gefragt, bevor etwas geändert wird.
- **Ein Pull Request je Aufgabe,** Branch `task/M8-<nr>-<kurzname>` von `dev`, PR auf `dev`.
- **Kais Beschreibung** steht bei jeder Aufgabe wörtlich unter „Gemeldet“. Die Deutung darunter ist ein Vorschlag; passt sie nicht zur Meldung, gilt die Meldung, und Kai wird gefragt.

## Aufbau einer Aufgabe in diesem Meilenstein

```markdown
### M8-01 · Titel
Art: Bug | Feature · Status: offen · Aufwand: S · Braucht: –
Ort: Bereich Editor › Seitenpanel, Reiter Lint

**Gemeldet** – Kais Beschreibung, wörtlich
**Erwartet / Ist** – bei Bugs: was passieren soll und was passiert
**Wo im Code** – Dateien und Komponenten als Einstieg
**Unteraufgaben** – optional
**Abnahme** – Tests und manuelle Prüfpunkte
```

## Aufgaben

### M8-01 · Dateiexplorer in der Breite verstellbar
Art: Feature · Status: umgesetzt, manuelle Prüfung durch Kai offen · Aufwand: S · Braucht: –
Ort: Dateiexplorer, rechter Rand (Grenze zum Arbeitsbereich)

**Gemeldet**
> ich möchte den dateiexplorer in der größe (breite) verändern können. ein doppelklick auf den rechten rand der solle die default breite wieder annehmen.

**Erwartet**
- Am rechten Rand des Dateiexplorers lässt sich die Breite mit der Maus ziehen. Der Mauszeiger zeigt dort `col-resize`, der Rand wird beim Überfahren und Ziehen hervorgehoben.
- **Doppelklick auf den Rand** setzt die Breite auf den Standard zurück (heute 248 px).
- Die gewählte Breite bleibt nach einem Neustart erhalten.

**Ist:** Die Breite ist fest auf 248 px eingestellt (`w-[248px]`).

**Wo im Code**
- `src/renderer/src/components/explorer/explorer-panel.tsx`, Zeile ~207: das `<aside>` mit `w-[248px]`.
- `src/renderer/src/App.tsx` (`Shell`): Dateiexplorer und Arbeitsbereich liegen nebeneinander in einem Flex-Container.
- Speichern: `settings.update` in `src/shared/ipc/contract.ts` (`UserSettings`). Die Breite ist eine persönliche Einstellung und gehört in die App-Daten, nicht ins Repo (Grundregel „Das Repo ist die einzige Wahrheit“ in der [Übersicht](README.md#grundregeln-für-den-code)).
- Einen wiederverwendbaren Ziehgriff gibt es noch nicht. Er sollte so gebaut werden, dass später auch das Seitenpanel ihn nutzen kann; nur der Dateiexplorer gehört aber zu dieser Aufgabe.

**Vorschlag (vom Agenten zu übernehmen, Abweichungen in den Plan schreiben)**
- Grenzen: mindestens 180 px, höchstens 50 % der Fensterbreite. So bleibt der Arbeitsbereich benutzbar. Wird das Fenster kleiner, schrumpft der Explorer mit, ohne den gespeicherten Wert zu ändern.
- Gespeichert wird beim Loslassen, nicht bei jeder Mausbewegung.
- Tastatur und Screenreader: Der Griff ist ein `role="separator"` mit `aria-orientation="vertical"`, `aria-valuenow/min/max` und einer Beschriftung (i18n, de und en). Er ist fokussierbar; Pfeil links/rechts ändert die Breite in 16-px-Schritten, `Home` (oder `Enter`) setzt den Standard.
- Während des Ziehens wird kein Text markiert, und Monaco im Arbeitsbereich passt sich laufend an (es misst sein Layout bereits selbst neu).

**Unteraufgaben**
- [x] M8-01.1 Einstellung `explorerWidth` (Zahl, mit Grenzen geprüft) in `UserSettings` und `settings.update`, mit Standard 248.
- [x] M8-01.2 Ziehgriff als eigene Komponente (Ziehen mit Pointer Capture, Doppelklick, Tastatur).
- [x] M8-01.3 Dateiexplorer nutzt die gespeicherte Breite und den Griff.

**Abnahme**
- [x] Unit-Test: Grenzen der Einstellung (zu klein, zu groß, keine Zahl werden abgelehnt oder begrenzt).
- [x] Komponententest: Pfeiltasten ändern die Breite, `Home` setzt den Standard, Werte bleiben in den Grenzen.
- [x] E2E: Rand ziehen → Explorer breiter; App neu starten → Breite bleibt; Doppelklick auf den Rand → wieder 248 px.
- [ ] (manuell) Ziehen fühlt sich flüssig an, in Hell und Dunkel ist der Rand beim Überfahren zu sehen, im Editor ruckelt die Editorfläche nicht.

**Umsetzung**
- Einstellung `explorerWidth` (ganze Zahl 180–2000, Standard 248) in Main, IPC und Store. Die Obergrenze von 50 % der Fensterbreite gilt nur bei der Anzeige; der gespeicherte Wert bleibt unverändert.
- Neue Komponente `ResizeHandle` (`components/ui/resize-handle.tsx`) und `clampSize` (`lib/clamp-size.ts`), wiederverwendbar für das Seitenpanel.
- Tests: `store.test.ts`, `resize-handle.test.tsx`, `test/e2e/explorer-resize.spec.ts`.

### M8-02 · Einstellungen wie in VS Code, aus einem Datenmodell erzeugt
Art: Feature · Status: umgesetzt, manuelle Prüfung durch Kai offen · Aufwand: M · Braucht: –
Ort: Bereich Einstellungen (Arbeitsbereich)

**Gemeldet**
> ich möchte eine ähnliche ansicht für die App für die Einstellungen. die Ansicht der einstellungen soll generisch aud einem datenmodell erstellt werden. so kann man die anschicht für zukünftige feature und plugins erweitern.

> ich möchte in den einstellungen eine suchleiste haben um schneller zu den einstellungspunkten zu finden.

**Geklärt mit Kai (2026-12-13)**
- Vorbild ist **VS Code**: links eine Liste der Kategorien, rechts die Einstellungen der gewählten Kategorie, darüber ein Suchfeld über alle Einstellungen.
- **Erweiterbar heißt vorbereitet,** nicht Plugin-System: Einstellungen werden in einer Registry beschrieben, neue Features melden dort ihre Einstellungen an. Eine Schnittstelle für Plugins zur Laufzeit ist nicht Teil dieser Aufgabe.

**Ist**
- Der Bereich Einstellungen ist eine lange Spalte mit fest programmierten Abschnitten (`src/renderer/src/views/settings-view.tsx`, ~570 Zeilen): Erscheinungsbild, Sprache, Editor, Hintergrund, Terminal, Verlauf, Lernmodus, Git, KI, Überwachung, Ansible-Pfad.
- Eine neue Einstellung muss heute an **fünf Stellen** von Hand eingetragen werden:
  1. Typ `UserSettings` in `src/shared/project.ts`,
  2. Schema für `settings.update` in `src/shared/ipc/contract.ts`,
  3. Schema und Standardwerte in `src/main/settings/store.ts` (`settingsSchema`, `defaultSettings`),
  4. Umwandlung `toUserSettings` in `src/main/ipc/implementation.ts`,
  5. Oberfläche in `settings-view.tsx`.

**Erwartet**
- **Eine Beschreibung je Einstellung** in `src/shared/` (z. B. `src/shared/settings/registry.ts`): Schlüssel, Kategorie, Typ, Standardwert, Grenzen bzw. erlaubte Werte, i18n-Schlüssel für Titel und Beschreibung, Suchbegriffe, optional Plattform (z. B. nur macOS/Windows) und Reihenfolge.
- Aus der Registry werden **abgeleitet**, nicht mehr von Hand gepflegt: der Typ `UserSettings`, das zod-Schema von `settings.update`, die Standardwerte und das Schema der gespeicherten Datei. Die Punkte 1 bis 4 oben werden dadurch eine Stelle.
- **Kategorien** sind ebenfalls Daten (Schlüssel, i18n-Titel, Icon, Reihenfolge). Eine neue Kategorie ist ein Eintrag, keine neue Komponente.
- **Die Ansicht wird aus der Registry erzeugt:**
  - Links die Kategorien als Liste, im Stil des Dateiexplorers. Rechts die Einstellungen der gewählten Kategorie.
  - **Suchleiste** oben über Kategorienliste und Inhalt:
    - Sie hat den Fokus, sobald der Bereich Einstellungen geöffnet wird; `Cmd/Ctrl+F` setzt ihn dorthin zurück, `Esc` leert sie.
    - Gesucht wird während des Tippens in Titel, Beschreibung, Suchbegriffen und Kategorienamen aller Einstellungen, in der eingestellten Sprache, ohne Rücksicht auf Groß- und Kleinschreibung und Umlaute (`groesse` findet „Größe“). Mehrere Wörter müssen alle vorkommen.
    - Treffer stehen kategorieübergreifend untereinander, je mit ihrer Kategorie als Überschrift; das gefundene Wort ist hervorgehoben. Die Kategorienliste zeigt die Zahl der Treffer je Kategorie und blendet Kategorien ohne Treffer aus.
    - Kein Treffer: ein kurzer Hinweis statt einer leeren Fläche.
    - Eine Einstellung bleibt in der Trefferliste voll bedienbar; man muss nicht erst zur Kategorie springen.
    - Eigene Komponenten (Sonderfälle) werden über ihre Texte und Suchbegriffe aus der Registry gefunden.
  - Je Typ ein Bedienelement: Schalter (boolean), Auswahl (enum, als Optionsgruppe bis 4 Werte, sonst als Liste), Zahl mit Einheit und Grenzen, Text, Ordnerpfad mit „Auswählen…“.
  - **Geänderte Einstellungen** (anders als der Standard) sind markiert und haben „Auf Standard zurücksetzen“.
  - Eine Einstellung, die von einer anderen abhängt (z. B. Verzögerung nur bei `autoSave = afterDelay`), wird über eine Bedingung in der Registry ein- oder ausgeblendet.
- **Sonderfälle** bleiben möglich: Ein Eintrag kann statt eines Standard-Bedienelements eine eigene Komponente nennen (z. B. Ansible-Pfad mit Prüfung, KI-Modell mit Download-Status, Grenzwerte der Überwachung). Die eigene Komponente sitzt trotzdem in Kategorie, Suche und Zurücksetzen wie alle anderen.
- **Alle heutigen Einstellungen** wandern in die Registry; die Ansicht kann danach nichts weniger als heute. Gespeicherte `settings.json`-Dateien bleiben lesbar (gleiche Schlüssel; sonst Migration in `store.ts`).
- Interne Werte, die keine Einstellung zum Anfassen sind (`lastProject`, `windowBounds`, `recentProjects` …), bleiben außerhalb der Registry oder werden dort als „verborgen“ markiert.

**Wo im Code**
- `src/renderer/src/views/settings-view.tsx` (wird ersetzt), `src/renderer/src/stores/settings-store.ts`
- `src/shared/project.ts` (`UserSettings`, `themes`, `languages`, `autoSaveModes` …)
- `src/shared/ipc/contract.ts` (`settings.get`, `settings.update`)
- `src/main/settings/store.ts`, `src/main/ipc/implementation.ts` (`toUserSettings`)
- Texte: `src/renderer/src/i18n/locales/de.json` und `en.json` (Schlüssel unter `settings.`)
- Optik: Mockups in `docs/mockups` (es gibt keins für die Einstellungen; Stil der vorhandenen Ansichten übernehmen)

**Unteraufgaben**
- [x] M8-02.1 Registry und Kategorien in `src/shared/settings/` mit Typen; daraus `UserSettings`, Update-Schema, Standardwerte und Speicher-Schema ableiten. Die bisherigen Einzeldefinitionen entfallen.
- [x] M8-02.2 Hauptprozess und IPC auf die abgeleiteten Schemas umstellen; vorhandene `settings.json` bleibt gültig.
- [x] M8-02.3 Bedienelemente je Typ und Mechanismus für eigene Komponenten.
- [x] M8-02.4 Ansicht: Kategorienliste, Inhalt, Suche, Markierung „geändert“, Zurücksetzen, Bedingungen.
- [x] M8-02.5 Alle heutigen Einstellungen in die Registry übertragen; Sonderfälle als eigene Komponenten. Die alte `settings-view.tsx` entfällt.
- [x] M8-02.6 Kurze Anleitung „Neue Einstellung anlegen“ in `docs/dev/` (ein Eintrag in der Registry, Texte in de/en, fertig).

**Abnahme**
- [x] Unit-Test: Aus der Registry abgeleitete Standardwerte und Schemas stimmen mit den bisherigen überein (gleiche Schlüssel, gleiche Standards, gleiche Grenzen).
- [x] Unit-Test: Eine alte `settings.json` aus dem Testordner wird unverändert gelesen.
- [x] Unit-Test: Jeder Registry-Eintrag hat Texte in de und en und eine bekannte Kategorie.
- [x] Komponententest: Eine nur in einem Test angelegte Einstellung erscheint ohne weiteren Code in ihrer Kategorie und in der Suche, und lässt sich ändern und zurücksetzen.
- [x] Unit-Test der Suche: Groß/klein, Umlaute (`groesse` → „Größe“), mehrere Wörter, Suchbegriffe, Sprache de und en, kein Treffer.
- [x] E2E: Kategorie wählen, Einstellung ändern, App neu starten → Wert bleibt; Suche findet eine Einstellung aus einer anderen Kategorie und sie lässt sich direkt in der Trefferliste ändern; `Esc` leert die Suche; Zurücksetzen stellt den Standard her.
- [x] Die vorhandenen E2E-Tests der Einstellungen laufen weiter (Test-IDs bleiben oder werden mit angepasst).
- [ ] (manuell) Vergleich mit VS Code; alle bisherigen Einstellungen sind auffindbar, in Hell und Dunkel.

**Hinweis zu M8-01:** Die Breite des Dateiexplorers ist eine Einstellung ohne eigenes Bedienelement in der Ansicht. Wird M8-02 zuerst umgesetzt, legt M8-01 `explorerWidth` als verborgenen Eintrag in der Registry an; sonst übernimmt M8-02 sie beim Umzug.

**Umsetzung**
- Registry `src/shared/settings/registry.ts`; daraus abgeleitet: `UserSettings`, Standardwerte, Schema der `settings.json` (`storedShape`), Schema von `settings.update` (`patchShape`). `toUserSettings` und `settings.update` im Hauptprozess laufen über die Registry, es gibt keine Einzelfelder mehr.
- Ansicht: `views/settings-view.tsx` (dünn), `settings/settings-page.tsx` (Kategorien, Suche, Zeilen), `settings/controls.tsx`, `settings/custom.tsx` + `components.ts` (Sonderfälle: Grenzen der Überwachung, Ansible-Ordner, Umgebung, KI-Modell), `settings/search.ts`.
- Kategorien: Allgemein, Editor, Terminal und Verlauf, Auslastung, Git, KI-Suche, Ansible und Umgebung.
- Abweichungen: Die Grenzen der Überwachung bleiben sichtbar und sind bei ausgeschalteten Warnungen deaktiviert (wie bisher), statt ausgeblendet zu werden. „Automatisch speichern“ bleibt eine Liste (`control: 'select'`), weil die Texte lang sind. Die E2E-Tests öffnen die Kategorie vor dem Zugriff (`goToSettings(page, category)`).
- Neu in `learnMode` und `explorerWidth`: beide sind jetzt Pflichtfelder von `UserSettings` (Test-Daten angepasst).
- Anleitung: [docs/dev/neue-einstellung.md](../dev/neue-einstellung.md).
- Offen für Kai: Vergleich mit VS Code (manuell).

### M8-03 · Automatisch speichern wie in VS Code
Art: Feature · Status: umgesetzt (ohne „Nur Dateien im Projekt“), manuelle Prüfung durch Kai offen · Aufwand: S · Braucht: M8-02
Ort: Bereich Einstellungen, Kategorie Editor; Bereich Editor (Verhalten)

**Gemeldet**
> ich möchte den einstellungspunkt für autosave haben wie in vs code

**Geklärt mit Kai (2026-12-13):** Gemeint sind (a) die **Darstellung** wie in VS Code und (b) die **Zusatzoptionen** von VS Code. Kein Schnellschalter im Menü, kein Fehler im heutigen Verhalten.

**Ist**
- Die Modi entsprechen schon VS Code (`files.autoSave`): `off`, `afterDelay`, `onFocusChange`, `onWindowChange`, dazu die Pause `autoSaveDelayMs` (200 bis 60 000 ms, Standard 1000).
- In den Einstellungen ist das **eine** Zeile in der Kategorie Editor: Auswahlliste mit knappen Namen, darunter bei „Nach einer Pause“ ein Zahlenfeld „Millisekunden Pause“ und ein gemeinsamer Hinweistext für alles (`settings-view.tsx`, `EditorSettings`).
- Verhalten: `src/renderer/src/stores/editor-store.ts`, Abschnitt `auto-save` (`autoSave`, `scheduleAutoSave`, Fokus- und Fensterwechsel ab Zeile ~390). Vault-Dateien, Dateien mit Konflikt und Dateien mit Fehler werden schon heute nie automatisch gespeichert.

**Erwartet**

(a) Darstellung, über die Registry aus M8-02:
- **Automatisch speichern** als eigener Eintrag mit Titel und Beschreibung. In der Auswahl hat **jeder Modus eine eigene Erklärung** (wie die `enumDescriptions` in VS Code), z. B. „Nach einer Pause: speichert, wenn eine Weile nicht getippt wurde (siehe Verzögerung)“. Die Registry aus M8-02 bekommt dafür Beschreibungen je Wert.
- **Verzögerung beim automatischen Speichern** als eigener Eintrag darunter, mit Einheit ms und Grenzen. Wie in VS Code ist er immer sichtbar, sagt aber in seiner Beschreibung, dass er nur bei „Nach einer Pause“ wirkt. Ist ein anderer Modus gewählt, ist er gedämpft dargestellt, nicht ausgeblendet.
- Der heutige Sammelhinweis (Vault-Dateien nie, kein Aufräumen beim Autosave, kein Überschreiben bei Änderung auf der Platte) wird auf die Beschreibungen der passenden Einträge verteilt.
- Suchbegriffe u. a. „autosave“, „auto save“, „speichern“, „save“, damit die Suche aus M8-02 den Punkt auch unter dem englischen Namen findet.

(b) Zusatzoptionen, als neue Einstellungen in derselben Kategorie:
- **Nur speichern, wenn keine Fehler** (VS Code `files.autoSaveWhenNoErrors`, Standard aus): Automatisches Speichern lässt eine Datei aus, solange sie Fehler hat. Fehler sind Marker mit Schwere „Error“ des Sprachservers (`editor/lsp-markers.ts`) und der Prüfungen (`editor/check-markers.ts`); Warnungen zählen nicht. Verschwindet der letzte Fehler, wird nach den Regeln des Modus wieder gespeichert (bei „Nach einer Pause“ nach der nächsten Pause).
- **Nur Dateien im Projekt** (VS Code `files.autoSaveWorkspaceFilesOnly`, Standard aus): Automatisches Speichern gilt nur für Dateien im geöffneten Projektordner. **Vorher prüfen:** Kann der Editor überhaupt Dateien außerhalb des Projekts öffnen (Tabs führen heute einen Pfad relativ zum Projekt)? Wenn nicht, ist die Option wirkungslos: dann Kai fragen, ob sie entfällt, statt sie zu bauen.
- Speichern per Hand (`Cmd/Ctrl+S`) bleibt von beiden Optionen unberührt.

**Wo im Code**
- Registry und Ansicht aus M8-02 (`src/shared/settings/…`)
- `src/renderer/src/stores/editor-store.ts` (Autosave-Logik)
- `src/renderer/src/editor/lsp-markers.ts`, `src/renderer/src/editor/check-markers.ts` (Fehler einer Datei)
- Texte: `src/renderer/src/i18n/locales/de.json`, `en.json` (`settings.autoSave*`)

**Unteraufgaben**
- [x] M8-03.1 Registry: Beschreibungen je Wert einer Auswahl (falls M8-02 sie noch nicht hat); Einträge `autoSave` und `autoSaveDelayMs` mit Texten und Suchbegriffen; „gedämpft statt ausgeblendet“ als Option der Bedingung.
- [~] M8-03.2 `autoSaveWhenNoErrors` ist gebaut. `autoSaveProjectFilesOnly` ist **nicht gebaut** (siehe Umsetzung), Entscheidung bei Kai.
- [x] M8-03.3 Editor: Autosave fragt vor dem Speichern beide Optionen ab; „hat Fehler“ als kleine, testbare Funktion je Tab.

**Abnahme**
- [x] Unit-Test: Autosave speichert eine Datei mit Fehler nicht, wenn die Option an ist, und speichert sie, sobald der Fehler weg ist; mit Option aus wie bisher. Warnungen blockieren nie.
- [-] Unit-Test: (falls gebaut) entfällt, weil die Option nicht gebaut ist Datei außerhalb des Projekts wird mit Option an nicht automatisch gespeichert.
- [x] Unit-Test: `Cmd/Ctrl+S` speichert trotz Fehler.
- [x] Komponententest: Jeder Modus zeigt seine Erklärung; die Verzögerung ist bei anderem Modus gedämpft, bei „Nach einer Pause“ normal.
- [x] E2E: „Nach einer Pause“ mit 500 ms, „Nur speichern, wenn keine Fehler“ an; YAML mit Syntaxfehler tippen → bleibt ungespeichert; Fehler beheben → wird gespeichert.
- [ ] (manuell) Vergleich mit VS Code (Einstellungen, Suche nach „auto save“).

**Umsetzung**
- Registry: Auswahlwerte haben Erklärungen (`optionDescriptionPrefix`), die Erklärung des gewählten Modus steht unter der Liste; Bedingungen können mit `otherwise: 'dim'` gedämpft statt ausgeblendet werden (Verzögerung); neue Einstellung `autoSaveWhenNoErrors`; Sammelhinweis auf die Beschreibungen verteilt; Suchbegriffe `autosave`, `auto save`, `files.autoSave` …
- Editor (`editor-store.ts`, `editor/file-errors.ts`): `pathHasErrors` zählt Fehler des Sprachservers, der Prüfungen (ansible-lint, Syntax) und Geheimnisse mit Schwere Fehler; Warnungen zählen nicht. Verschwindet der letzte Fehler, wird nach den Regeln des Modus wieder gespeichert (nach der nächsten Pause). Speichern per Hand ignoriert die Option.
- **Zusatz, der in der Aufgabe nicht stand:** Der Sprachserver braucht nach einer Änderung rund 1,5 s, bis er einen Fehler meldet (gemessen). Ohne Abhilfe hätte „Nach einer Pause“ mit 500 ms die fehlerhafte Datei vor der Meldung geschrieben. Darum wartet Autosave bei eingeschalteter Option, bis der Server für den neuen Text etwas gemeldet hat (höchstens 5 s; ist der Server nicht bereit, wird nicht gewartet). Dazu `lsp-store` (`reportedAt`) und `lsp-sync` (`serverHasCaughtUp`).
- **Nicht gebaut: „Nur Dateien im Projekt“ (`files.autoSaveWorkspaceFilesOnly`).** Geprüft: Der Editor öffnet nur Dateien innerhalb des Projektordners (`resolveInside` im Hauptprozess, Tabs führen Pfade relativ zum Projekt). Die Option wäre wirkungslos. Wie in der Aufgabe vorgesehen: **Frage an Kai, ob sie entfällt** (Vorschlag: ja).
- Tests: `editor-store.test.ts` (Fehler, Warnungen, Warten auf den Server, Hand-Speichern), `settings-page.test.tsx` (Erklärungen, gedämpft, Suche nach „auto save“), `autosave.spec.ts` (Syntaxfehler bleibt ungespeichert, nach der Korrektur gespeichert).

### M8-04 · Im Bereich Einstellungen scrollt das ganze Fenster mit
Art: Bug · Status: umgesetzt, manuelle Prüfung durch Kai offen · Aufwand: S · Braucht: –
Ort: Bereich Einstellungen; betrifft das ganze Fenster (Kopfleiste, Navigationsleiste, Statusleiste)

**Gemeldet**
> wenn ich das fenster verkleinere, dann habe dann ist der ganze content vertikal scrollbar, sodass beim scrollen auch Navi (B) scroollt und ggf verschwinden. bitte mal prüfen und den fehler aufnehmen.

**Erwartet:** Kopfleiste, Navigationsleiste, Dateiexplorer und Statusleiste stehen fest. Scrollen darf nur der Inhalt im Arbeitsbereich (bzw. die Liste im Dateiexplorer), in jeder Fenstergröße und in jedem Bereich.

**Ist:** Im Bereich Einstellungen wird das **ganze Dokument** (`<html>`) scrollbar. Scrollt man, wandern Kopfleiste und Navigationsleiste nach oben aus dem Fenster.

**Nachgestellt (2026-12-13, mit einem Wegwerf-E2E-Test, Projekt offen, alle Bereiche durchgeklickt)**

| Fensterhöhe | Bereich | `<html>` scrollbar um |
| --- | --- | --- |
| 600 px | Einstellungen | 456 bis 1625 px (zwei Läufe, je nach geladenem Inhalt der Seite) |
| 600 px und 500 px | alle anderen Bereiche | 0 px |

Der Inhalt der Einstellungen selbst scrollt richtig in seinem eigenen Container (`<section … overflow-auto>`, sichtbare Höhe 531 px, Inhalt 1900 px). Das Fenster scrollt nur wegen **eines** Elements.

**Ursache**
- `src/renderer/src/views/settings-view.tsx`, Zeile ~410 (`MonitorSettings`): `<legend className="sr-only">` im `<fieldset>` der Grenzwerte.
- `sr-only` ist `position: absolute`. Kein Vorfahr bis hinauf zu `<html>` ist positioniert, auch der scrollende `<section>` nicht. Das Element bezieht sich deshalb auf das ganze Fenster und wird vom `overflow-auto` des `<section>` **nicht** abgeschnitten. Es liegt im Inhalt bei rund 1056 px und macht `<html>` so hoch.
- Bei großem Fenster liegt es noch innerhalb der Fensterhöhe; deshalb tritt der Fehler erst beim Verkleinern auf.
- `html`, `body` und `#root` haben `h-full`, aber kein `overflow: hidden` (`src/renderer/src/styles/globals.css`, Zeile ~126). Darum kann das Dokument überhaupt scrollen.

**Korrektur (Vorschlag)**
1. **Ursache beheben:** Der scrollende Container des Bereichs Einstellungen bekommt `relative`, dann bleibt das `sr-only`-Element in ihm.
2. **Absichern:** Die App-Hülle scrollt nie als Ganzes: `overflow: hidden` für `html` und `body` in `globals.css`. Damit kann kein künftiges Element den Fehler wieder auslösen, egal in welchem Bereich.
3. **Gleiche Stellen prüfen:** Weitere `sr-only`-Elemente in scrollenden Bereichen ohne positionierten Vorfahren (z. B. `environment-view.tsx`, `explorer/tree-row.tsx`, `modules-view.tsx`) ansehen. Mit Schritt 2 sind sie unschädlich, aber Screenreader-Texte sollen in ihrem Container bleiben.

Achtung: Mit Schritt 2 wäre ein Inhalt, der *nicht* in einem eigenen Scroll-Container steckt, abgeschnitten statt scrollbar. Der Test unten prüft deshalb jeden Bereich darauf, dass sein Inhalt noch erreichbar ist.

**Abnahme**
- [x] E2E (rot vor der Korrektur): Projekt offen, Fenster 900 × 600 und 900 × 500; für **jeden** Bereich der Navigationsleiste gilt `document.scrollingElement.scrollHeight === clientHeight`, und nach einem Mausrad-Scroll über dem Arbeitsbereich stehen Kopfleiste und Navigationsleiste an ihrer Stelle (`top` unverändert).
- [x] E2E: Im Bereich Einstellungen ist der letzte Abschnitt (Ansible-Umgebung) durch Scrollen des Arbeitsbereichs erreichbar.
- [ ] (manuell) Fenster auf die kleinste Größe ziehen und alle Bereiche durchklicken: nichts verschwindet, jeder Inhalt ist erreichbar; in Hell und Dunkel.

**Hinweis zu M8-02:** M8-02 ersetzt die Einstellungs-Ansicht. Dieser Bug wird trotzdem vorher und für sich behoben (kleiner PR); Schritt 2 und der E2E-Test schützen dann auch die neue Ansicht.

**Umsetzung**
- `html` und `body` sind `overflow: hidden` (`globals.css`); der scrollende Inhalt der Einstellungen ist `relative`.
- E2E `test/e2e/window-scroll.spec.ts`: jeder Bereich bei 900 × 600 und 900 × 500, Dokument nie höher als das Fenster, Navigationsleiste bewegt sich beim Mausrad nicht; Einstellungen: letzter Abschnitt erreichbar.
- **Abweichung (ehrlich):** Der Test war vor der Korrektur **nicht rot**. M8-02 hat die Ansicht der Einstellungen schon ersetzt; in der neuen Ansicht liegt die unsichtbare Legende (`sr-only`) nur in der Kategorie Auslastung weit oben im Inhalt und lässt das Dokument bei 600 und 500 px nicht mehr wachsen. Der alte Fehler war also durch M8-02 weg; die beiden Absicherungen bleiben, damit ein künftiges Element ihn nicht zurückbringt. Die Mindestgröße des Fensters ist 900 × 600 (`window-options.ts`); darunter (Test mit 340 px Höhe, nur zum Ausprobieren) scrollt das Dokument auch im Bereich Projekt, das ist mit der Mindestgröße nicht erreichbar.

### M8-05 · Statusleiste ohne Electron-, Chrome- und Node-Versionen
Art: Feature · Status: umgesetzt, manuelle Prüfung durch Kai offen · Aufwand: S · Braucht: –
Ort: Statusleiste, rechts

**Gemeldet**
> ich möchte in der Statusleiste nicht mehr der daten von chrome, electron, und node

**Ist:** Rechts in der Statusleiste steht `Version 0.2.0 · Electron … · Chrome … · Node …` (`src/renderer/src/components/layout/status-bar.tsx`, Zeile ~125, `data-testid="about-line"`; Texte `about.version` und `about.versions` in `de.json`/`en.json`).

**Erwartet**
- Rechts in der Statusleiste steht nur noch **`Version 0.2.0`** (die Playwerk-Version).
- Electron, Chrome und Node erscheinen nicht mehr in der Statusleiste. Damit sie für Fehlermeldungen nicht ganz verloren gehen, stehen sie im **Tooltip** der Version (`title`). Andere Stellen zeigen diese Versionen heute nicht. (Tooltip von Kai am 2026-12-13 bestätigt.)
- Der freie Platz bleibt frei; nichts anderes rückt nach.

**Wo im Code**
- `src/renderer/src/components/layout/status-bar.tsx` (`StatusBar`, `about-line`)
- `src/renderer/src/i18n/locales/de.json`, `en.json` (`about.versions` bleibt für den Tooltip)
- Tests: `test/e2e/security.spec.ts` prüft `about-line` auf „Version“ (Zeilen ~57 und ~169); das bleibt gültig.

**Abnahme**
- [x] Komponenten- oder E2E-Test: `about-line` enthält „Version“, aber weder „Electron“ noch „Chrome“ noch „Node“; der Tooltip enthält alle drei.
- [x] Vorhandene Tests in `security.spec.ts` laufen weiter.
- [ ] (manuell) Statusleiste rechts zeigt nur die Version, Tooltip beim Überfahren zeigt die drei anderen.

**Umsetzung:** `status-bar.tsx` zeigt rechts nur „Version x.y.z“, Electron/Chrome/Node stehen im `title`. Test: `status-bar.test.tsx`.

### M8-06 · Variablen im Hintergrund auswerten, nicht erst beim Öffnen des Bereichs
Art: Feature · Status: umgesetzt, manuelle Prüfung durch Kai offen · Aufwand: S · Braucht: –
Ort: Bereich Variablen; Hauptprozess (Projektmodell)

**Gemeldet**
> warum werden die Vaiablen erst ausgewertet wenn ich erst in in die ansicht Variablen gehe, soll parralel im hintergrund passieren.

**Geklärt mit Kai (2026-12-14):** Im Hintergrund läuft **nur die statische Auswertung** aus den Projektdateien. Die Live-Werte (Ansible fragt die Server per SSH) bleiben auf Klick; ohne Klick baut die App keine Verbindung zu Servern auf.

**Ist**
- Die Auswertung startet erst, wenn der Bereich Variablen geöffnet wird (`src/renderer/src/views/variables-view.tsx`, `useEffect` mit `begin(path)` und danach `choose(hosts[0])`).
- `choose` ruft `model.host` (`src/main/ipc/implementation.ts`, ~Zeile 985). Dort baut `ModelService.sync()` (`src/main/model/service.ts`) beim **ersten** Aufruf das Projektmodell: Es durchläuft den ganzen Projektordner (Tiefe 12) und liest und parst jede passende Datei. Spätere Aufrufe lesen nur geänderte Dateien (Vergleich von Änderungszeit und Größe), sind also schnell.
- Das Inventar ist meist schon geladen (die Kopfleiste lädt es beim Öffnen des Projekts, `useInventoryForHeader` in `app-header.tsx`). Der spürbare Teil ist also der erste Aufbau des Projektmodells plus die Auswertung für den ersten Server.

**Erwartet**
- **Hauptprozess:** Sobald ein Projekt geöffnet ist, baut `ModelService` das Modell im Hintergrund auf (niedrige Priorität, nach dem ersten Zeichnen des Fensters, z. B. kurz nach dem Öffnen). Ein Aufruf von `model.host` während des Aufbaus wartet auf denselben Lauf, statt einen zweiten zu starten (das kann `sync()` dank `syncing` schon).
- **Aktuell halten:** Ändern sich Dateien im Projekt (der vorhandene Watcher `src/main/workspace/watcher.ts`), wird das Modell im Hintergrund nachgeführt, gebündelt (Debounce, z. B. 500 ms), nicht bei jedem Tastendruck.
- **Renderer:** Ist das Inventar geladen, wertet der `variables-store` den ersten Server (bzw. den zuletzt gewählten) schon vor dem Öffnen des Bereichs aus. Öffnet man den Bereich Variablen, steht das Ergebnis sofort da.
- Ändert sich das Modell, während der Bereich offen ist, wird die Anzeige neu ausgewertet, ohne Auswahl, Suche und Filter zu verlieren.
- **Keine Server-Kontakte:** `loadLive` und `loadFacts` werden weiter nur durch einen Klick ausgelöst.
- **Budget:** Der Hintergrundaufbau darf den Start nicht spürbar verlangsamen und das RAM-Budget (1,5 GB, siehe [Übersicht](README.md#grundregeln-für-den-code)) nicht sprengen. Die Messungen aus M5-09 (Startzeit, großes Projekt) dienen als Vergleich.

**Wo im Code**
- `src/main/model/service.ts` (`ModelService`, `sync`, `model`)
- `src/main/workspace/watcher.ts` (Dateiänderungen im Projekt)
- `src/main/ipc/implementation.ts` (`model.host`, `model.summary`)
- Projekt öffnen: `src/main/project/service.ts`
- `src/renderer/src/stores/variables-store.ts` (`begin`, `choose`), `src/renderer/src/views/variables-view.tsx`
- Leistungstests: `test/e2e/big-project.ts` und die Leistungs-Spec aus M5-09

**Unteraufgaben**
- [x] M8-06.1 Hauptprozess: Modell nach dem Öffnen eines Projekts im Hintergrund aufbauen; bei Projektwechsel den alten Lauf verwerfen.
- [x] M8-06.2 Hauptprozess: Dateiänderungen gebündelt nachführen; der Renderer erfährt, dass sich das Modell geändert hat (vorhandenen Ereigniskanal nutzen oder einen kleinen neuen, im IPC-Vertrag beschrieben).
- [x] M8-06.3 Renderer: Auswertung des ersten/zuletzt gewählten Servers vorziehen, sobald Projekt und Inventar da sind; bei Modelländerung neu auswerten, Zustand der Ansicht behalten.

**Abnahme**
- [x] Unit-Test: Ein `model()`-Aufruf während des Hintergrundaufbaus liest die Dateien nicht ein zweites Mal.
- [x] Unit-Test: Projektwechsel während des Aufbaus liefert kein Modell des alten Projekts.
- [x] Unit-Test: Mehrere Dateiänderungen kurz hintereinander lösen genau einen Nachlauf aus.
- [x] E2E: Projekt öffnen, kurz warten, **ohne** den Bereich Variablen zu öffnen; dann Bereich öffnen → die Liste der Variablen ist ohne Ladeanzeige sofort da.
- [x] E2E: Bei offenem Bereich eine `group_vars`-Datei ändern → die Anzeige zeigt den neuen Wert, Suche und Auswahl bleiben.
- [x] E2E: Ohne Klick auf „Live“ startet kein Ansible-Aufruf gegen Server (z. B. über das Protokoll der Ansible-Brücke prüfen).
- [x] Leistung: Startzeit und RAM im großen Testprojekt nicht schlechter als die Werte aus M5-09 (Abweichung im Plan festhalten).
- [ ] (manuell) Großes echtes Projekt öffnen, gleich in den Bereich Variablen wechseln: keine oder deutlich kürzere Wartezeit.

**Umsetzung**
- Hauptprozess (`model/service.ts`): `prewarm(root)` baut das Modell 300 ms nach dem Öffnen eines Projekts (und beim Wiederöffnen des letzten Projekts über `project.current`) im Hintergrund; `filesChanged()` führt es nach einer Ruhe von 500 ms einmal nach (ausgelöst vom vorhandenen Watcher-Strom `workspace.watch`). Ein neuer Ereigniskanal war nicht nötig: der Renderer bekommt die Dateiänderung ohnehin über `workspace.watch`.
- Renderer: `use-workspace.ts` wertet den ersten Server (bzw. den schon gewählten) aus, sobald Projekt und Inventar da sind; `variables-store`: `refreshQuiet`/`scheduleRefresh` lesen nach einer Dateiänderung neu, ohne Auswahl, Suche, Filter und Live-Werte anzutasten.
- Keine Server-Kontakte: `loadLive`/`loadFacts` laufen weiter nur auf Klick (Unit-Test: der Hintergrund ruft `live.*` nie auf; `model.host` rechnet nur aus den Dateien).
- Tests: `model/service.test.ts` (inkl. Zähler `filesRead`/`syncCount`), `variables-store.test.ts`, `test/e2e/variables-background.spec.ts`.
- Leistung (M-Serie, großes Projekt, gleiche Spec wie M5-09.4, mit und ohne die Änderung nacheinander gemessen): Start ca. 0,7 bis 0,9 s, App 781 bis 785 MB, beides unverändert. Inventar 1,53 bis 1,58 s mit wie ohne die Änderung (die 1,06 s aus M5-09.4 waren eine andere Lastlage des Rechners). Die Spec misst den Gewinn nicht: sie öffnet die Ansicht erst nach dem Inventar, so dass der Hintergrundaufbau dort nichts spart. Der Nutzen zeigt sich beim Wechsel in den Bereich nach einigen Sekunden.
- **Ehrlich:** Der E2E „Variablen sind beim Öffnen da“ ist mit einem kleinen Projekt nicht scharf trennend (auch ohne Hintergrundaufbau erscheint die Liste dort in unter 2 s); belegt ist das Verhalten durch die Unit-Tests von Dienst und Store.

### M8-07 · Baukasten: Palette und Rollen-Vorgaben lesbar machen
Art: Bug · Status: umgesetzt, manuelle Prüfung durch Kai offen · Aufwand: M · Braucht: M8-01
Ort: Bereich Baukasten › Palette (linke Spalte im Arbeitsbereich) und Eigenschaften (rechte Spalte), Abschnitt „Vorgaben der Role“

**Gemeldet**
> in der Ansicht "Baukasten" ist sie linke seitenleiste etwas schmal. jedenfalls die die besichnung der ansible module nicht lesbar, das zu wenig platz. auch ist der text in "Vorgaben der Rolle" pro zeile nicht lesbar, da zu wenig platz, villeich hilft hier eine andes layout bzw eine andere grafische anordung füe die beiden ähnlichen probleme

**Geklärt mit Kai (2026-12-14):** Layout **„gestapelt + verstellbar“**: Name in eigener Zeile über die volle Breite, Beschreibung bzw. Wert darunter, Aktionen als kleine Icon-Knöpfe; dazu lassen sich Palette und Eigenschaften mit dem Ziehgriff aus M8-01 breiter ziehen.

**Ist (nachgestellt 2026-12-14, Fenster 1280 × 800, Projekt mit einer Role `nginx` und fünf Vorgaben)**
- Palette: `w-64` (gemessen 248 px). Jeder Moduleintrag hat Name und Beschreibung **neben** den Knöpfen „+ Task“ und „Handler“; für den Modulnamen bleiben **41 px**, zu sehen ist „ansi…“. Auch „Block mit re…“ und „Tasks zusamm…“ sind abgeschnitten.
- Eigenschaften: `w-72`. In „Vorgaben der Role“ stehen Name, Wert und „Übernehmen“ in einer Zeile; der Name nimmt seine volle Breite, der Wert wird auf ein Zeichen gekürzt („8…“, „w…“), lange Namen laufen unter den Knopf.
- Dasselbe Muster im Abschnitt „Variablen“ darüber: Name fest `w-28` und abgeschnitten, das Wertfeld der Zeile „Neue Variable“ ist nur ein Zeichen breit.
- Links neben dem Baukasten liegt zusätzlich der Dateiexplorer (248 px); der Platz fehlt also an mehreren Stellen gleichzeitig.

**Erwartet**

*Palette (alle Arten von Einträgen: Module, Block, Handler, Roles, Snippets)*
- **Zeile 1:** kurzer Name (`copy`) gut lesbar, rechts daneben die Aktionen als **Icon-Knöpfe** (`+` = als Task einfügen, zweites Icon = als Handler; bei Block/Role entsprechend ein `+`). Jeder Icon-Knopf hat Tooltip und `aria-label` (die vorhandenen Texte `builder.addTask`/`builder.addHandler`).
- **Zeile 2:** Namensraum (`ansible.builtin`) gedämpft, nur bei Modulen.
- **Zeile 3:** Beschreibung über die volle Breite, bis zu zwei Zeilen, danach `…`; der volle Text im Tooltip.
- Der volle Modulname (`ansible.builtin.copy`) steht im Tooltip des Eintrags. Ziehen in den Ablauf funktioniert wie bisher.

*Eigenschaften › „Vorgaben der Role“*
- Je Vorgabe ein kleiner Block: **Zeile 1** Name in Monospace über die volle Breite (bricht an `_` um statt abzuschneiden), rechts ein Icon-Knopf „Übernehmen“ (`+`, Tooltip und `aria-label` mit `builder.role.take`). **Zeile 2** der Wert in Monospace über die volle Breite, bis zu drei Zeilen, danach `…` mit dem vollen Wert im Tooltip.

*Eigenschaften › „Variablen“ (gleiches Problem, gleiche Lösung)*
- Gesetzte Variable: Name als Beschriftung **über** dem Wertfeld, Wertfeld über die volle Breite, Löschen als Icon-Knopf neben dem Namen.
- „Neue Variable“: Name und Wert untereinander in voller Breite, „Hinzufügen“ darunter.

*Verstellbare Spalten*
- Palette (rechter Rand) und Eigenschaften (linker Rand) bekommen den **Ziehgriff aus M8-01**, mit Doppelklick auf den Rand für die Standardbreite. Die Breiten werden wie in M8-01 als persönliche Einstellung gespeichert (bzw. als verborgene Einträge der Registry, falls M8-02 schon fertig ist).
- Grenzen so, dass der Ablauf in der Mitte mindestens etwa 320 px behält.
- Die schmale Ansicht im Editor (Baukasten neben dem Code, `layout !== 'area'`, Seitenleiste `w-80` mit Reitern Formular/Palette) nutzt dieselben gestapelten Einträge; ob auch sie einen Ziehgriff bekommt, entscheidet der Agent nach Aufwand und hält es im Plan fest.

**Wo im Code**
- `src/renderer/src/components/builder/builder-view.tsx`: Spalten im Bereich Baukasten (`layout === 'area'`, ~Zeile 525: `w-64` Palette, `w-72` Eigenschaften), schmale Ansicht ~Zeile 579 (`w-80`).
- `src/renderer/src/components/builder/palette.tsx`: Einträge (`palette-entry`, ~Zeile 20 ff., und die anderen Eintragsarten darunter).
- `src/renderer/src/components/builder/role-form.tsx`: „Variablen“ (~Zeile 95) und „Vorgaben der Role“ (~Zeile 170).
- Ziehgriff: die Komponente aus M8-01.
- Vorhandene Tests mit Test-IDs, die erhalten bleiben sollen: `test/e2e/builder-area.spec.ts`, `builder-roles.spec.ts`, `builder.spec.ts` (`palette-entry`, `palette-add-task`, `palette-add-handler`, `role-offered`, `role-offered-take`, `role-variable`, `role-new-*`).

**Unteraufgaben**
- [x] M8-07.1 Palette: gestapelter Eintrag mit Icon-Knöpfen für alle Eintragsarten.
- [x] M8-07.2 Eigenschaften: „Vorgaben der Role“ und „Variablen“ gestapelt.
- [x] M8-07.3 Ziehgriff an Palette und Eigenschaften, Breiten speichern.

**Abnahme**
- [x] E2E bei 1280 × 800 **und** 900 × 600 mit offenem Dateiexplorer: Der kurze Modulname jedes sichtbaren Palette-Eintrags ist nicht abgeschnitten (`scrollWidth <= clientWidth`); Name und Wert jeder Rollen-Vorgabe sind vollständig oder mit Tooltip lesbar, der Wert zeigt mindestens die ersten 20 Zeichen.
- [x] E2E: Palette breiter ziehen → nach Neustart gleiche Breite; Doppelklick auf den Rand → Standardbreite.
- [x] Die vorhandenen Baukasten-E2E-Tests laufen weiter (Test-IDs bleiben).
- [x] Tastatur: Icon-Knöpfe sind per Tab erreichbar und haben eine Beschriftung (Komponententest).
- [ ] (manuell) Screenshots vorher/nachher bei 1280 × 800 in Hell und Dunkel; lange Namen wie `nginx_ssl_certificate_path` und Werte wie `/etc/ssl/certs/example.pem` sind lesbar.

**Umsetzung**
- Palette (`palette.tsx`): gemeinsamer Eintrag `EntryShell` für Module, Rollen, Block/Handler und Snippets; Name mit Icon-Knöpfen in einer Zeile, darunter Namensraum und Beschreibung (zwei Zeilen). Neues `ui/icon-button.tsx`.
- Eigenschaften (`role-form.tsx`): Variablen und „Vorgaben der Role“ gestapelt, Wert bis zu drei Zeilen mit Tooltip.
- Spalten verstellbar: Ziehgriff aus M8-01 (jetzt mit `edge`, auch für linke Ränder), Hook `use-resizable-width.ts` (auch vom Dateiexplorer genutzt), verborgene Einstellungen `builderPaletteWidth` (256) und `builderPropertiesWidth` (288), Mindestbreite 200 px, der Ablauf behält mindestens 320 px (bei 900 px Fensterbreite mit offenem Dateiexplorer ist die Eigenschaftenspalte deshalb auf 200 px begrenzt).
- Schmale Ansicht im Editor (`w-80`, Reiter): nutzt dieselben gestapelten Einträge, bekommt keinen Ziehgriff (Aufwand/Nutzen: die Breite hängt dort vom Editor-Seitenpanel ab; bei Bedarf eigene Aufgabe).
- Tests: `test/e2e/builder-readable.spec.ts` (1280 × 800 und 900 × 600, Ziehen, Neustart, Doppelklick), `palette.test.tsx`. Vor der Umsetzung war der Lesbarkeitstest rot, aber nur, weil die neuen Strukturen (Test-IDs) fehlten, nicht wegen einer gemessenen Abschneidung; die Abschneidung selbst stammt aus Kais Meldung und den Messwerten in „Ist“.

### M8-08 · Baukasten: neue Role mit Namen direkt aus der Palette anlegen
Art: Feature · Status: umgesetzt, manuelle Prüfung durch Kai offen · Aufwand: S · Braucht: –
Ort: Bereich Baukasten › Palette, Gruppe der Roles

**Gemeldet**
> wenn ich im baukasten eine neue rolle anlege, kann ich leider keinen namen vergben.

**Geklärt mit Kai (2026-12-14):** Gemeint ist der Knopf **„+ Role“** am Role-Eintrag der Palette.

**Ist**
- „+ Role“ (`palette.tsx`, `RoleEntry`, `data-testid="role-add"`) legt **keine neue** Role an. Er fügt eine **vorhandene** Role des Projekts (aus `roles/`) in `roles:` des Plays ein; der Name ist der der vorhandenen Role, eine Eingabe gibt es deshalb nicht.
- Eine neue Role entsteht heute nur im Dateiexplorer: Rechtsklick auf den Ordner `roles` › „Neue Rolle …“ (Namensdialog, IPC `createRole`) oder „Neue Rolle mit Assistent …“. Beides funktioniert, auch während der Bereich Baukasten offen ist (nachgestellt 2026-12-14). Im Baukasten selbst gibt es diesen Weg nicht, und dass „+ Role“ nur Vorhandenes einfügt, ist nicht zu erkennen.

**Erwartet**
- In der Palette steht über den vorhandenen Roles ein Eintrag **„Neue Role …“**.
- Ein Klick öffnet den **vorhandenen Namensdialog** (`explorer/name-dialog.tsx`, Typ `role`, mit derselben Prüfung `validRoleName` und dem Hinweistext) bzw. auf Wunsch den Assistenten (Link oder zweiter Knopf „Mit Assistent …“ im Dialog). Kein zweites Formular.
- Nach dem Anlegen wird die neue Role **gleich in den gewählten Play eingefügt und ausgewählt**, sodass rechts ihre Eigenschaften offen sind. Sie erscheint in der Palette und im Dateiexplorer.
- Der Knopf an vorhandenen Roles wird verständlicher beschriftet: **„Einfügen“** statt „+ Role“ (bzw. als Icon-Knopf mit Tooltip „Role nginx in den Play einfügen“, passend zu M8-07). Die Aktion bleibt gleich.
- Gibt es noch keinen Ordner `roles`, legt „Neue Role …“ ihn an (wie `createRole` es im Explorer tut, falls nicht: ergänzen).
- Ohne gewählten Play: Die Role wird angelegt, aber nicht eingefügt; ein kurzer Hinweis sagt, dass sie zum Einfügen in der Palette bereitsteht.

**Wo im Code**
- `src/renderer/src/components/builder/palette.tsx` (`RoleEntry`, Liste der Roles ~Zeile 235)
- `src/renderer/src/components/builder/builder-view.tsx` (`addRole`, ~Zeile 240)
- `src/renderer/src/components/explorer/name-dialog.tsx`, `role-assistant-form.tsx` (Dialoge, wiederverwenden)
- IPC `createRole` in `src/shared/ipc/contract.ts` (~Zeile 292); `validRoleName` in `src/shared/role.ts`
- `src/renderer/src/hooks/use-project-roles.ts` (Liste der Roles; muss die neue Role sofort enthalten)
- Texte `builder.role.*` in `de.json`/`en.json`

**Abnahme**
- [x] E2E: Bereich Baukasten, Play gewählt → „Neue Role …“ → Name `webserver` eingeben → `roles/webserver/` existiert, `- role: webserver` steht im Play, die Role ist ausgewählt und in der Palette gelistet.
- [x] E2E: ungültiger Name (z. B. mit Leerzeichen) → Hinweis, „Anlegen“ gesperrt; vorhandener Name → Fehlermeldung, nichts überschrieben.
- [x] E2E: Weg über den Assistenten aus dem Baukasten heraus funktioniert ebenso.
- [x] Vorhandene Tests in `builder-roles.spec.ts` laufen weiter (`role-add` bleibt als Test-ID).
- [ ] (manuell) Unterschied zwischen „Neue Role …“ und „Einfügen“ ist ohne Erklärung klar.

**Umsetzung**
- Palette: Eintrag „Neue Role …“ (`role-new`) über den vorhandenen Roles. Er öffnet den vorhandenen Namensdialog des Explorers (`NameDialog`, Typ `role`) mit dem neuen Knopf „Mit Assistent …“, der zum Assistenten wechselt. `NameDialog` und `RoleAssistantForm` melden die angelegte Role über `onRoleCreated`/`onCreated`; der Baukasten fügt sie in den Play ein (`insertRole`), sie ist danach ausgewählt.
- Der Knopf an vorhandenen Roles ist seit M8-07 ein Icon-Knopf mit Tooltip „Role nginx einfügen“ (`builder.role.addNamed`); ein eigenes Wort „Einfügen“ ist dadurch nicht mehr nötig.
- `useProjectRoles` liest die Liste neu, wenn sich der Dateibaum ändert; die neue Role steht sofort in der Palette.
- `createRole` (Hauptprozess) legt den obersten Ordner `roles` an, wenn er fehlt; für andere Ordner bleibt es bei „nicht gefunden“.
- Ohne Play: die Role wird angelegt, ein Hinweis (`builder.role.createdNoPlay`) sagt, dass sie in der Palette bereitsteht. Dieser Fall ist nur durch Lesen des Codes belegt, nicht durch einen E2E-Test (im Baukasten ohne Play gibt es keinen Weg, die Palette zu zeigen, ohne vorher ein Play anzulegen).
- Tests: `builder-new-role.spec.ts` (Name, ungültiger Name, vorhandener Name, Assistent), `palette.test.tsx`, `actions.test.ts`.

### M8-09 · Baukasten: Eigenschaften eines Plays sehen und bearbeiten
Art: Feature · Status: umgesetzt, manuelle Prüfung durch Kai offen · Aufwand: M · Braucht: –
Ort: Bereich Baukasten › Eigenschaften (rechte Spalte), wenn ein Play gewählt ist; ebenso in der schmalen Baukasten-Ansicht im Editor (Reiter Formular)

**Gemeldet**
> ich möchte in der rechten seitenleiste für jedes play die eigenschaften sehen und bearbeiten wie name, become, hosts. und was noch sinnvoll wäre

**Ist**
- Ist ein Play gewählt, zeigt die rechte Spalte nur den Hinweis „Wähle einen Baustein, um seine Felder zu bearbeiten“ (`builder-view.tsx`, `formPanel`: Plays und `raw` fallen auf `builder.pick`). Name und `hosts` sieht man nur als Text bzw. Chip im Ablauf (`block-tree.tsx`, ~Zeile 137); ändern geht nur im YAML.
- Für Tasks gibt es das schon: `TaskForm` mit den Schlüsselwörtern aus `TASK_FIELDS` (`src/shared/blocks/form.ts`: `name`, `when`, `loop`, `become`, `tags`, `notify`, `register`) und dem Bedienelement `Field` je Art (`text`, `bool`, `int`, `choice`, `list`, `dict` …). Schreiben läuft über `applyField`/`setValue`/`removeKey` (`src/shared/blocks/operations.ts`), die Kommentare und Reihenfolge im YAML erhalten.

**Erwartet**
- Ein **`PlayForm`** in der rechten Spalte, sobald ein Play gewählt ist, gebaut aus denselben Teilen wie `TaskForm` (`Field`, `applyField`). Eine Liste `PLAY_FIELDS` in `src/shared/blocks/form.ts` beschreibt die Felder, wie `TASK_FIELDS` es für Tasks tut.
- **Immer sichtbar** (Gruppe „Allgemein“):

  | Schlüssel | Art | Hinweis |
  | --- | --- | --- |
  | `name` | Text | |
  | `hosts` | Text mit Vorschlägen | Vorschläge aus dem Inventar (Gruppen und Hosts, `all`); darunter „trifft n Hosts“, berechnet mit dem vorhandenen `hostsOfPattern` (`src/shared/environments.ts`). Ist das Muster eine geschützte Umgebung, zeigt das Feld deren Farbe wie der Umgebungsrahmen. |
  | `become` | Schalter | |
  | `become_user` | Text | nur aktiv, wenn `become` an ist |
  | `gather_facts` | Schalter | Standard „an“ als Hinweis, nicht geschrieben |
  | `tags` | Liste | |

- **Aufklappbare Gruppen** für den Rest, zu, solange keiner ihrer Schlüssel gesetzt ist; eine Gruppe mit gesetzten Schlüsseln ist offen:
  - **Rechte und Verbindung:** `become_method` (Auswahl: `sudo`, `su`, `doas`, `runas`, frei eingebbar), `remote_user`, `connection`, `port`, `timeout`.
  - **Ablauf:** `serial` (Zahl, Prozent oder Liste), `strategy` (Auswahl: `linear`, `free`, `host_pinned`), `order` (Auswahl: `inventory`, `reverse_inventory`, `sorted`, `reverse_sorted`, `shuffle`), `max_fail_percentage`, `any_errors_fatal`, `force_handlers`, `ignore_unreachable`, `throttle`.
  - **Prüfmodus:** `check_mode`, `diff`.
  - **Variablen:** `vars` (Schlüssel/Wert-Liste wie „Variablen“ der Role in M8-07, gestapelt), `vars_files` (Liste von Pfaden mit Sprung zur Datei).
  - **Erweitert:** `environment` (dict), `module_defaults` (dict), `collections` (Liste).
- Jedes Feld hat einen kurzen Hinweistext (i18n de/en); wo Ansible einen Standard hat, steht er als Platzhalter und wird **nie** ins YAML geschrieben. Ein geleertes Feld entfernt den Schlüssel (`removeKey`).
- **Schlüssel, die das Formular nicht kennt,** stehen unter „Weitere Schlüssel“ nur lesend, mit dem Hinweis, sie im YAML zu bearbeiten. Abschnitte des Plays (`tasks`, `handlers`, `roles`, `pre_tasks`, `post_tasks`) gehören nicht ins Formular; sie sind der Ablauf.
- Jinja-Werte (`{{ … }}`) bleiben in jedem Feld möglich und werden nicht als Fehler gewertet (wie bei Tasks über `isJinja`).
- Änderungen erscheinen sofort im Ablauf (Name, `hosts`-Chip) und im Live-YAML; Rückgängig im Editor nimmt sie zurück.
- Layout gestapelt wie in M8-07 (Beschriftung über dem Feld), damit es in der schmalen Spalte lesbar bleibt.

**Wo im Code**
- `src/renderer/src/components/builder/builder-view.tsx` (`formPanel`, Auswahl des Formulars je Block-Art)
- `src/renderer/src/components/builder/task-form.tsx` (`Field`, Aufbau als Vorlage; ggf. `Field` in eine eigene Datei ziehen)
- `src/shared/blocks/form.ts` (`TASK_FIELDS`, `FormField`, `applyField`, `taskValues` → Gegenstück `playValues`)
- `src/shared/blocks/operations.ts` (`setValue`, `setStructured`, `removeKey`)
- `src/shared/environments.ts` (`hostsOfPattern`, `environmentStyle`), Inventar über `useInventoryModel` (`hooks/use-environments`)
- `src/renderer/src/components/builder/block-tree.tsx` (Anzeige im Ablauf)

**Unteraufgaben**
- [x] M8-09.1 `PLAY_FIELDS` und `playValues` in `src/shared/blocks/form.ts`, mit Gruppen und Standardwerten als Hinweis.
- [x] M8-09.2 `PlayForm` mit Gruppen, „Weitere Schlüssel“ und Anbindung in `builder-view.tsx` (Bereich und schmale Ansicht).
- [x] M8-09.3 `hosts`-Feld mit Vorschlägen aus dem Inventar, Trefferzahl und Umgebungsfarbe.
- [x] M8-09.4 `vars` und `vars_files` als eigene Bedienelemente.

**Abnahme**
- [x] Unit-Test: `playValues` liest alle Felder aus `PLAY_FIELDS`; unbekannte Schlüssel landen in „weitere“, Abschnitte (`tasks` …) nicht.
- [x] Unit-Test: Feld setzen, ändern, leeren → YAML enthält bzw. verliert genau diesen Schlüssel; Kommentare und Reihenfolge bleiben (gegen ein Playbook mit Kommentaren).
- [x] Unit-Test: Standardwerte werden nie geschrieben; Jinja-Werte gelten als gültig.
- [x] Komponententest: `become_user` ist bei `become` aus gesperrt; eine Gruppe mit gesetztem Schlüssel ist offen.
- [x] E2E: Play wählen → Name ändern, `hosts` aus den Vorschlägen wählen (Trefferzahl stimmt mit dem Inventar), `become` an, `become_user: root` → Live-YAML und Ablauf zeigen es; Speichern → Datei enthält es; Rückgängig im Editor nimmt die letzte Änderung zurück.
- [ ] (manuell) Ein echtes Playbook mit vielen Play-Schlüsseln öffnen: alles wird richtig angezeigt, nichts geht beim Speichern verloren.

**Umsetzung**
- `src/shared/blocks/form.ts`: `PLAY_FIELDS` (mit Gruppen und Standardwerten als Hinweis), `PLAY_SECTIONS`, `playValues` (bekannte Schlüssel, „weitere“, ohne Abschnitte), `isOn`; `FormField` bekam `free` (frei eingebbare Auswahl, `become_method`) und `typed` (`serial: 2` als Zahl, `30%` als Text).
- `components/builder/form-field.tsx` (das `Field` aus dem `TaskForm`, jetzt gemeinsam; neu: `disabled`, `extra`, `suggestions`) und `play-form.tsx` (Gruppen als `<details>`, offen wenn ein Schlüssel gesetzt ist; `hosts` mit Vorschlägen aus dem Inventar, Trefferzahl und Umgebungsfarbe; `vars` gestapelt mit Hinzufügen/Entfernen; `vars_files` mit Sprung zur Datei; „Weitere Schlüssel“ nur lesend). Angebunden in `builder-view.tsx` für beide Ansichten (Bereich und schmale Ansicht), weil beide `formPanel` benutzen.
- Geschrieben wird über `applyField` (Operationen aus `operations.ts`): Kommentare und Reihenfolge bleiben (Unit-Test mit Kommentaren), ein geleertes Feld entfernt den Schlüssel, ein Standard wird nie geschrieben.
- `vars` wird als Mapping im Flow-Stil geschrieben (`setStructured`, wie die anderen Listen und Mappings des Formulars); bestehende Kommentare innerhalb des alten `vars`-Blocks gehen dabei verloren.
- Tests: `form.test.ts`, `play-form.test.tsx`, `test/e2e/builder-play.spec.ts`. Das „Rückgängig im Editor“ ist nicht eigens im E2E des Plays geprüft; die gemeinsame Schreibstelle (`edit`) ist durch `builder-sync.spec.ts` abgedeckt.

### M8-10 · Scrollbars im Stil der App, unabhängig vom Betriebssystem
Art: Feature · Status: umgesetzt, manuelle Prüfung durch Kai offen · Aufwand: S · Braucht: –
Ort: überall: Dateiexplorer, Arbeitsbereich (alle Bereiche), Seitenpanel, Dialoge, Menüs, Editorfläche, Terminal

**Gemeldet**
> ich möchte das die scrollbars immer passen zur oberflächte des porgramms ist und nicht abhänig vom os

**Ist**
- Für die normalen Oberflächen gibt es **keine eigene Gestaltung** der Scrollbars (kein `::-webkit-scrollbar`, kein `scrollbar-color` in `src/renderer/src/styles/globals.css` oder anderswo). Chromium in Electron zeichnet deshalb die Scrollbars des Systems: unter macOS je nach Systemeinstellung ausblendend oder dauerhaft, unter Windows und Linux breite graue Balken, die im dunklen Theme hell herausstechen.
- **Editorfläche** (Monaco) und **Terminal** (xterm 6) zeichnen eigene Scrollbars; deren Farben kommen aus ihren Themes (`src/renderer/src/editor/monaco.ts`, `darkTheme`/`lightTheme`; `components/terminal/terminal-pane.tsx`, `DARK`/`LIGHT`, und `recording-player.tsx`). Dort sind heute keine Scrollbar-Farben gesetzt, sie folgen also den Vorgaben der Bibliotheken.

**Erwartet**
- **Ein Aussehen überall,** in Hell und Dunkel, auf macOS, Windows und Linux gleich:
  - schmal (etwa 10 px), Spur durchsichtig, Griff in einer gedämpften Farbe aus den vorhandenen Tokens (z. B. `--muted-foreground` mit geringer Deckkraft), beim Überfahren und Ziehen kräftiger;
  - abgerundeter Griff mit etwas Abstand zum Rand, keine Pfeilknöpfe, Ecke (`::-webkit-scrollbar-corner`) durchsichtig;
  - immer vorhanden, wenn es etwas zu scrollen gibt (kein Verschwinden je nach macOS-Einstellung), damit man sieht, dass eine Liste weitergeht.
- **Umsetzung für normale Oberflächen:** globale Regeln in `globals.css` über `::-webkit-scrollbar` und Verwandte, mit CSS-Variablen (z. B. `--scrollbar-thumb`, `--scrollbar-thumb-hover`) in `:root` und `.dark`. **Nicht** zusätzlich `scrollbar-color`/`scrollbar-width` setzen: in Chromium schalten diese die `::-webkit-scrollbar`-Regeln ab. Der Agent prüft das in der Electron-Version des Projekts und hält die Wahl in DECISIONS.md fest.
- **Editorfläche:** Monaco-Themes bekommen `scrollbarSlider.background`, `scrollbarSlider.hoverBackground`, `scrollbarSlider.activeBackground` aus denselben Werten; die Breite (`scrollbar.verticalScrollbarSize`/`horizontalScrollbarSize`) wird angeglichen. Gilt für alle Monaco-Instanzen (Editor, Live-YAML im Baukasten, Diff in der Git-Ansicht).
- **Terminal und Aufzeichnungs-Player:** xterm-Themes bekommen `scrollbarSliderBackground`, `scrollbarSliderHoverBackground`, `scrollbarSliderActiveBackground` mit denselben Werten.
- Die Farben stehen an **einer** Stelle (Tokens in `globals.css`); Monaco und xterm lesen sie von dort (z. B. über `getComputedStyle`) oder aus einer gemeinsamen Konstante, damit ein Theme-Wechsel alle drei gleichzeitig umstellt.
- Der Wechsel Hell/Dunkel stellt alle Scrollbars sofort um, ohne Neuladen.

**Wo im Code**
- `src/renderer/src/styles/globals.css` (Tokens in `:root` und `.dark`, Basisregeln)
- `src/renderer/src/editor/monaco.ts` (Themes, Editor-Optionen)
- `src/renderer/src/components/terminal/terminal-pane.tsx`, `recording-player.tsx` (xterm-Themes)
- Mockups: `docs/mockups` (Farbwerte der Oberfläche, siehe auch [UI-mockup-angleichung.md](UI-mockup-angleichung.md))

**Abnahme**
- [x] E2E: In einem langen Inhalt (z. B. Bereich Einstellungen bei kleinem Fenster, Dateiexplorer mit vielen Dateien) hat die Scrollbar die erwartete Breite und Griffarbe aus den Tokens (berechneter Stil des Pseudoelements bzw. Screenshot-Vergleich), in Hell und Dunkel.
- [x] Komponententest oder Unit-Test: Monaco- und xterm-Themes enthalten die Scrollbar-Farben, und diese stimmen mit den Tokens überein.
- [ ] (manuell) Auf macOS mit der Systemeinstellung „Scrollbalken: immer“ **und** „beim Scrollen“, sowie unter Linux (und Windows, falls verfügbar): überall dasselbe Aussehen; Editorfläche, Terminal und Listen passen zueinander; in Hell und Dunkel.

### M8-11 · Graph mit Abstand zum Rand einpassen
Art: Bug · Status: umgesetzt, manuelle Prüfung durch Kai offen · Aufwand: S · Braucht: –
Ort: Bereich Variablen, Reiter Graph

**Gemeldet**
> In der Ansicht Variablen, bei Graph, möchte ich per default immer den zoom eingestellt haben das um die objekte immer ein optische ein spalt zum Randes des Graph View ist,

**Ursache:** `fitViewOptions.padding` war `0.15`. In der eingesetzten Version von React Flow ist eine Zahl ein Pixelwert; `0.15` wurde zu 0 abgerundet, der Graph lag links und rechts am Rand.
**Umsetzung:** `padding` ist jetzt 48 px (`FIT_PADDING` in `graph-panel.tsx`).

- [x] E2E (`variables-graph.spec.ts`): Abstand zu allen vier Rändern mindestens 30 px, bei wenigen Variablen und bei 300 (vorher 0 px).
- [ ] (manuell) Sieht der Abstand in der App richtig aus (auch mit geöffnetem Server-Panel)?

**Umsetzung**
- `globals.css`: Tokens `--scrollbar-size`, `--scrollbar-thumb`, `-hover`, `-active` in `:root` und `.dark`; Regeln über `::-webkit-scrollbar` und Verwandte (10 px, durchsichtige Spur, abgerundeter Griff mit 2 px Abstand, ohne Pfeilknöpfe, Ecke durchsichtig). Die Wahl gegen `scrollbar-color` steht in DECISIONS.md.
- Editor und Terminal: `src/shared/scrollbar.ts` hält Breite und Farben; die Monaco-Themes (`editor/themes.ts`), die Größen der Editorfläche (`monaco-host.tsx`) und die xterm-Themes (`styles/terminal-theme.ts`, auch im Aufzeichnungs-Player) lesen sie dort. Die Git-Ansicht zeigt Unterschiede als HTML (kein Monaco), sie erbt die globalen Regeln.
- Tests: `test/integration/scrollbar-tokens.test.ts` (Tokens in der CSS-Datei gleich den Konstanten, kein `scrollbar-color`), `styles/scrollbar.test.ts` (Monaco- und xterm-Themes), `test/e2e/scrollbars.spec.ts` (berechneter Stil des Pseudoelements in Hell und Dunkel, ohne Neuladen).
- Abweichung: Die Tokens stehen in `globals.css` **und** als Konstante (Monaco und xterm können CSS-Variablen nicht für beide Themes gleichzeitig lesen); der Test hält beide gleich.
- Screenshots (macOS, dunkel) zeigen schmale, abgerundete Griffe in den Einstellungen und im Editor.

## Offene Fragen an Kai

- **M8-03:** „Nur Dateien im Projekt“ (`files.autoSaveWorkspaceFilesOnly`) ist nicht gebaut, weil der Editor nur Dateien im Projektordner öffnen kann und die Option wirkungslos wäre. Soll sie entfallen (Vorschlag) oder doch kommen?
- **M8-xx (manuell):** Alle Aufgaben tragen den Status „umgesetzt, manuelle Prüfung durch Kai offen“; die Punkte mit „(manuell)“ in den Abnahmen prüft Kai in der laufenden App.

## Nachträge

_Was beim Umsetzen auffällt, aber nicht zur Aufgabe gehört._
