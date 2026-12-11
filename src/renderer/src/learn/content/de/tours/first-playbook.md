## Das Beispielprojekt öffnen

Zum Lernen gibt es ein kleines Projekt, das nur auf diesem Rechner läuft und nichts außerhalb seines Ordners ändert. Klicke auf „Beispielprojekt öffnen“: Playwerk legt eine Kopie in deinen Dokumenten an und öffnet sie.

## Das Inventar: wen verwalten wir?

Ansible braucht eine Liste der Rechner, die es verwalten soll – das **Inventar**. Hier steht nur ein Host: `lokal`, also dein eigener Rechner. Im Bereich „Inventar“ siehst du ihn und seine Gruppe `beispiel`.

## Das Playbook lesen

Öffne `01-erstes-playbook.yml`. Ein **Play** wählt Hosts (`hosts: beispiel`) und zählt **Tasks** auf. Der erste legt einen Ordner an, der zweite schreibt eine Datei mit einer Begrüßung. Beachte `{{ greeting_name }}`: das ist eine Variable.

## Erst prüfen, dann ausführen

Im Bereich „Ausführen“ wählst du das Playbook und startest im **Check-Modus**. Ansible meldet, was es tun würde – und ändert nichts. Das ist der sichere erste Schritt, bevor du irgendwo wirklich etwas ausführst.

## Ausführen

Starte jetzt den echten Lauf. Du siehst je Task und Host das Ergebnis: „changed“ heißt, es wurde etwas geändert. Danach liegt `output/hallo.txt` im Projekt.

## Noch einmal: idempotent

Starte das Playbook ein zweites Mal. Jetzt steht überall „ok“ statt „changed“: Der Zustand ist schon erreicht, Ansible macht nichts doppelt. Das nennt man **idempotent** – und es ist der Grund, warum man Playbooks gefahrlos wiederholen kann.
