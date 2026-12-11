# IPC-Vertrag

Das Fenster darf nichts selbst tun (kein Dateizugriff, kein Prozess). Es fragt den Hauptprozess über einen **Vertrag**, der an einer Stelle steht: `src/shared/ipc/contract.ts`. Aus ihm entstehen Typen, Eingabeprüfung, Preload und Handler.

## Aufbau

```ts
export const ipcContract = {
  docs: {
    export: procedure(z.object({ readme: z.boolean(), html: z.boolean() }))
      .returns<{ readmes: string[] }>(),
  },
  run: {
    start: stream(z.object({ playbook: z.string() })).emits<RunEvent>(),
  },
}
```

- Ein **Bereich** (`docs`, `git`, `vault` …) gruppiert Aufrufe. Der Kanalname ist `playwerk:<bereich>.<name>` (klein geschriebener Bereich, Name in camelCase; ein Test prüft das).
- Eine `procedure` antwortet einmal mit einem `IpcResult`: `{ ok: true, value }` oder `{ ok: false, error: { code, message } }`. Fehlercodes: `invalid-input`, `forbidden`, `not-found`, `exists`, `conflict`, `cancelled`, `unavailable`, `internal`; das Fenster übersetzt den Code in einen Text.
- Ein `stream` sendet Ereignisse über einen eigenen `MessagePort`, bis er endet, scheitert oder das Fenster abbricht (Lauf, Terminal, Download).

## Eine neue Funktion hinzufügen

1. **Vertrag:** Aufruf in `src/shared/ipc/contract.ts` mit einem zod-Schema für die Eingabe (Längen begrenzen!) und dem Typ der Antwort.
2. **Handler:** in `src/main/ipc/implementation.ts` (der Compiler verlangt jeden Aufruf des Vertrags). Fehler in `IpcFailure` mit passendem Code übersetzen; Pfade des Fensters immer mit `resolveInside` prüfen.
3. **Fenster:** `window.playwerk.<bereich>.<name>(…)` aufrufen, Ergebnis mit `unwrap` (`src/renderer/src/lib/ipc.ts`) auswerten.
4. **Tests:** Attrappe in `test/setup/renderer.ts` (für die Komponententests) und, bei einem neuen **Bereich**, die Liste in `test/e2e/security.spec.ts` (der Test prüft, dass `window.playwerk` genau diese Bereiche hat).

## Sicherheit

- Der Hauptprozess prüft **jede** Eingabe mit dem Schema, bevor ein Handler sie sieht; ein Verstoß ergibt `invalid-input`, kein Absturz.
- Der Preload gibt nur die Funktionen des Vertrags frei, nie `ipcRenderer` selbst.
- Dateipfade aus dem Fenster sind relativ zum Projekt und werden gegen Ausbruch (`..`, Symlinks) geprüft.
