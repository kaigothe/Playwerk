# `.playwerk/project.json`

Die Projektdatei ist **optional**. Sie liegt im Repo (und wird mit committet), damit alle, die das Projekt öffnen, dieselben Einstellungen haben. Persönliche Einstellungen (Theme, Sprache, zuletzt geöffnete Projekte) stehen nicht hier, sondern in den App-Einstellungen.

Die Datei ist JSON. Ist sie ungültig, öffnet das Projekt trotzdem, und Playwerk nennt die Zeile mit dem Fehler. Unbekannte Schlüssel stören nicht: eine neuere App darf mehr schreiben. Pfade sind relativ zum Projekt und dürfen es nicht verlassen (kein `..`).

```json
{
  "version": 1,
  "inventory": "inventory/hosts.yml",
  "vaultIds": ["prod", "dev"],
  "environments": [
    { "name": "prod", "groups": ["production"], "color": "red", "protection": "high" },
    { "name": "dev", "groups": ["development"], "color": "green", "protection": "none" }
  ],
  "monitoredHosts": ["web01", "web02"],
  "drift": {
    "checks": [{ "playbook": "site.yml", "limit": "production", "inventory": "inventory/hosts.yml" }],
    "intervalMinutes": 60
  },
  "cleanup": {
    "ignore": [{ "kind": "role", "name": "legacy", "reason": "Wird noch von einem anderen Projekt genutzt" }]
  }
}
```

| Schlüssel        | Bedeutung                                                                                                  |
| ---------------- | ---------------------------------------------------------------------------------------------------------- |
| `version`        | Muss `1` sein. Eine höhere Zahl wird abgelehnt („neuere Version“).                                          |
| `inventory`      | Das Inventar, das Playwerk benutzt. Ohne Angabe sucht die App eines im Projekt.                            |
| `vaultIds`       | Vault-IDs des Projekts (Buchstaben, Ziffern, `_ . -`), damit der Entsperr-Dialog sie kennt.                |
| `environments`   | Arten von Servern, siehe unten. Höchstens eine kleine Zahl, Namen verschieden (ohne Beachtung der Groß-/Kleinschreibung). |
| `monitoredHosts` | Server, deren Auslastung im Hintergrund gemessen wird (höchstens 200).                                     |
| `drift`          | Prüfungen auf Abweichung vom Soll: Playbook, optional `limit` (Hostmuster) und `inventory`; `intervalMinutes` zwischen den Läufen. |
| `cleanup.ignore` | Ausnahmen für den Aufräum-Report. Jede hat `kind`, `name` **oder** `path`, und einen `reason` (mindestens drei Zeichen). |

## environments

| Feld         | Bedeutung                                                                                    |
| ------------ | -------------------------------------------------------------------------------------------- |
| `name`       | Name (Buchstaben, Ziffern, Leerzeichen, `_ . -`; höchstens 40 Zeichen)                       |
| `groups`     | Inventar-Gruppen, die zu dieser Umgebung gehören                                             |
| `color`      | `red`, `orange`, `yellow`, `green`, `blue`, `purple` oder `gray`; färbt Kopfzeile und Terminal |
| `protection` | `none` oder `high`. Bei `high` zeigt Playwerk vor dem Lauf die Vorschau und verlangt, den Namen einzutippen. |

## Was nicht hier steht

Geheimnisse. Vault-Passwörter, Schlüssel und Zugangsdaten gehören nie in diese Datei; sie ist für den Commit gedacht.
