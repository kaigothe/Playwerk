# Callback-Plugin

`resources/ansible/callback_plugins/playwerk.py` ist ein stdout-Callback von Ansible. Er meldet einen Lauf als **JSON-Objekt je Zeile** (NDJSON). Er braucht nur `ansible-core`, keine Collections. Das Format steht in `src/shared/bridge/events.ts` (zod-Schema); Plugin und Schema werden **zusammen** geändert, bei einer unverträglichen Änderung wird `PROTOCOL_VERSION` erhöht (Python **und** TypeScript).

Jede Zeile hat `v` (die Protokollversion) und `type`:

| `type`           | Bedeutung                                                              |
| ---------------- | ---------------------------------------------------------------------- |
| `playbook-start` | Ein Playbook beginnt (`playbook`)                                      |
| `play-start`     | Ein Play beginnt (`play`)                                              |
| `task-start`     | Ein Task beginnt (`taskId`, `task`, `isHandler`)                       |
| `host-result`    | Ergebnis eines Tasks für einen Host: `host`, `status` (`ok`, `changed`, `failed`, `unreachable`, `skipped`), `msg`, `ignored`, `item` bei Schleifen, `result` |
| `diff`           | Änderung einer Datei im Check-/Diff-Modus                              |
| `stats`          | Zusammenfassung je Host am Ende                                        |

Ergebnisse von Tasks mit `no_log` zensiert Ansible selbst, bevor sie das Plugin sieht. Das Plugin gibt sie so weiter.

Eine Zeile, die kein gültiges Ereignis ist (etwa eine Warnung von Ansible auf stdout), wird als Rohtext ins Log übernommen und beendet den Lauf nicht. Auf der Seite von TypeScript prüft `events.ts` jede Zeile; das Fenster bekommt nur geprüfte Ereignisse (`src/renderer/src/stores/run-model.ts` fügt sie zur Tabelle Task × Host zusammen).

## Ändern

1. Schema in `events.ts` und Plugin ändern, Test in `src/shared/bridge` ergänzen.
2. Bei einer unverträglichen Änderung `PROTOCOL_VERSION` erhöhen; ältere Pläne laufen nicht mit einem neueren Plugin.
3. `test/integration` führt ein echtes Playbook mit dem Plugin aus und prüft die Ereignisse.
