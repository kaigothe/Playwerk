# Test-Projekt `projekt-basis`

Beispielprojekt für die automatischen Tests von Playwerk. **Nur für Tests.**

- Alle Hosts nutzen `ansible_connection: local`. Es wird kein Server gebraucht.
- Playbooks schreiben nur nach `/tmp/playwerk-fixture/<host>/` (Variable `playwerk_output_dir`).
- Das Vault-Passwort `playwerk-test` steht absichtlich in `.vault-pass-test`. Es schützt keine echten Daten.

## Inhalt

| Bereich | Wozu |
| --- | --- |
| `inventory/hosts.yml`, `inventory/hosts.ini` | Gleiches Inventar in YAML und INI: Umgebungen `dev`, `staging`, `prod`, Funktionsgruppen `webservers`, `dbservers` |
| `inventory/group_vars/`, `inventory/host_vars/` | Variablen auf mehreren Präzedenzstufen (`http_port` wird mehrfach überschrieben) |
| `inventory/group_vars/prod/vault.yml` | Verschlüsselte Vault-Datei (`vault_api_token`) |
| `inventory/group_vars/prod/main.yml` | Inline-`!vault`-Wert (`db_password`) |
| `roles/webserver` | `defaults`, `vars`, `meta/argument_specs.yml`, Template, Handler, `#|`-Kommentare |
| `roles/common` | Einfache Role ohne Argument-Spec |
| `playbooks/site.yml` | Wendet beide Roles an |
| `playbooks/ping.yml` | Minimales Playbook für Verbindungstests |
| `playbooks/vault-demo.yml` | Benutzt den Vault-Wert und den `!vault`-Wert aus `group_vars/prod`, ohne sie auszugeben. Läuft nur auf dieser Maschine. Geprüft in `test/integration/vault.test.ts` |
| `playbooks/events.yml` | Läuft nur auf `localhost`; liefert ok, changed (mit Diff), skipped, failed (mit `ignore_errors`), Schleife und `no_log`. Zielpfad per `-e playwerk_target=…`. Geprüft in `test/integration/bridge.test.ts` |
| `playbooks/langsam.yml` | Läuft nur auf `localhost` und wartet 61 Sekunden in einem Task; zum Testen des Abbrechens (`test/integration/run.test.ts`) |

## Erwartete Werte

Von Ansible ermittelt (`ansible-inventory --host`) und in `test/integration/fixture.test.ts` geprüft. Wer das Projekt ändert, passt beides an.

| Host | `http_port` | Gewinnt, weil | `app_env` |
| --- | --- | --- | --- |
| `dev-web-01` | 8000 | `dev` und `webservers` sind gleich tief; Gruppen werden alphabetisch gemischt, `webservers` kommt zuletzt | dev |
| `dev-db-01` | 8080 | `group_vars/dev.yml` schlägt `group_vars/all.yml` | dev |
| `stage-web-01` | 8000 | `group_vars/webservers.yml` | staging |
| `prod-web-01` | 443 | `host_vars` schlagen alle Gruppen | prod |
| `prod-db-01` | 80 | nur `group_vars/all.yml` | prod |

Inline-`!vault`-Werte gibt `ansible-inventory` verschlüsselt aus; Vault-Dateien werden entschlüsselt.
