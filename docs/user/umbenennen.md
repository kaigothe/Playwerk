# Projektweit umbenennen

Mit **F2** (oder Rechtsklick › „In allen Dateien umbenennen …“) im Editor benennst du eine Variable, einen Handler oder einen Tag im ganzen Projekt um. Playwerk sucht nicht den Text, sondern versteht YAML und Jinja: Es ändert die Definition und jede Stelle, die den Namen wirklich verwendet.

## So geht es

1. Setze den Cursor auf den Namen (`port` in `port: 80` oder in `{{ port }}`, einen Eintrag unter `notify:`, den Namen eines Handlers, einen Tag in `tags:`) und drücke **F2**.
2. Der Dialog zeigt den erkannten Namen und die Art. Beides lässt sich ändern. Schreibe den **neuen Namen** und drücke Enter.
3. Die **Vorschau** listet alle Dateien und Stellen. Hake Stellen oder ganze Dateien ab, die unverändert bleiben sollen.
4. **Umbenennen** schreibt die Änderungen. Danach kannst du sie mit **Rückgängig** zurücknehmen, solange keine der Dateien seither geändert wurde.

## Was umbenannt wird

| Art | Stellen |
| --- | --- |
| Variable | Schlüssel in `vars:`, `set_fact:`, `group_vars`, `host_vars`, `defaults`, `vars`, Inventaren (YAML und INI), `register`, `loop_var`, `index_var`; Verwendungen in `{{ … }}`, `{% … %}`, `when`, `changed_when`, `failed_when`, `until`, `var`, `loop`, `with_*` |
| Handler | der Name des Handlers, `listen`, jeder `notify`-Eintrag |
| Tag | Einträge in `tags:` |

## Worauf du achten musst

- **Konflikt:** Gibt es den neuen Namen schon, steht das über der Schaltfläche. Beim Umbenennen würden beide zu einem; du musst es bestätigen.
- **Ungespeicherte Dateien:** Dateien, die im Editor Änderungen haben, müssen vorher gespeichert werden. Der Dialog bietet „Speichern und neu suchen“ an.
- **Hinweise:** Namen in Texten (`vars['port']`, `lookup('vars', 'port')`), von Jinja gebildete Namen, verschlüsselte Dateien und Namen, die Ansible selbst benutzt, werden nicht geändert, aber gemeldet. Prüfe diese Stellen selbst.
- **Gültigkeitsbereich:** Eine Variable wird im ganzen Projekt unter ihrem Namen umbenannt. Gleichnamige Variablen in unabhängigen Rollen sind in der Vorschau sichtbar und lassen sich abwählen.
- Mit Git kannst du jede Umbenennung auch später nachsehen und zurücknehmen.

Rollen, Gruppen, Hosts und Dateinamen folgen (siehe [Plan M9](../plan/M9-umbenennen.md)).
