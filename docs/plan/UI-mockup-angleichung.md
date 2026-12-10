# UI · Oberfläche an die Mockups angleichen

Zurück zur [Übersicht](README.md) · Mockups: [docs/mockups](../mockups/README.md)

Stand: 2026-12-05 · Branch: `feature/ui-mockup-angleichung` (von `dev`)

## Ziel

Die Oberfläche folgt Aufbau, Farben und Schrift der Mockups. Hell und Dunkel bleiben beide erhalten. Das Mockup ist nur dunkel gezeichnet, das helle Theme leitet seine Werte daraus ab. Es kommt keine neue Funktionalität dazu, nur Optik und Aufbau. Ansichten, die erst in M3/M4 entstehen, bekommen Icon, Menüpunkt und einen Hinweis „soll gebaut werden".

## Entscheidungen (Kai, 2026-12-05)

- Alle Änderungen landen auf einem Branch `feature/ui-mockup-angleichung`, abgezweigt vom aktuellen `dev`.
- Hell/Dunkel-Theme bleibt.
- Icons und Menüs für noch nicht gebaute Ansichten werden angelegt, mit Hinweis „soll gebaut werden" in der Ansicht und im Tooltip.
- Normale Fensterleiste (keine eigene Titelleiste), aber passend zum Theme hell/dunkel.
- Reihenfolge: Fundament → Shell → Editor/Explorer → Ansichten.
- Jeder große Schritt (UI-01 bis UI-05) läuft über einen eigenen Pull Request, der immer auf `feature/ui-mockup-angleichung` zielt, nicht auf `dev`. Jeder Schritt bekommt dafür einen Arbeitsbranch `task/UI-0x-<kurzname>`, abgezweigt vom Redesign-Branch.

## Schritte

### UI-01 · Design-Fundament
- Tokens in `globals.css` an die Mockup-Werte angleichen (Dunkel: Hintergrund `#0f1115`, Leiste `#0b0d10`, Panel `#161a21`, Rahmen `#262c36`, Muted `#8b93a1`, Aktiv `#23303a`). Helle Werte daraus ableiten.
- Inter und JetBrains Mono lokal einbinden (offline, kein Google-Fonts-Aufruf). Monaco auf JetBrains Mono.
- Gemeinsame Bausteine: Aktiv-Zustand mit Türkis-Strich, Fokus, Abstände, Radien, kleine Marken (Badge).
- **Abnahme:** Screenshots vorher/nachher in Hell und Dunkel; alle Tests grün.

### UI-02 · Fensterleiste im Theme
- `nativeTheme.themeSource` im Hauptprozess an die Theme-Einstellung koppeln (`light`/`dark`), beim Start und bei jedem Wechsel. Kein neuer IPC-Aufruf nötig: der Wechsel läuft schon über `settings.update`.
- Hintergrundfarbe des Fensters (`backgroundColor`) passend setzen, damit es beim Start nicht blitzt.
- Prüfen, wie weit die native Leiste je Plattform mitzieht (macOS ja, Windows 11 meist ja, Linux je nach Desktop). Ergebnis in DECISIONS.md.
- **Abnahme:** E2E-Test für `themeSource` und Hintergrund. Manuell geprüft nur auf macOS; Windows und Linux offen (Kai, 2026-12-05: so festhalten).

### UI-03 · Shell-Umbau
- Kopfleiste (40 px): Logo, „Playwerk.", Projekt und Pfad der offenen Datei, Ziel-Host-Auswahl, „Check (--diff)", „▶ Ausführen". Die Knöpfe nutzen die vorhandene Run-Logik und die Run-Bestätigung (M2-08).
- Sidebar als Icon-Leiste (52 px) mit Tooltips und `aria-label`. Einstellungen und Theme-Umschalter unten.
- **Abweichung (UI-03):** Der Abschnitt „Projekt" bleibt als erster Eintrag der Icon-Leiste. Er enthält den Umgebungs-Editor (M2-07), die Projektdaten und die zuletzt geöffneten Projekte; ohne ihn wären diese Funktionen nicht mehr erreichbar.
- Icons für noch nicht gebaute Ansichten (Module, Baukasten, Vault; der Host-Explorer ist die bestehende Ansicht „Variablen"): Menüpunkt vorhanden, Ansicht zeigt einen Platzhalter mit Text „Soll gebaut werden" und Verweis auf den Plan (M3-08/M3-10, M4-02/M4-03; Vault: Entwurf in [M7-vault-ansicht.md](M7-vault-ansicht.md), noch nicht beschlossen). Ein gemeinsames `PlannedView`-Bauteil.
- Navigation-Store um die neuen Abschnitte erweitern; E2E-Selektoren über `data-testid` anpassen.
- **Abnahme:** Alle Ansichten erreichbar, Tastatur und Screenreader-Beschriftung geprüft, Tests grün.

### UI-04 · Editor und Explorer
- Tab-Leiste: Türkis-Strich oben am aktiven Tab, Mockup-Abstände.
- Explorer: Überschrift in Großbuchstaben (Text bleibt „Dateien", damit Beschriftungen und Tests gleich bleiben), Git-Marke, Vault-Marke, aktive Zeile mit Türkis-Strich. Unten Branch und Anzahl der Änderungen. **Nicht umgesetzt:** die Zeile „Collections: …", weil die App die installierten Collections noch nicht kennt.
- Rechtes Seitenpanel (schließbar): Tab „Lint" zeigt die Befunde der offenen Datei mit Knopf „Datei prüfen" (vorhandener Check), Tab „KI-Suche" als Platzhalter („soll gebaut werden", M3-10).
- Nicht Teil dieses Schritts: Doku-Block und Gerendert/Roh (M2-05).

### UI-05 · Ansichten angleichen
Je ein Commit-Block pro Ansicht, jeweils Mockup gegen Ist-Stand:
1. Run (UI-05a): Formular als waagerechte Leiste, Task × Host-Matrix mit farbigen Zählern, Statusfarben aus den Tokens, Laufanzeige in der Kopfleiste. **Noch offen** aus Run.dc: eigener Diff-Bereich neben der Matrix (der Diff steht weiter in der Task-Liste darunter), unteres Ausgabe-Panel mit Tabs (ansible-lint, Molecule, Verlauf; Molecule und Verlauf sind M4-05 und später), Vault-ID-Hinweis in der Leiste. RunBestaetigen.dc und SecretScanner.dc folgen in einem eigenen PR (UI-05b)
2. Inventar (UI-05c): Werkzeugleiste im Mockup-Stil (Suche links) und eine zweite Darstellung als Serverliste (Status-Punkt, Server, Adresse, Gruppen als Chips, Umgebung zuerst), umschaltbar Baum/Liste; der Baum bleibt Standard, weil Gruppen anlegen, verschieben und umbenennen daran hängen. **Nicht gebaut, gehört zu M3:** Spalten CPU/RAM/Disk und „Letzter Check, automatisch alle 15 Min." (M3-06/07), Terminal mit Aufzeichnung, Datei hochladen, Logs, Systeminfo (M3-01 bis M3-03). **Nebenbefund, hier mitbehoben:** Die Farben der Umgebungen (`environmentStyle`) wurden nie erzeugt, weil Tailwind `src/shared` nicht scannte; Punkte und Schutzrahmen waren ungefärbt. Behoben mit `@source` in globals.css, abgesichert durch einen E2E-Test
3. Variablen: Variablen.dc
4. Einstellungen und Dialoge

## Absicherung
- Playwright-Screenshots je Schritt, Hell und Dunkel, in der PR-Beschreibung.
- `npm run typecheck`, `npm run lint`, `npm test` und E2E grün.
- Neue Texte nur über i18n (de.json, en.json).

## Ablauf je Schritt
1. `task/UI-0x-<kurzname>` vom aktuellen `feature/ui-mockup-angleichung` abzweigen.
2. Umsetzen, Tests und Screenshots (Hell/Dunkel) erstellen.
3. Pull Request mit Ziel `feature/ui-mockup-angleichung`; Merge erst bei grüner CI.
4. Nächster Schritt startet vom aktualisierten Redesign-Branch.

## Abschluss
Sind alle Schritte im Redesign-Branch, wird er in einem abschließenden PR nach `dev` geführt. Dieser PR wird von Kai freigegeben, nach manueller Durchsicht der laufenden App.
