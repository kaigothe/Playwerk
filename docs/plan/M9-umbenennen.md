# M9 · Projektweit umbenennen (Refactoring)

Zurück zur [Übersicht](README.md) · Begriffe: [UI-Begriffe](../dev/ui-begriffe.md) · Quelle: Issue #152 „Feature Request: Project-wide Rename & Refactoring“

Stand: 2026-12-15 · Status des Meilensteins: **M9-01 umgesetzt, manuelle Prüfung durch Kai offen; M9-02 bis M9-04 offen**

## Ziel

Ansible-Namen im ganzen Projekt umbenennen, wie in einer IDE: Definition und alle Stellen, die sie verwenden, mit Vorschau, einzelnen Stellen zum Abwählen, Namenskonflikten, Warnungen vor Stellen, die sich nicht sicher finden lassen, und Rückgängig für den ganzen Vorgang. Kein Suchen und Ersetzen im Text: Die Stellen kommen aus dem YAML-Baum und aus den Jinja-Ausdrücken.

## Was das Issue verlangt, und wo es steht

| Wunsch aus dem Issue | Stand |
| --- | --- |
| Variablen (Playbooks, Rollen, Inventare, `group_vars`, `host_vars`, `defaults`, Jinja2-Templates) | M9-01 |
| Registrierte Variablen (`register:`), Schleifenvariablen (`loop_var`, `index_var`) | M9-01 |
| Handler-Namen mit `notify`, `listen`-Themen | M9-01 |
| Tags | M9-01 |
| Auslösen per F2 oder Kontextmenü | M9-01 (Editor) |
| Vorschau aller betroffenen Dateien und Stellen, einzelne ausschließen | M9-01 |
| Namenskonflikte erkennen | M9-01 |
| Warnen bei dynamisch erzeugten oder nicht auflösbaren Stellen | M9-01 |
| Rückgängig für den ganzen Vorgang | M9-01 |
| Rollennamen (Ordner, `roles:`, `include_role`, `import_role`, Abhängigkeiten) | M9-02 |
| Inventar-Gruppen und -Hosts (Inventardateien, `hosts:`, `group_vars`/`host_vars`-Dateinamen) | M9-03 |
| Datei- und Playbooknamen (`import_playbook`, `include_tasks`, `import_tasks`, `template`, `copy`) | M9-04 |
| Eigene Module, Filter, Lookups | offen, braucht Entscheidung (siehe unten) |
| Task-Namen | bewusst nicht: Task-Namen werden nirgends referenziert, nur Handler-Namen; ein Task lässt sich im Editor einfach umbenennen |
| Vault-Variablennamen, „wo der Inhalt zugänglich ist“ | Der Name eines verschlüsselten Werts (`name: !vault |`) steht im Klartext und wird wie jede Variable umbenannt. Ganz verschlüsselte Dateien werden nicht gelesen und in der Vorschau gemeldet. |

## M9-01 · Umbenennen von Variablen, Handlern und Tags

Art: Feature · Status: umgesetzt, manuelle Prüfung durch Kai offen · Aufwand: L · Braucht: –
Ort: Arbeitsbereich › Editorfläche (F2, Kontextmenü „In allen Dateien umbenennen …“), Dialog

**Gemeldet** – Issue #152 (siehe oben).

**So funktioniert es**

- `src/shared/refactor/` (rein, ohne Dateizugriff):
  - `rename.ts`: `planRename` findet die Stellen und liefert sie mit Datei, Zeile, Spalte und Rolle (Definition, Verwendung, `register`, Schleife, Handler, `notify`, `listen`, Tag). `applyHits` setzt den neuen Namen ein.
  - `expression.ts`: Namen in Jinja-Ausdrücken mit Position; Attribute (`a.name`), Filter, Tests, Aufrufe, Schlüsselwortargumente und Dictionary-Schlüssel gelten nicht als Variable.
  - `symbol.ts`: erkennt aus Zeile und Spalte, was unter dem Cursor steht.
- `src/main/refactor/service.ts`: liest die Projektdateien (YAML, Templates, INI-Inventare), erstellt den Plan, wendet ihn an (alle Dateien werden vorher geprüft, ein Fehler beim Schreiben stellt die schon geschriebenen wieder her) und macht ihn rückgängig, solange niemand die Dateien seither geändert hat. Die letzten 5 Vorgänge bleiben im Speicher, nicht über einen Neustart hinweg.
- IPC `refactor.plan/apply/undo`; Dialog `components/refactor/rename-dialog.tsx`, Zustand `stores/rename-store.ts`.

**Was als Definition gilt (Variablen):** Schlüssel unter `vars:` und `set_fact:`, oberste Schlüssel in `group_vars`, `host_vars`, `defaults`, `vars` und in jeder YAML-Datei, die ein Mapping ist, Variablen von Hosts in YAML-Inventaren, `[gruppe:vars]` und `host name=wert` in INI-Inventaren, `register`, `loop_var`, `index_var`, `vars_prompt`.

**Was als Verwendung gilt:** Namen in `{{ … }}` und `{% … %}` in YAML und Templates, und in Ausdrücken ohne Klammern (`when`, `changed_when`, `failed_when`, `until`, `var`, `loop`, `with_*`, `that`).

**Schutz vor Fehlern**

- Der neue Name wird geprüft (gültiger Bezeichner, kein Jinja-Schlüsselwort, bei Tags nicht `always`, `never` …).
- Existiert der neue Name schon, steht ein Konflikt in der Vorschau, und „Umbenennen“ bleibt gesperrt, bis der Nutzer zustimmt.
- Eine Datei mit ungespeicherten Änderungen im Editor sperrt das Umbenennen, bis sie gespeichert ist („Speichern und neu suchen“).
- Zwischen Vorschau und Anwenden prüft der Dienst jede Datei auf Änderungen und bricht sonst ab, ohne etwas zu schreiben.

**Warnungen statt Ändern:** Namen in Texten (`vars['x']`, `lookup('vars', 'x')`), Namen, die ein `{% for %}` oder `{% set %}` in der Datei selbst anlegt, mit Jinja gebildete Handler-Namen, nicht lesbare YAML-Dateien, verschlüsselte Dateien, Namen, die Ansible selbst verwendet (`ansible_*`, `inventory_*` …).

**Abweichungen und Grenzen (ehrlich)**

- **Gültigkeitsbereiche:** Variablen werden projektweit unter einem Namen umbenannt, nicht nach Rang oder Bereich getrennt. Gleichnamige Variablen in unabhängigen Rollen werden mitgenommen; die Vorschau zeigt jede Stelle mit ihrer Datei, und Dateien oder Stellen lassen sich abwählen. Eine Schleifenvariable (`loop_var`) wird ebenso projektweit umbenannt, nicht nur in ihrem Task.
- **Nicht gefunden werden:** Namen, die zur Laufzeit zusammengesetzt werden, Variablen in Dateien, die nicht `.yml`, `.yaml`, `.j2`, `.jinja`, `.jinja2`, `.tpl`, `.ini` oder Inventardateien sind, und mit `-e` übergebene Werte außerhalb des Projekts.
- **Nur im Editor:** F2 und das Kontextmenü gibt es in der Editorfläche. Aus dem Bereich Variablen oder dem Dateiexplorer heraus ist es noch nicht auslösbar.
- **Rückgängig** gilt für den letzten Vorgang im Dialog und für die letzten 5 Vorgänge, solange die App läuft. Danach hilft Git.
- **Getestet:** Engine, Dienst (Temp-Verzeichnis), Dialog und ein E2E-Lauf (F2, Vorschau, Datei abwählen, Anwenden, Rückgängig, Datei auf der Platte). Nicht getestet: ein großes Projekt mit Tausenden Treffern (die Vorschau zeigt jede Stelle als Zeile), Windows/WSL.

**Fertig, wenn**

- F2 auf einer Variablen, einem Handler oder einem Tag öffnet den Dialog mit dem Namen. ✔
- Die Vorschau zeigt Dateien und Stellen, Stellen und Dateien lassen sich abwählen. ✔
- Anwenden schreibt nur die gewählten Stellen; Rückgängig stellt die Dateien wieder her. ✔
- Konflikte, ungespeicherte Dateien und nicht verfolgbare Stellen werden gemeldet. ✔
- (manuell) Ein echtes Projekt: Variable umbenennen, `ansible-playbook --syntax-check` läuft weiter durch.

## M9-02 · Rollen umbenennen

Art: Feature · Status: offen · Aufwand: M · Braucht: M9-01

Der Ordner `roles/<name>` wird umbenannt, dazu `roles:`, `role:`, `name:` in `include_role`/`import_role`, `dependencies` in `meta/main.yml` und `collections`-freie Rollenverweise. Der Dienst muss Dateien **verschieben** können (nicht nur Text ändern); Rückgängig muss das auch.

## M9-03 · Inventar-Gruppen und -Hosts umbenennen

Art: Feature · Status: offen · Aufwand: M · Braucht: M9-01

Gruppen und Hosts in INI- und YAML-Inventaren, `hosts:` in Plays, `group_vars/<gruppe>`- und `host_vars/<host>`-Dateinamen, `groups['…']`, `hostvars['…']`, `delegate_to`, `--limit`-Muster in den Einstellungen des Projekts (`.playwerk/project.json`).

## M9-04 · Datei- und Playbooknamen

Art: Feature · Status: offen · Aufwand: M · Braucht: M9-01

Datei verschieben und alle Verweise nachziehen: `import_playbook`, `include_tasks`, `import_tasks`, `include_vars`, `vars_files`, `template: src`, `copy: src`. Der Dateiexplorer kennt „Umbenennen“ schon (nur die Datei); er soll die Verweise anbieten mitzuändern.

## Offene Fragen an Kai

1. **Eigene Module, Filter und Lookup-Plugins** (Issue): Sie liegen in `library/`, `filter_plugins/`, `lookup_plugins/` oder in Rollen. Umbenennen heißt Datei und Aufrufe ändern. Soll das mit M9-04 zusammen kommen?
2. **Schleifenvariablen nach Gültigkeitsbereich:** Soll `loop_var` nur im eigenen Task umbenannt werden, statt projektweit? Das braucht eine Zuordnung von Stellen zu Tasks.
3. **Auslösen aus anderen Bereichen:** Aus der Variablenliste (Bereich Variablen) und dem Dateiexplorer?
