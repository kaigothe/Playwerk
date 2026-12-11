# Playwerk Beispielprojekt

Ein kleines Ansible-Projekt zum Lernen. Es läuft nur auf diesem Rechner (`connection=local`),
braucht also keinen Server und ändert nichts außerhalb des Ordners `output/`.

- `inventory/hosts.yml` – wen Ansible verwaltet (hier nur `lokal`)
- `inventory/group_vars/all.yml`, `inventory/host_vars/lokal.yml` – Werte (Variablen)
- `01-erstes-playbook.yml` – ein Playbook mit einer Aufgabe
- `02-rolle.yml` und `roles/greeting/` – dieselbe Arbeit als wiederverwendbare Role

Die Touren im Lernmodus führen durch diese Dateien.
