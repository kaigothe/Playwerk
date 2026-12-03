# Changelog

Alle wichtigen Änderungen an Playwerk. Format nach [Keep a Changelog](https://keepachangelog.com/de/1.1.0/).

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
- **Speicher:** Nach dem ganzen Gesamtszenario: macOS rund 880 MB (App 500 MB, Hilfsprozesse wie der Language Server 385 MB); **auf Linux (CI) rund 1,4 GB** (App 630 MB, Hilfsprozesse 750 MB) und damit über dem Ziel von 1 GB für alles. Die App selbst bleibt darunter; die Hilfsprozesse (Language Server, Ansible-Werkzeuge) sind es, die das Ziel reißen. Offen, nicht verdeckt: siehe `docs/DECISIONS.md`.
- **Inventar:** Hosts werden über Gruppen im Formular verschoben, nicht per Drag & Drop.
- **Gepackt:** Ausführrecht des Vault-Client-Skripts im gepackten Programm ist nicht geprüft.
