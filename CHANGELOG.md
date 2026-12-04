# Changelog

Alle wichtigen Änderungen an Playwerk. Format nach [Keep a Changelog](https://keepachangelog.com/de/1.1.0/).

## [0.2.0] – noch nicht veröffentlicht

„Woher kommt was“: für jeden Server sehen, welcher Wert gilt und aus welcher Datei er kommt.

### Neu

- **Variablen:** Bereich „Variablen“: für einen Server jede Variable mit Gewinner, Quelle (Datei und Zeile), den Definitionen, die sie überdeckt, und der Begründung nach Ansibles 22 Präzedenzstufen. Sprung in den Editor, Suche und Filter. Die Auflösung ist gegen `ansible-inventory --host` geprüft.
- **Live-Werte:** Auf Knopfdruck die Werte, die Ansible selbst meldet, im Vergleich mit den Dateien (gleich, abweichend, Ausdruck, nur live). Optional im Kontext eines Plays, ohne Aufgaben des Projekts auszuführen. Facts eines Servers mit Suche, Zeitpunkt und Zwischenspeicher.
- **Vault-Werte** bleiben in der Live-Ansicht verdeckt, bis man sie anzeigt; Werte, die aus einer Vault-Datei stammen könnten, werden vom Hauptprozess zurückgehalten.
- **Variablen-Bibliothek:** alle Variablen mit Beschreibung, Typ, Definitionen, Verwendungen und betroffenen Servern; undokumentierte hervorgehoben; Beschreibungen werden kommentarerhaltend in `meta/argument_specs.yml` der Rolle oder `docs/variables.yml` geschrieben.
- **Doku im Text:** `#|`-Kommentare über einer Variable sind Markdown-Doku und erscheinen im Hover.
- **Umgebungen:** Farbe und Schutzstufe je Umgebung (`.playwerk/project.json`), überall sichtbar, wo man mit dem Server arbeitet; ein echter Lauf auf eine geschützte Umgebung verlangt, ihren Namen einzutippen, und zeigt vorher, was ein Check ändern würde.
- **Secret-Scanner:** findet Geheimnisse im Klartext, verschlüsselt sie mit einem Klick oder legt begründete Ausnahmen an; ein Git-Hook (`pre-commit`) hält Commits mit Geheimnissen auf.
- **App-Icon** im Fenster und im Dock.

### Geändert

- **Speicherziel** für alle Prozesse von 1 GB auf 1,5 GB angehoben (Entscheidung von Kai).

### Bekannt

- Kein Graph der Herkunft und kein Hover „gilt für diese Hosts“ im Editor; `#|`-Blöcke erscheinen als Rohtext, gerendert nur im Hover.
- Live-Werte im Play-Kontext laden die Rollen des Plays nicht (würde Aufgaben ausführen); die Oberfläche bietet noch keine Play-Auswahl.
- Werte aus Vault-Dateien, die Ansible 2.22 als `$REDACTED$` meldet, lassen sich nicht anzeigen.
- Ein voller Facts-Lauf dauert auf macOS rund 36 s.
- Windows/WSL2 weiterhin nicht auf echter Hardware geprüft; siehe 0.1.0.

## [0.1.0] – noch nicht veröffentlicht

Der erste arbeitsfähige Stand: Ein Ansible-Projekt öffnen, bearbeiten, prüfen und ausführen, ohne das Terminal.

### Neu

- **Projekt:** Ordner öffnen (Dialog, Ziehen und Ablegen, zuletzt geöffnet), Projektkonfiguration in `.playwerk/project.json`, Explorer mit Git-Status, Anlegen, Umbenennen, Löschen (in den Papierkorb).
- **Editor:** Tabs, Monaco mit YAML- und Jinja2-Hervorhebung, sicheres Speichern mit Schutz gegen Änderungen von außen.
- **Hilfe beim Schreiben:** Language Server (Hover, Vervollständigung, Diagnosen), Hover aus `ansible-doc` auch ohne Server, Prüfung von Parameternamen, Sprung zu Rollen und Includes.
- **Vault:** Entsperren pro Vault-ID, Schlüsselbund des Systems (`safeStorage`) oder nur für die Sitzung, Vault-Dateien bearbeiten (Klartext nur im Speicher), eingebettete `!vault`-Werte anzeigen und neu verschlüsseln. Das Passwort steht in keiner Datei, keinem Argument und keinem Log.
- **Inventar:** Gruppenbaum und Hosts mit den Variablen, die Ansible meldet; Hosts und Gruppen anlegen, ändern, verschieben, entfernen (mit Vorschau als Diff, Kommentare und Reihenfolge bleiben); INI-Inventare lesen und nach YAML umwandeln.
- **Verbindungstest:** Host, Gruppe oder alle; Ursache in Alltagssprache mit Lösungshinweis, Original-Meldung aufklappbar.
- **Prüfen:** `ansible-lint` und Syntax-Check mit Liste der Befunde, Sprung in den Editor und Markierung im Text.
- **Ausführen:** Check mit Diff und Run mit Live-Ansicht, Log, Zusammenfassung pro Host, Abbruch (beendet auch Ansibles Arbeitsprozesse), „erst Check, dann Run“, Benachrichtigung bei Ende im Hintergrund.
- **Umgebung:** Erkennung von Ansible, Anleitung und Installation, Reparatur.

### Bekannt

- **Windows/WSL2:** Controller, Pfadübersetzung und Erkennung sind gebaut und getestet (mit einem Ersatz für `wsl.exe`), aber auf echtem Windows nicht gelaufen und nicht gemessen. Der Vault funktioniert unter WSL noch nicht (Passwortkanal ist ein Unix-Socket). Siehe `docs/DECISIONS.md`.
- **Speicher:** Nach dem ganzen Gesamtszenario: macOS rund 880 MB (App 500 MB, Hilfsprozesse wie der Language Server 385 MB); **auf Linux (CI) rund 1,4 GB** (App 630 MB, Hilfsprozesse 750 MB) und damit unter dem inzwischen auf 1,5 GB angehobenen Ziel für alles (vorher 1 GB). Die App selbst bleibt darunter; die Hilfsprozesse (Language Server, Ansible-Werkzeuge) sind es, die das Ziel reißen. Offen, nicht verdeckt: siehe `docs/DECISIONS.md`.
- **Inventar:** Hosts werden über Gruppen im Formular verschoben, nicht per Drag & Drop.
- **Gepackt:** Ausführrecht des Vault-Client-Skripts im gepackten Programm ist nicht geprüft.
