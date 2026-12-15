# Dokumentation

## Für Anwender

- [Installation](user/installation.md): macOS, Linux, Windows mit WSL2
- [Erste Schritte](user/getting-started.md): Projekt öffnen, Inventar, Variablen, Prüfen und Ausführen
- [`.playwerk/project.json`](user/project-json.md): Referenz der Projektdatei
- [Dokumentation im Code: `#|`](user/doc-comments.md): Markdown-Kommentare an Variablen
- [Projektweit umbenennen](user/umbenennen.md): F2 für Variablen, Handler und Tags, mit Vorschau und Rückgängig

## Für Entwickler

- [Architektur](dev/architecture.md): Prozesse, Ordner, Datenfluss
- [Ansible-Brücke](dev/ansible-bridge.md): wie Playwerk Ansible aufruft (lokal und WSL2)
- [Callback-Plugin](dev/callback-plugin.md): das Ereignisformat eines Laufs
- [IPC-Vertrag](dev/ipc.md): wie Fenster und Hauptprozess sprechen
- [Sicherheitscheckliste](dev/security-checklist.md): Electron-Checkliste, Fuses, Abhängigkeiten
- [Neue Einstellung anlegen](dev/neue-einstellung.md): ein Eintrag in der Registry genügt
- [UI-Begriffe](dev/ui-begriffe.md): feste Namen der Fensterbereiche für Bugs und Features
- [Beitragen](../CONTRIBUTING.md)

## Projektführung

[Entscheidungen](DECISIONS.md) · [Roadmap](ROADMAP.md) · [Umsetzungsplan](plan/README.md)

> Sprache: Die Anwender- und Entwickler-Doku ist vorerst deutsch, die Community-Dateien im Hauptordner sind englisch. Die Entscheidung über die Sprache der öffentlichen Doku (offene Entscheidung 1) steht noch aus; eine englische Fassung folgt, wenn sie fällt.
