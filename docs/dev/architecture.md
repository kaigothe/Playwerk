# Architektur

Playwerk ist eine Electron-App. Sie rechnet nichts nach, was Ansible kann: Variablenwerte, Checks und Läufe kommen immer von `ansible-core`. Das Git-Repo des Nutzers ist die einzige Wahrheit; die App legt nichts Wichtiges nur bei sich ab.

```mermaid
flowchart LR
  subgraph App["Electron-App"]
    R["Fenster (Renderer)<br/>React · Monaco · xterm.js"]
    P["Preload<br/>typisierte API"]
    M["Hauptprozess (Node.js)<br/>Projekt · Git · YAML · Vault · SSH"]
    U["Hilfsprozesse<br/>Language Server · KI (utilityProcess)"]
    R <--> P <--> M
    M <--> U
  end
  C["Controller<br/>lokal oder WSL2"]
  S["Server (SSH, kein Agent)"]
  M --> C --> S
  M -- Terminal (ssh2) --> S
```

## Prozesse und Verantwortung

| Prozess      | Ordner         | Darf                                                                                         |
| ------------ | -------------- | -------------------------------------------------------------------------------------------- |
| Fenster      | `src/renderer` | Anzeigen und bedienen. **Kein** Dateizugriff, **kein** Prozessstart; nur der IPC-Vertrag.    |
| Preload      | `src/preload`  | Stellt `window.playwerk` bereit, aus dem [IPC-Vertrag](ipc.md) erzeugt.                      |
| Hauptprozess | `src/main`     | Dateien, Git, Ansible, Vault, SSH, Einstellungen; prüft jede Eingabe des Fensters.           |
| Gemeinsam    | `src/shared`   | Reiner Code ohne Seiteneffekte: Parser, Modelle, Typen, der IPC-Vertrag. Von beiden Seiten nutzbar und einfach zu testen. |

Fenster: `contextIsolation`, `sandbox`, keine Node-Integration, strikte Content-Security-Policy (Build-Schritt in `config/csp.ts`; kein `unsafe-inline`, kein `eval`). Die Gründe stehen in [DECISIONS.md](../DECISIONS.md).

## Hilfsprozesse

- **Language Server** (`@ansible/ansible-language-server`) als eigener Node-Prozess über `ELECTRON_RUN_AS_NODE`; der Client ist eigener JSON-RPC-Code im Hauptprozess (`src/main/lsp`). Lücken des Servers schließt Playwerk selbst (Hover-Fallback aus `ansible-doc`, Prüfung von Parameternamen, Navigation zu Rollen).
- **KI-Suche** (`src/main/ai`) in einem `utilityProcess`, damit das RAM-Budget einzeln messbar ist und die App bei einem Absturz weiterläuft. Modell und Laufzeit: DECISIONS.md.

## Ansible aufrufen

Siehe [Ansible-Brücke](ansible-bridge.md) und [Callback-Plugin](callback-plugin.md). Kurz: der Hauptprozess startet `ansible-playbook` & Co. über einen `Controller` (lokal oder WSL2), mit einem mitgelieferten Callback-Plugin, das den Lauf als JSON-Zeilen meldet.

## Das Projekt-Modell

`src/shared/project-model` liest alle YAML-Dateien des Projekts (Inventar, `group_vars`, `host_vars`, Rollen, Playbooks) und baut einen Index aller Definitionen und Verwendungen von Variablen. Darauf bauen die Präzedenz-Engine (welcher Wert gewinnt), die Variablen-Bibliothek, der Aufräum-Report (`src/shared/cleanup`) und der Doku-Export (`src/shared/docs-export`). Nicht sicher bestimmbare Fälle (`set_fact`, `include_vars` mit Jinja, dynamische Namen) werden als „unsicher“ markiert, nie geraten.

YAML wird zeilenweise bearbeitet, nicht neu geschrieben: Kommentare, Reihenfolge und Einrückung bleiben erhalten (Inventar-Editor, Baukasten `src/shared/blocks`, Aufräum-Aktionen).

## Geheimnisse

Das Vault-Passwort wird Ansible über ein Client-Skript und einen Unix-Socket gegeben (`resources/ansible/vault-client.py`), nie als Datei, Argument oder Umgebungsvariable. Gespeichert wird nur im Schlüsselbund des Systems (`safeStorage`). Ausgaben werden gefiltert (`registerSecret`).

## Tests

| Art          | Ort                              | Was                                                           |
| ------------ | -------------------------------- | ------------------------------------------------------------- |
| Unit         | neben dem Code (`*.test.ts`)     | reine Logik, Komponenten (jsdom)                              |
| Integration  | `test/integration`               | echtes Ansible, Git, Dateien                                  |
| E2E          | `test/e2e`                       | Playwright auf der gebauten App, mit eigenem `userData`-Ordner |
| SSH-Hosts    | `test/hosts`                     | Docker-Container als Zielserver (`npm run test:hosts:up`)     |
