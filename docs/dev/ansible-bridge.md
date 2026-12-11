# Ansible-Brücke

Alles, was ein Kommandozeilenwerkzeug startet, läuft über die Schnittstelle `Controller` (`src/main/bridge/controller.ts`). Der Rest der App weiß nicht, wo das Werkzeug wirklich läuft.

| Controller                     | Wann                | Wie                                                         |
| ------------------------------ | ------------------- | ----------------------------------------------------------- |
| `LocalController`              | macOS, Linux        | startet die Programme dieses Rechners direkt                |
| `WslController`                | Windows             | `wsl.exe -d <Distribution> …`; Pfade über `wslpath` umgerechnet |

Die Schnittstelle: `run(cmd, args, options)` (kein Shell-Aufruf, Argumente als Liste; Zeitgrenze, Abbruch per `AbortSignal`, stdin, Ausgabe stückweise), `which`, `toControllerPath`, `realPath`.

## Werkzeuge finden

`detect.ts` sucht `ansible`, `ansible-playbook`, `ansible-inventory`, `ansible-doc` (Pflicht) und `ansible-lint`, `git`. Gesucht wird in dieser Reihenfolge: Ordner aus den Einstellungen, der Suchpfad der Login-Shell (`login-env.ts`), `PATH`. Version: `ansible-core` ab 2.17 (`MIN_ANSIBLE_CORE`). Fehlt etwas oder ist es defekt, bietet `installer.ts` die Einrichtung an (eigenes venv im `userData`-Ordner).

## Einen Lauf starten

`ansible-runner.ts` setzt für jeden Lauf:

| Variable                        | Wert                                              |
| ------------------------------- | ------------------------------------------------- |
| `ANSIBLE_CALLBACK_PLUGINS`      | Ordner `resources/ansible/callback_plugins`       |
| `ANSIBLE_STDOUT_CALLBACK`       | `playwerk`                                        |
| `ANSIBLE_LOAD_CALLBACK_PLUGINS` | `1` (auch für Ad-hoc-Befehle)                     |
| `ANSIBLE_FORCE_COLOR` / `ANSIBLE_NOCOLOR` | `0` / `1`                               |

Die Ausgabe auf stdout ist dann eine JSON-Zeile je Ereignis ([Callback-Plugin](callback-plugin.md)); `lines.ts` setzt die Stücke zu Zeilen zusammen, `run-process.ts` verwaltet den Prozessbaum (Abbruch beendet auch Kindprozesse). Vault-Passwörter kommen über `--vault-id <id>@vault-client.py`, siehe [Architektur](architecture.md#geheimnisse).

## Testen

`LocalController` und die Zeilenlogik sind Unit-getestet; der Lauf mit echtem Ansible in `test/integration`. Den WSL-Controller prüfen Unit-Tests mit gespielter Ausgabe von `wsl.exe` (`wsl-*.test.ts`); auf echter Hardware ist er noch nicht geprüft.
