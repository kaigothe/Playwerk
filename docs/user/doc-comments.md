# Dokumentation im Code: `#|`

Eine Zeile, die mit `#|` beginnt, ist ein **Dokumentationskommentar** in Markdown. Für Ansible ist sie ein gewöhnlicher Kommentar und wird ignoriert; Playwerk zeigt sie im Editor gerendert, in der Variablen-Bibliothek und im Doku-Export (Bereich „Variablen“ → Bibliothek → „Exportieren“, oder `playwerk docs` auf der Kommandozeile).

```yaml
#| Der Port, auf dem der Webserver lauscht.
#| Hinter dem Proxy `8080` verwenden.
web_port: 80
```

## Regeln

- Aufeinanderfolgende `#|`-Zeilen bilden **einen Block**. Jede andere Zeile beendet ihn, auch eine leere oder ein gewöhnlicher `#`-Kommentar.
- Ein Block gehört zum **YAML-Schlüssel in der Zeile direkt danach**. Steht dort kein Schlüssel (ein Listenelement ohne Schlüssel, Text, eine leere Zeile), gehört der Block zu nichts und wird ausgelassen.
- Der Text einer Zeile ist, was nach `#|` folgt, ohne ein Leerzeichen danach. Die Einrückung vor `#|` ist frei.
- Der Text ist Markdown (Absätze, Listen, `Code`, Links mit `https`). HTML und Befehle darin werden nicht ausgeführt.

## Wo sie wirken

| Ort                         | Was passiert                                                                    |
| --------------------------- | ------------------------------------------------------------------------------- |
| Editor                      | Der Block erscheint gerendert über dem Schlüssel; die Rohzeilen öffnen sich, sobald der Cursor hineinkommt (abschaltbar in den Einstellungen) |
| Variablen-Bibliothek        | Der Text ist die Beschreibung der Variablen                                     |
| Doku-Export                 | Die README der Rolle und die HTML-Übersicht übernehmen ihn                      |
| `ansible-lint`              | Meldet `#|` als `yaml[comments]`; Playwerk filtert diese Meldungen heraus        |

Beschreibungen, die du in der Bibliothek eingibst, schreibt Playwerk in `meta/argument_specs.yml` der Rolle oder in `docs/variables.yml`, nicht als `#|`.
