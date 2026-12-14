# Eine neue Einstellung anlegen

Alle Einstellungen stehen **an einer Stelle**: in [src/shared/settings/registry.ts](../../src/shared/settings/registry.ts). Daraus entstehen der Typ `UserSettings`, die Standardwerte, die Prüfung der gespeicherten Datei, die Prüfung jeder Änderung (`settings.update`) und die Ansicht mit Kategorien und Suche. Es gibt nichts weiter von Hand einzutragen.

## In drei Schritten

1. **Eintrag in `settingDefs`** (Registry):

   ```ts
   {
     key: 'confirmDelete',          // Schlüssel in der settings.json
     type: 'boolean',               // boolean | enum | number | text | path | custom | panel
     category: 'general',           // eine Kategorie aus settingCategories
     titleKey: 'settings.confirmDelete',
     descriptionKey: 'settings.confirmDeleteHint',
     keywords: ['löschen', 'delete'], // zusätzliche Suchbegriffe
     default: true,
     testId: 'settings-confirm-delete',
   }
   ```

2. **Texte** in `src/renderer/src/i18n/locales/de.json` und `en.json` unter den angegebenen Schlüsseln.
3. **Lesen**: `useSettingsStore((state) => state.settings?.confirmDelete)` im Fenster, `getSettings().get().confirmDelete` im Hauptprozess. Der Wert ist typsicher, weil der Typ aus dem Eintrag stammt.

Fertig: Die Einstellung erscheint in ihrer Kategorie, ist über die Suche zu finden, zeigt „Geändert“ und „Auf Standard zurücksetzen“, wird gespeichert und geprüft.

## Typen und ihre Bedienelemente

| `type` | Bedienelement | Weitere Angaben |
| --- | --- | --- |
| `boolean` | Schalter (Kontrollkästchen) | `default` |
| `enum` | Optionsgruppe bis 4 Werte, sonst Liste (`control: 'select'` erzwingt die Liste) | `options`, `default`, `optionKeyPrefix` (Texte `<prefix>.<option>`) |
| `number` | Zahl mit Einheit | `default`, `min`, `max`, `step`, `unitKey` |
| `text`, `path` | Textfeld, ohne Standardwert | `optional: true`; Entfernen mit `null` |
| `custom` | eigene Komponente, Wert mit eigenem `schema` | `default`, `schema`, `component` |
| `panel` | nur ein Platz in der Ansicht, kein Wert (z. B. die Umgebungsprüfung) | `component` |

## Weitere Möglichkeiten eines Eintrags

- `when: { key, equals }`: Die Einstellung erscheint nur, solange eine andere diesen Wert hat (so die Verzögerung beim automatischen Speichern).
- `hidden: true`: wird gespeichert und geprüft, aber nicht angezeigt (z. B. die Breite des Dateiexplorers).
- `platforms`: nur auf diesen Systemen.
- `component`: eine eigene Komponente ersetzt das Standard-Bedienelement; `extra`: eine Komponente erscheint unter dem Standard-Bedienelement. Die Komponenten stehen in `src/renderer/src/settings/custom.tsx` und sind in `components.ts` angemeldet. Titel, „Geändert“, Zurücksetzen und die Suche bleiben dieselben wie bei den anderen.
- Soll sich beim Ändern noch etwas ändern (das Theme färbt die App sofort), steht das in `effects` in `src/renderer/src/views/settings-view.tsx`; im Hauptprozess in `settings.update` in `src/main/ipc/implementation.ts`.

## Neue Kategorie

Ein Eintrag in `settingCategories` (Schlüssel, Titel-Text, Icon). Das Icon muss in `ICONS` in `settings-page.tsx` stehen.

## Was die Tests prüfen

`test/integration/settings-registry.test.ts` prüft, dass jeder Eintrag eine bekannte Kategorie und Texte in Deutsch und Englisch hat, dass die Standardwerte stimmen und dass Grenzen eingehalten werden. Eine Einstellung ohne Texte lässt die CI also scheitern.
