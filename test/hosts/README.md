# SSH-Testserver

Docker-Container mit sshd für Tests, die echtes SSH brauchen (Verbindungstest, Terminal, Systeminfo).
Alles andere testet mit dem lokalen Test-Projekt in `test/fixtures/` und braucht keine Server.

| Host          | Port | System         | Python                 |
| ------------- | ---- | -------------- | ---------------------- |
| `th-debian`   | 2221 | Debian 13      | ja                     |
| `th-rocky`    | 2222 | Rocky Linux 10 | ja                     |
| `th-nopython` | 2223 | Debian 13      | nein (für Fehlerfälle) |

Benutzer `playwerk`, nur Schlüssel-Login, `sudo` ohne Passwort, zsh installiert.

```bash
npm run test:hosts:up      # Schlüssel erzeugen (beim ersten Mal), Container bauen und starten
ansible -i test/hosts/inventory.yml with_python -m ping
PLAYWERK_TEST_HOSTS=1 npm test   # Integrationstests gegen die Testserver einschließen
npm run test:hosts:down
```

Der Schlüssel liegt in `test/hosts/.keys/` und wird nicht eingecheckt.
