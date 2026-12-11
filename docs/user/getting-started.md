# Erste Schritte

## 1. Ein Projekt öffnen

Ein Projekt ist ein **Ordner**: dein Git-Repo mit den Ansible-Dateien. Öffne ihn mit „Projekt öffnen“ oder ziehe ihn auf das Fenster. Playwerk ändert nichts im Ordner, solange du es nicht veranlasst (speicherst, einen Hook installierst, eine Rolle anlegst …). Optional gibt es `.playwerk/project.json` für Einstellungen des Projekts ([Referenz](project-json.md)).

Du hast noch kein Projekt? Schalte in den Einstellungen den **Lernmodus** ein; die Tour „Erstes Playbook“ legt ein kleines Beispielprojekt an, das nur auf deinem Rechner läuft.

## 2. Das Inventar

Im Bereich **Inventar** siehst du Server und Gruppen. Du kannst sie anlegen, ändern und verschieben; vorher zeigt Playwerk den Unterschied als Diff, Kommentare und Reihenfolge deiner YAML-Datei bleiben erhalten. **Verbindungstest** prüft Erreichbarkeit, SSH-Anmeldung, Python und sudo und erklärt einen Fehler in Alltagssprache.

## 3. Woher kommt dieser Wert?

Im Bereich **Variablen** wählst du einen Server und siehst jede Variable mit dem **Gewinner**, seiner Datei und Zeile und den Werten, die er überdeckt. Ein Klick springt in den Editor. Mit „Live“ fragt Playwerk Ansible selbst und markiert Abweichungen. Die **Bibliothek** zeigt alle Variablen mit Beschreibung; Beschreibungen schreibst du mit [`#|`-Kommentaren](doc-comments.md) in die Dateien.

## 4. Bearbeiten

Der Editor kennt Ansible: Hover-Hilfe zu Modulen und Parametern (auch offline), Lint-Befunde, Vervollständigung und Sprung zu Rollen und Includes. Der **Baukasten** baut Playbooks aus Bausteinen; Blöcke und YAML bleiben im Gleichschritt.

## 5. Prüfen und ausführen

Im Bereich **Ausführen** wählst du ein Playbook und ein Ziel:

1. **Syntax** und **Lint** prüfen ohne Server.
2. **Check-Modus** (`--check --diff`): Ansible meldet, was es ändern würde, und ändert nichts. Das Ergebnis ist eine Tabelle Task × Host mit dem Diff je Datei.
3. **Ausführen** erst danach.

Auf einer geschützten Umgebung (siehe [project.json](project-json.md#environments)) zeigt Playwerk vor dem Lauf, was sich ändern wird, und verlangt, den Namen der Umgebung einzutippen.

## 6. Geheimnisse

Der **Secret-Scanner** findet Passwörter und Schlüssel im Klartext und verschlüsselt sie mit einem Klick (Vault). Der Bereich **Vault** zeigt, welche Vault-IDs das Projekt kennt und was verschlüsselt ist. Das Vault-Passwort steht nie in einer Datei, einem Befehl oder einem Log; auf Wunsch merkt sich der Schlüsselbund des Systems es.

## Tastatur

`Strg+K` (macOS: `Cmd+K`) öffnet die **Befehlspalette**: alle Bereiche und viele Aktionen per Tastatur.
