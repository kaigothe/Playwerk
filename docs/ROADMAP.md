# Playwerk – Roadmap & MVP

Stand: 2026-12-03

## Ziel & Rahmen

Playwerk ist eine Desktop-App für Ansible, die zeigt, was bei jedem Server ankommt und woher es kommt. Version 0.1 soll den eigenen Alltag mit Ansible abdecken. Version 1.0 erscheint als Open Source.

- **Zielgruppe:** zuerst ich selbst, danach Admins, die Ansible lernen oder viele Server pflegen
- **Plattformen:** Linux und macOS direkt, Windows mit Ansible in WSL2
- **Ressourcen:** höchstens 1 GB RAM inklusive KI, läuft offline auf jedem aktuellen Office-Laptop
- **Grundsatz:** Das Git-Repo mit dem YAML bleibt die einzige Wahrheit. Die App legt nichts Wichtiges nur bei sich ab.

## Architektur

Die App rechnet nichts selbst nach, was Ansible schon kann: Variablen-Werte, Checks und Runs kommen immer von ansible-core.

```mermaid
flowchart LR
  subgraph App["Electron-App"]
    R["Oberfläche (Renderer)<br/>Monaco · React Flow + ELK · xterm.js"]
    M["Hauptprozess (Node.js)<br/>Projekt + Git · YAML · Variablen · ssh2"]
    U["Hilfsprozesse<br/>ansible-language-server · KI (bekko)"]
    R <--> M
    M <--> U
  end
  C["Ansible-Controller<br/>lokal oder WSL2<br/>ansible-playbook · lint · inventory · doc"]
  S["Server<br/>SSH, kein Agent"]
  M --> C --> S
  M -- Terminal --> S
```

Der Hauptprozess ruft Ansible auf und liest dessen JSON-Ausgabe. Nur das Terminal verbindet sich direkt per ssh2. Die KI läuft getrennt, damit sie das RAM-Budget einhält und die App bei einem Absturz weiterläuft.

## Roadmap

```mermaid
flowchart TD
  A["v0.1 · Arbeitsfähig<br/>Editor mit Hover · Projekt-Explorer · Inventar-Manager · Vault<br/>Testen & Ausführen"]
  B["v0.2 · Woher kommt was<br/>Host-Explorer statisch + live · Variablen-Bibliothek · #|-Markdown<br/>Farbige Umgebungen · Run-Bestätigung · Secret-Scanner"]
  C["v0.3 · Am Server<br/>Terminal + Aufzeichnung · Systeminfo · Modul-Explorer mit KI-Suche<br/>Template-Vorschau · Jinja-Spielwiese · Befehlspalette"]
  D["v0.4 · Klicken statt tippen<br/>Baukasten bidirektional · Snippets · Drift + Host-Vergleich · Run-Verlauf"]
  E["v1.0 · Open-Source-Release<br/>Aufräum-Report · Doku-Export · Role-Assistent · Lernmodus"]
  A --> B --> C --> D --> E
```

v0.2 ist der Kern: Ab dort zeigt die App, woher jeder Wert kommt.

## Feature-Liste

Aufwand: S = Tage, M = 1–3 Wochen, L = mehr als 3 Wochen (Schätzung für eine Person).

| Feature | Phase | Aufwand | Nutzen | Braucht vorher |
| --- | --- | --- | --- | --- |
| Editor mit Hover (Monaco + Language Server) | v0.1 | M | hoch | – |
| Projekt-Explorer + Git-Status | v0.1 | S | mittel | – |
| Inventar-Manager: Server anlegen, Verbindung testen, Gruppen | v0.1 | M | hoch | – |
| Vault entsperren (Schlüsselbund) | v0.1 | S | hoch | – |
| Testen & Ausführen: lint, Syntax, --check --diff, Run, Log | v0.1 | M | hoch | Inventar, Vault |
| Host-Explorer statisch (Variablen-Herkunft) | v0.2 | L | sehr hoch | Editor |
| Host-Explorer live (ansible-inventory, Facts) | v0.2 | M | hoch | Host-Explorer statisch |
| Markdown-Kommentare `#\|` | v0.2 | S | mittel | Editor |
| Variablen-Bibliothek + Beschreibungen | v0.2 | M | hoch | Host-Explorer statisch |
| Farbige Umgebungen + Run-Bestätigung mit Vorschau | v0.2 | S | hoch | Testen & Ausführen |
| Secret-Scanner + Git-Hook | v0.2 | M | hoch | Vault |
| Terminal pro Server + Aufzeichnung | v0.3 | M | hoch | Inventar |
| Systeminfo & Auslastung (24 h) | v0.3 | S | mittel | Inventar |
| Modul-Explorer: Stichwortsuche | v0.3 | M | hoch | – |
| Modul-Explorer: KI-Suche (bekko) | v0.3 | M | hoch | Stichwortsuche |
| Template-Vorschau | v0.3 | M | hoch | Host-Explorer live |
| Jinja-Spielwiese | v0.3 | S | mittel | Host-Explorer live |
| Befehlspalette (Strg+K) | v0.3 | S | mittel | – |
| Baukasten, bidirektional | v0.4 | L | hoch | Editor, Modul-Explorer |
| Eigene Snippets | v0.4 | S | mittel | Baukasten |
| Drift-Erkennung + Host-Vergleich | v0.4 | M | hoch | Testen & Ausführen |
| Run-Verlauf | v0.4 | S | mittel | Testen & Ausführen |
| Aufräum-Report | v1.0 | M | mittel | Variablen-Bibliothek |
| Doku-Export (README, HTML) | v1.0 | M | hoch | Variablen-Bibliothek |
| Role-Assistent | v1.0 | M | mittel | – |
| Lernmodus | v1.0 | M | mittel | – |
| KI-Assistent (Qwen, optional) | v1.0 | L | mittel | Modul-Explorer KI |

## Offene Fragen & Risiken

- [ ] Name „Playwerk“: Marke bei DPMA und EUIPO prüfen (Klassen 9 und 42), GitHub-Name und Domain sichern.

- **Variablen-Herkunft ist nicht immer statisch bestimmbar.** `set_fact`, `include_vars`, `vars_files` und dynamische Inventare sind erst zur Laufzeit klar → als „unsicher“ markieren, auf Live-Auflösung verweisen.
- **Nicht jedes YAML passt in den Baukasten.** Anker, `!vault`-Tags und komplexes Jinja als „Roh-Block“ zeigen.
- **WSL2 unter Windows:** Pfade, SSH-Keys und Geschwindigkeit früh testen.
- **Abhängigkeit vom ansible-language-server:** Wartungsstand prüfen; notfalls Hover-Daten aus ansible-doc erzeugen.
- **Umfang für eine Person:** 27 Features. Bis v0.2 strikt bleiben.

Umsetzung: Meilensteine und Aufgaben stehen in [plan/README.md](plan/README.md).
