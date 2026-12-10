# M7 · Vault-Ansicht (Entwurf)

Status des Meilensteins: **Entwurf; Kai hat am 2026-12-10 entschieden, dass die Vault-Ansicht vor v1.0 kommt** (Umfang und die Punkte 2 bis 4 unten sind noch offen). Gebaut ist davon nichts. Der Menüpunkt „Vault“ in der linken Leiste zeigt heute nur einen Platzhalter (`PlannedView`); im Plan hatte er bisher keine Aufgabe (siehe [UI-mockup-angleichung.md](UI-mockup-angleichung.md), UI-03).

## Warum

Der Vault ist heute über andere Stellen erreichbar, aber nirgends als Ganzes zu sehen:

| Was | Wo es heute steckt |
| --- | --- |
| Entsperren, Passwort im Schlüsselbund merken | Dialog beim Öffnen einer verschlüsselten Datei (M1-09) |
| Verschlüsselte Dateien lesen und verschlüsselt speichern | Editor, Marke im Dateibaum (M1-09) |
| Einzelne `!vault`-Werte zeigen, Auswahl verschlüsseln | Editor (M1-09, M2) |
| Geheimnisse finden, Git-Hook | Secret-Scanner (M2-10) |
| Diff mit verdeckten Werten | Git-Ansicht (M6-10) |

Was fehlt, ist **ein Ort**, an dem man sieht: Welche Vault-IDs hat das Projekt, welche sind offen, wo liegt Verschlüsseltes, und wo liegt etwas im Klartext, das verschlüsselt sein sollte. Und die Verwaltung, die es noch gar nicht gibt: Passwort ändern (Rekey).

## Grundregeln für diesen Meilenstein

Zusätzlich zu den Regeln in der [Übersicht](README.md):

- **Der Klartext eines Geheimnisses verlässt den Hauptprozess nicht,** außer auf ausdrücklichen Klick für genau eine Stelle (wie „Wert zeigen“ im Editor). Listen und Übersichten enthalten Namen, Orte und IDs, **nie Werte**.
- **Passwörter gehen vom Dialog einmal an den Hauptprozess und nie zurück** (wie in M1-09).
- **Nichts Entschlüsseltes kommt auf die Platte.** Ein „Datei dauerhaft entschlüsseln“ gibt es deshalb nicht; bearbeitet wird im Editor, der verschlüsselt speichert.
- **Schreibende Vorgänge sind alles-oder-nichts:** entweder alle Dateien neu, oder der Zustand wie vorher.
- **Test mit Testgeheimnis:** Wie bei M6-10 prüft ein Unit-Test, dass in keiner IPC-Antwort ein Wert steht (Testwert aus Teilen zusammengesetzt).

## Aufgaben

```mermaid
flowchart LR
  M109["M1-09 Vault"] --> T1["M7-01 Übersicht der Vault-IDs"]
  T1 --> T2["M7-02 Verschlüsseltes finden"]
  M210["M2-10 Secret-Scanner"] --> T2
  T1 --> T3["M7-03 Passwort ändern (Rekey)"]
  T2 --> T3
  T2 --> T4["M7-04 Abnahme"]
  T3 --> T4
```

### M7-01 · Übersicht der Vault-IDs und Passwörter
Status: fertig · Aufwand: S · Braucht: M1-09

Die Ansicht ersetzt den Platzhalter. Oben die Vault-IDs des Projekts, mit allem, was man zum Entsperren und Sperren braucht.

**Technische Voraussetzungen**
- Daten gibt es schon: `vault.status` (IDs, entsperrt, im Schlüsselbund) und `discoverVaultIds` (IDs aus `ansible.cfg`, `.playwerk/project.json` und den Dateiköpfen).
- Neu ist nur die Ansicht; im Hauptprozess ändert sich nichts außer einer Antwort „zuletzt gesehen in n Dateien“ je ID (aus M7-02, bis dahin leer).

**Unteraufgaben**
- [x] M7-01.1 Liste der IDs mit Zustand (entsperrt, gesperrt, im Schlüsselbund gespeichert) und dem Speicherort: Schlüsselbund, oder „nur bis zum Beenden“ (Linux ohne Schlüsselbund, mit Hinweis).
- [x] M7-01.2 „Entsperren“ (öffnet den vorhandenen Dialog), „Sperren“ je ID und „Alle sperren“; „Aus dem Schlüsselbund entfernen“ als eigene Aktion mit Rückfrage.
- [x] M7-01.3 Hinweise: ID in `ansible.cfg`, aber keine Datei dazu; Datei mit einer ID, die das Projekt nicht kennt.
- [x] M7-01.4 Der Menüpunkt „Vault“ führt hierher; `vault` verlässt `plannedSections`.

**Umsetzung / Abweichungen**
- `vault.status` liefert je ID zusätzlich `declared` (die ID steht in `ansible.cfg` oder den Projektdaten) und `files` (verschlüsselte Dateien des Projekts mit dieser ID, höchstens alle fünf Sekunden neu gesucht, mit den Grenzen der vorhandenen Suche). IDs, die nur in Dateien vorkommen, stehen jetzt auch ohne vorheriges Öffnen einer Datei in der Liste.
- **„Sperren“ vergisst das Passwort überall, auch im Schlüsselbund** (wie der Knopf in der Statusleiste): beim Start nimmt die App ein gemerktes Passwort sofort wieder auf, ein „nur Sitzung sperren“ gäbe es also nur bis zum nächsten Aufruf. Deshalb entfällt die geplante eigene Aktion „Aus dem Schlüsselbund entfernen“ (M7-01.2); die Karte sagt, wo das Passwort liegt.
- Die Ansicht heißt `views/vault-view.tsx`; der Platzhalter `PlannedView`, `plannedSections` und die Markierung in der Seitenleiste sind entfernt, weil kein Bereich mehr ein Platzhalter ist.
- Die Zahl der Inline-`!vault`-Werte je ID kommt mit M7-02.

**Abnahme**
- [x] E2E: Projekt mit zwei Vault-IDs; entsperren, sperren, Zustand in der Ansicht und in den Marken im Dateibaum stimmt überein.
- [x] Komponententest: Hinweise (Linux ohne Schlüsselbund, unbekannte ID).

### M7-02 · Verschlüsseltes finden und Klartext-Lücken zeigen
Status: teilweise · Aufwand: M · Braucht: M7-01, M2-10

Zweiter Teil der Ansicht: eine Liste aller Stellen, an denen etwas verschlüsselt ist, gruppiert nach Datei, und der Stellen, an denen man Verschlüsselung erwarten würde.

**Technische Voraussetzungen**
- Dateien: die vorhandene Suche nach `$ANSIBLE_VAULT` (`src/main/vault/scan.ts`, Grenzen: Tiefe 6, 3 000 Dateien, 5 MB).
- Inline-Werte: `!vault`-Blöcke in YAML; je Block Variablenname, Vault-ID, Zeile. **Ohne Wert.** Der Hauptprozess entschlüsselt dafür nichts; ob ein Wert mit dem bekannten Passwort lesbar ist, zeigt erst der Klick.
- Klartext-Lücken: Dateien, die nach Namen und Ort Geheimnisse enthalten (`vault.yml`, `group_vars/*/vault*`, Variablen wie `*_password`), aber nicht verschlüsselt sind. Die Regeln kommen aus dem Secret-Scanner (M2-10), kein zweites Regelwerk.

**Unteraufgaben**
- [x] M7-02.1 Hauptprozess: Liste `{ datei, art: 'datei' | 'wert', id, name?, zeile? }`, gecacht nach Änderungszeit, bei Änderungen im Projekt neu (der vorhandene Projekt-Watcher).
- [x] M7-02.2 Ansicht: Gruppen je Datei, Filter nach ID und nach Art; Klick öffnet die Datei im Editor an der Zeile.
- [x] M7-02.3 Klartext-Lücken als eigene Gruppe mit der Schnellaktion „Verschlüsseln“ (die vorhandene aus dem Scanner), jeweils mit gewählter ID.
- [~] M7-02.4 Je ID die Zahl der Dateien und Werte; füllt die Zeile „zuletzt gesehen in n Dateien“ aus M7-01.
- [x] M7-02.5 Große Projekte: bei Überschreiten der Grenzen steht „unvollständig (n Dateien angesehen)“ statt eines falschen Ergebnisses.

**Umsetzung / Abweichungen**
- `vault.overview` (`src/main/vault/overview.ts`) geht das Projekt einmal durch (Tiefe 8, höchstens 3 000 Dateien; `node_modules`, `.venv`, `.git`, `.ansible` und `.playwerk` werden übergangen) und liefert drei Listen: ganze Dateien (nach Kopf), `!vault`-Werte mit Variablenname, Zeile und ID, und Klartext-Lücken nach der Regel `ansible-secret-variable` des Scanners (Name und Ort, **nie** Wert oder Vorschau). Ohne Zwischenspeicher: die Suche läuft bei jedem Öffnen und bei „Neu suchen“; sie hängt nicht am Projekt-Watcher. Die Zeitmessung „3 000 Dateien unter 2 Sekunden beim zweiten Öffnen“ ist deshalb nicht erfüllt und nicht gemessen.
- Die Erkennung von Inline-Werten (`findInlineVaultValues`) wanderte nach `src/shared/vault-values.ts` und liefert den Variablennamen mit; Editor und Hauptprozess nutzen dieselbe Funktion.
- „Verschlüsseln“ nutzt die vorhandene Schnellaktion des Scanners (`check.encryptSecret`), jetzt mit wählbarer, entsperrter Vault-ID; ist keine entsperrt, heißt der Knopf „Erst entsperren“ und öffnet den Dialog.
- M7-02.4: Die Karten der Übersicht zeigen die Zahl der ganzen Dateien je ID; die Zahl der Inline-Werte je ID steht nur in der Liste darunter, noch nicht auf der Karte.

**Abnahme**
- [x] Unit-Tests: Erkennung von Dateien und Inline-Werten (auch mehrere je Datei, Einrückung), Klartext-Lücken; **kein Wert in der Antwort** (Testgeheimnis).
- [x] E2E: Projekt mit verschlüsselter Datei, zwei Inline-Werten und einer Klartext-Lücke; Klick springt zur Zeile; „Verschlüsseln“ macht die Lücke zu.
- [ ] Zeit: 3 000 Dateien in unter 2 Sekunden beim zweiten Öffnen (Cache).

### M7-03 · Passwort ändern (Rekey)
Status: Entwurf · Aufwand: M · Braucht: M7-01, M7-02

Das einzige, was die Ansicht an neuer Funktion bringt: eine Vault-ID auf ein neues Passwort (und auf Wunsch eine neue ID) umstellen. Das ist ein heikler Vorgang, weil er viele Dateien auf einmal umschreibt; deshalb mit Vorschau und Alles-oder-nichts.

**Technische Voraussetzungen**
- Ganze Dateien: `ansible-vault rekey` mit altem und neuem Passwort über die Ansible-Brücke und die vorhandene Passwort-Sitzung (kein Passwort in der Befehlszeile).
- Inline-Werte: jeder Wert wird mit dem alten Passwort entschlüsselt und mit dem neuen neu verschlüsselt (`encrypt_string`); der Rest der Datei bleibt **Byte für Byte** unverändert (Kommentare, Reihenfolge, Zeilenenden).
- Schreiben: erst alles in temporäre Dateien neben den Zielen, erst wenn alle gelungen sind, umbenennen; bei einem Fehler bleibt der Zustand wie vorher.
- Offene Frage (Spike, vor dem Bau klären): Verhalten von `rekey` und `encrypt_string` bei gemischten IDs in einer Datei.

**Unteraufgaben**
- [ ] M7-03.1 Spike: Rekey einer Datei mit alter und neuer ID, Inline-Werte mit gemischten IDs; Ergebnis in DECISIONS.md.
- [ ] M7-03.2 Vorschau: „n Dateien und m Werte der ID `x` werden neu verschlüsselt“; die Liste kommt aus M7-02.
- [ ] M7-03.3 Dialog für das neue Passwort (zweimal eingeben, optional neue ID), geht einmal an den Hauptprozess.
- [ ] M7-03.4 Vorgang mit Fortschritt und Abbruch (vor dem Umbenennen), alles-oder-nichts.
- [ ] M7-03.5 Bedingungen: Git-Arbeitsbaum sauber oder ausdrücklich bestätigt; Dateien im Editor ohne ungespeicherte Änderungen.
- [ ] M7-03.6 Nach dem Vorgang der Hinweis: **Die alte Historie in Git bleibt mit dem alten Passwort lesbar.** Das neue Passwort muss auf Servern und in der CI getauscht werden; die alte Datei im Repository sollte als kompromittiert gelten.
- [ ] M7-03.7 Das neue Passwort kann im Schlüsselbund gespeichert werden; das alte wird danach vergessen.

**Abnahme**
- [ ] Integrationstests: Rekey einer Datei, von Inline-Werten, gemischt; danach lässt sich mit dem alten Passwort nichts mehr lesen und mit dem neuen alles.
- [ ] Integrationstest: Abbruch nach der Hälfte; **keine** Datei ist verändert.
- [ ] Unit-Test: Der Rest einer YAML-Datei bleibt Byte für Byte gleich (Kommentare, Zeilenenden); kein Passwort und kein Wert in IPC-Antworten, Protokollen und Fehlermeldungen.
- [ ] E2E: Rekey eines Projekts mit zwei Dateien und drei Werten; danach lassen sich alle mit dem neuen Passwort öffnen.
- [ ] Rekey auf einem echten eigenen Projekt (manuell, **zuerst auf einer Kopie**).

### M7-04 · Abnahme Vault-Ansicht
Status: Entwurf · Aufwand: S · Braucht: M7-01, M7-02, M7-03

**Unteraufgaben**
- [ ] M7-04.1 Gesamtszenario als E2E: Projekt mit zwei IDs → Ansicht zeigt Zustand und Fundstellen → entsperren → Klartext-Lücke verschlüsseln → Rekey einer ID → Git-Diff zeigt verdeckte Werte (M6-10).
- [ ] M7-04.2 Tastatur und Screenreader-Beschriftung für Liste und Dialoge geprüft.
- [ ] M7-04.3 Vergleich mit dem Mockup (manuell); CHANGELOG und Plan-Übersicht.

**Abnahme**
- [ ] Gesamtszenario grün auf macOS und Linux; kein Wert in keinem Protokoll des Laufs.

## Nicht Teil dieses Meilensteins

- Passwort-Manager-Funktionen (Passwörter anzeigen, exportieren): **nie**; sie verlassen den Hauptprozess nicht.
- Dauerhaftes Entschlüsseln einer Datei auf der Platte (Klartext auf der Platte).
- Vault-Dateien außerhalb des Projektordners.
- Andere Verfahren als Ansible Vault (SOPS, HashiCorp Vault, Bitwarden).
- Ändern der Vault-IDs in `ansible.cfg` von der Ansicht aus (das bleibt im Projekt-Editor).

## Offene Entscheidungen (für Kai)

1. ~~Vor oder nach v1.0?~~ **Entschieden (Kai, 2026-12-10): vor v1.0.** M5-10 braucht dafür M7-04. Offen bleibt, ob der Rekey (M7-03) auch dazugehört: er hat das größte Risiko und braucht einen Spike. Fällt er weg, entfällt M7-03 und M7-04 braucht nur M7-01 und M7-02.
2. **Rekey überhaupt?** Es ist die einzige neue Funktion; ohne sie ist die Ansicht eine Übersicht. Wer sein Passwort wechseln will, nutzt sonst `ansible-vault rekey` im Terminal.
3. **Mockup:** Es gibt keine Vorlage. Soll Kai eine zeichnen, oder entwerfe ich eine Seite im Stil der vorhandenen (Karten je ID oben, darunter die Liste nach Dateien)?
4. **Ort der Meldung „Klartext-Lücke“:** nur in der Vault-Ansicht oder auch als Hinweis im Dateibaum (die Vault-Marke gibt es dort schon)?
