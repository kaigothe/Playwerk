# Changelog

Alle wichtigen Änderungen an Playwerk. Format nach [Keep a Changelog](https://keepachangelog.com/de/1.1.0/).

## [0.3.0] – nicht veröffentlicht (Entwurf; Version und Tag setzt Kai)

„Am Server“: Terminal, Auslastung, Hintergrundbetrieb und Suche, die Alltagssprache versteht.

### Neu

- **Terminal pro Server:** `zsh` über SSH (Rückfall auf die Standard-Shell des Servers), mehrere Terminals je Server, in der Farbe der Umgebung, bei geschützten Servern mit Bestätigung. Zugang aus dem Inventar, aus dem Host-Explorer und aus der Befehlspalette. Verbindungen lassen sich je Server und alle auf einmal trennen (Menü und Statusleiste). Verbindungsdaten aus dem Inventar, `~/.ssh/config` und den Standardwerten (mit Herkunft je Wert); Anmeldung mit SSH-Agent, Schlüsseldatei (Passphrase auf Wunsch im Schlüsselbund) oder Passwort; `ProxyJump` auch mehrstufig; Host-Schlüssel werden beim ersten Mal erfragt und danach gegen `known_hosts` geprüft.
- **Aufzeichnung** der Terminal-Sitzungen, lokal und nie im Repository: Liste, Wiedergabe, Export, einstellbare Aufbewahrung; bei geschützten Servern standardmäßig an.
- **Systeminfo und Auslastung:** feste Daten aus den Facts, dazu Last, Speicher und Festplatten (von Linux-Servern) auf Knopfdruck; auf Wunsch alle 5 Minuten gemessen (nur die gewählten Server) mit 24-Stunden-Diagramm. Warnungen (Benachrichtigung) mit einstellbaren Grenzen für Festplatte, Arbeitsspeicher und Dauerlast der CPU, je mit eigenem Schalter.
- **Tray und Hintergrund:** Playwerk läuft nach dem Schließen des Fensters im Tray weiter (abschaltbar); Menü mit Fenster öffnen, den letzten fünf Benachrichtigungen (ein Klick führt zum passenden Ort), Pausieren und Beenden; Start beim Anmelden (abschaltbar).
- **Modul-Explorer:** alle Module und Plugins, die `ansible-doc` kennt, mit Stichwortsuche, Dokumentation und „in den Editor einfügen“ (das Beispiel aus der Dokumentation, am Cursor, mit der richtigen Einrückung).
- **KI-Suche im Modul-Explorer:** „Datei auf Server kopieren“ findet `copy`. Ein kleines Modell (bekko-embedding a8m, MIT-Lizenz) läuft auf dem eigenen Rechner in einem eigenen Prozess, nichts wird gesendet; einmal 164 MB, geladen beim ersten Öffnen des Modul-Explorers (mit Fortschritt und Abbrechen). In den Einstellungen abschaltbar, testbar und löschbar. Gemessen: 25 von 30 Alltagsanfragen finden das richtige Kernmodul unter den ersten 5, Antwort in unter 110 ms.
- **Template-Vorschau:** eine Jinja-Vorlage für einen Server gerendert, Fehler mit Zeile, Diff zu der Datei auf dem Server (ändert nichts).
- **Jinja-Spielwiese:** Ausdrücke und Templates mit den Variablen eines Servers (oder eigenen) auswerten, mit Verlauf und Vervollständigung von Variablen- und Filternamen.
- **Befehlspalette** (Strg/Cmd+K): Befehle, Dateien, Server und Module.
- **Projektbaum:** Kontextmenü (Neu, Kopieren, Ausschneiden, Umbenennen, Löschen, im Dateimanager zeigen, neue Rolle), Mehrfachauswahl und Verschieben per Drag and drop.
- **Editor:** automatisches Speichern (wie in VS Code einstellbar), Dokumentationskommentare (`#|`) im Stil von Xcode, ansible-lint prüft sie nicht, der Language Server erfährt vom Speichern.

### Geändert

- Das Ziel für den Speicher im Tray-Betrieb ohne Fenster ist 350 MB (vorher 200), das Gesamtbudget bleibt 1,5 GB.
- Der Zwischenspeicher des Modulindex wurde in Tests in den echten Datenordner geschrieben; der Pfad wird jetzt erst beim Gebrauch berechnet.

### Bekannt

- Die KI-Suche liegt bei der vollen Ansible-Installation (9 300 Einträge) nur knapp über dem Ziel (83 % statt 80 %); Unsinnsanfragen können einige zufällige Module mit dem Kennzeichen „KI“ liefern.
- Im Tray-Betrieb ohne Fenster braucht die App auf macOS rund 350 MB (der GPU-Prozess bleibt); auf Linux misst der Working Set mehr, weil er geteilte Seiten mehrfach zählt.
- Von Hand zu prüfen: Unicode im Terminal, der Klick im Tray-Menü, Autostart und Tray über einen Tag und eine Woche.
- Windows/WSL2 weiterhin nicht auf echter Hardware geprüft.

## [0.2.0] – 2026-12-05 (Tag `v0.2.0`)

„Woher kommt was“: für jeden Server sehen, welcher Wert gilt und aus welcher Datei er kommt.

### Neu

- **Variablen:** Bereich „Variablen“: für einen Server jede Variable mit Gewinner, Quelle (Datei und Zeile), den Definitionen, die sie überdeckt, und der Begründung nach Ansibles 22 Präzedenzstufen. Sprung in den Editor, Suche und Filter. Die Auflösung ist gegen `ansible-inventory --host` geprüft.
- **Live-Werte:** Auf Knopfdruck die Werte, die Ansible selbst meldet, im Vergleich mit den Dateien (gleich, abweichend, Ausdruck, nur live). Optional im Kontext eines Plays, ohne Aufgaben des Projekts auszuführen. Facts eines Servers mit Suche, Zeitpunkt und Zwischenspeicher.
- **Vault-Werte** bleiben in der Live-Ansicht verdeckt, bis man sie anzeigt; Werte, die aus einer Vault-Datei stammen könnten, werden vom Hauptprozess zurückgehalten.
- **Variablen-Bibliothek:** alle Variablen mit Beschreibung, Typ, Definitionen, Verwendungen und betroffenen Servern; undokumentierte hervorgehoben; Beschreibungen werden kommentarerhaltend in `meta/argument_specs.yml` der Rolle oder `docs/variables.yml` geschrieben.
- **Doku im Text:** `#|`-Kommentare über einer Variable sind Markdown-Doku und erscheinen im Hover.
- **Umgebungen:** Farbe und Schutzstufe je Umgebung (`.playwerk/project.json`), überall sichtbar, wo man mit dem Server arbeitet; ein echter Lauf auf eine geschützte Umgebung verlangt, ihren Namen einzutippen, und zeigt vorher, was ein Check ändern würde.
- **Secret-Scanner:** findet Geheimnisse im Klartext, verschlüsselt sie mit einem Klick oder legt begründete Ausnahmen an; ein Git-Hook (`pre-commit`) hält Commits mit Geheimnissen auf.
- **Graph der Herkunft:** Reiter „Graph“ im Bereich Variablen: links die Quellen (Datei und Ebene in Ansibles Reihenfolge), rechts der Server; bei wenigen Variablen ein Knoten je Variable, durchgezogen von der Definition, die gilt, gestrichelt von den überdeckten. Klick auf den Server öffnet ein Seitenfenster mit Gruppen, Verbindung und allen Variablen samt Werten (Geheimnisse als Punkte, beim Überfahren sichtbar, solange der Vault entsperrt ist).
- **Editor:** Hover „gilt für diese Hosts“ bei Variablen in `group_vars` und `host_vars`; `#|`-Blöcke erscheinen gerendert (Rohtext beim Bearbeiten, abschaltbar); Vorschläge schon ab dem ersten Buchstaben, Variablen des Projekts in `{{ }}`, Tab übernimmt einen Modulnamen Stück für Stück (Shift+Tab ganz); beim Speichern Leerzeichen am Zeilenende entfernen und Zeilenumbruch am Dateiende ergänzen (abschaltbar).
- **Lauf-Bereich:** Verbindungsfehler (Host-Schlüssel unbekannt oder geändert, Anmeldung, Python, become, DNS, Zeitüberschreitung) erklärt mit Handlungsanweisung; Ansibles Meldung bleibt darunter sichtbar.
- **Lint:** Nach dem Speichern wird die zuletzt geprüfte Datei neu geprüft.
- **Variablen:** Werte aus verschlüsselten Dateien als Punkte, beim Überfahren sichtbar; bei entsperrtem Vault erscheinen auch die Namen aus ganz verschlüsselten Dateien (in der Liste und in den Vorschlägen); Werte ohne YAML-Anführungszeichen, Listen in einer Zeile.
- **App-Icon** im Fenster und im Dock.

### Geändert

- **Secret-Scanner** sieht nur eigene Konfigurationsdateien, keine fremden Sammlungen (`.ansible/collections`, `node_modules`, …) und keine Quelltexte; weniger Fehlalarme bei einzelnen Einstellungswörtern.
- **Speicherziel** für alle Prozesse von 1 GB auf 1,5 GB angehoben (Entscheidung von Kai).

### Bekannt

- Der Hover „gilt für diese Hosts“ gilt nur für `group_vars` und `host_vars`; Rollen- und Play-Variablen gehören zu einem Lauf, nicht zu Servern.
- Ob Zoomen und Verschieben im Graph bei sehr vielen Knoten flüssig bleibt, ist nur von Hand zu beurteilen.
- Live-Werte im Play-Kontext laden die Rollen des Plays nicht (würde Aufgaben ausführen); die Oberfläche bietet noch keine Play-Auswahl.
- Werte aus Vault-Dateien erscheinen nur bei entsperrtem Vault; ohne ihn steht dort „verschlüsselt“.
- Ein voller Facts-Lauf dauert auf macOS rund 36 s.
- Windows/WSL2 weiterhin nicht auf echter Hardware geprüft; siehe 0.1.0.

## [0.1.0] – 2026-12-05 (Tag `v0.1.0`)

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
