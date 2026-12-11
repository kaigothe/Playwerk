## Nie blind ausführen

Bevor ein Playbook auf einem echten Server läuft, gibt es drei Sicherungen. Diese Tour zeigt sie am Beispielprojekt – sie gelten genauso für Produktion.

## 1. Check-Modus

Im Bereich „Ausführen“ startest du zuerst im **Check-Modus**: Ansible meldet, was es ändern würde, und ändert nichts. Mit der Diff-Anzeige siehst du auch, wie sich Dateien verändern würden.

## 2. Das Ziel begrenzen

Wähle in der Kopfzeile ein einzelnes Ziel (einen Host oder eine Gruppe) statt „alle“. Lauf erst auf einem Testserver, dann auf einem, dann auf allen.

## 3. Änderungen festhalten

Im Bereich „Git“ legst du vor dem Lauf einen Commit an. Wenn etwas schiefgeht, weißt du genau, was sich geändert hat, und kannst zurück.

## Dann erst: ausführen

Erst wenn der Check-Modus saubere Ergebnisse zeigt, das Ziel klein ist und alles festgehalten ist, startest du den echten Lauf.
