## Eine Variable, mehrere Stellen

Im Beispielprojekt steht `greeting_name` in `inventory/group_vars/all.yml` (Wert „Welt“) und in `inventory/host_vars/lokal.yml` (Wert „Playwerk“). Welcher gilt für den Host `lokal`?

## Die Variablen-Ansicht

Öffne den Bereich „Variablen“ und suche `greeting_name`. Die Ansicht listet jede Stelle, an der der Name definiert wird.

## Die Regel: spezifisch schlägt allgemein

Das ist die **Präzedenz**: Werte für einen einzelnen Host (`host_vars`) überschreiben Werte für eine Gruppe (`group_vars`), und `all` ist der allgemeinste Bereich. Deshalb gilt für `lokal` der Wert „Playwerk“. Die Variablen-Ansicht markiert den gewinnenden Wert.

## Gegenprobe

Führe `01-erstes-playbook.yml` aus und öffne `output/hallo.txt`: Dort steht „Hallo Playwerk!“ – der Wert aus `host_vars`.
