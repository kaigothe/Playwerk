<p align="center">
  <img src="assets/logo/playwerk-lockup-light-bg.svg" alt="playwerk." width="360">
</p>

# Playwerk

Playwerk ist eine Desktop-App für Ansible, die zeigt, **was bei jedem Server ankommt und woher es kommt**.

> Status: Planung · Mockups fertig · Entwicklung von v0.1 startet

## Was Playwerk kann (geplant)

- **Editor** für Ansible-YAML mit Hover-Erklärungen und gerenderten Markdown-Kommentaren (`#|`)
- **Host-Explorer**: Variablen-Herkunft pro Server als Graph – welcher Wert gewinnt und warum
- **Inventar-Manager** mit Verbindungstest, Systeminfo, Auslastung (24 h) und zsh-Terminal pro Server
- **Testen & Ausführen**: lint, Syntax-Check, `--check --diff`, Bestätigung bei Produktion
- **Modul-Explorer** mit Suche in Alltagssprache (lokale KI, offline)
- **Baukasten**: Playbooks aus Blöcken zusammenklicken – bidirektional mit dem YAML
- **Sicherheit**: farbige Umgebungen, Secret-Scanner, Vault-Integration

Details: [docs/ROADMAP.md](docs/ROADMAP.md) · Entscheidungen: [docs/DECISIONS.md](docs/DECISIONS.md) · Umsetzungsplan: [docs/plan/](docs/plan/README.md)

## Tech-Stack

Electron · electron-vite · React · TypeScript · shadcn/ui · Monaco · React Flow + ELK · xterm.js · ssh2 · Transformers.js

Ansible selbst wird nicht mitgeliefert: Playwerk nutzt die vorhandene Installation (Linux/macOS direkt, Windows über WSL2).

## Lizenz

Apache-2.0. Ansible® ist eine eingetragene Marke von Red Hat, Inc. Playwerk ist ein unabhängiges Projekt und steht in keiner Verbindung zu Red Hat.
