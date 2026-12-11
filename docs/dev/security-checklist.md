# Electron-Sicherheitscheckliste (M5-09.1)

Stand: Electron 45.6. Grundlage ist die [Sicherheits-Checkliste der Electron-Dokumentation](https://www.electronjs.org/docs/latest/tutorial/security#checklist-security-recommendations). Jede Zeile nennt, **wo** die Regel im Code steht, damit sie nachgeprüft werden kann.

| #   | Empfehlung                                      | Stand | Wo                                                                                      |
| --- | ----------------------------------------------- | ----- | --------------------------------------------------------------------------------------- |
| 1   | Nur sichere Inhalte laden (kein HTTP)           | ✅    | Das Fenster lädt nur die eigene Datei (`loadFile`) bzw. im Entwicklungsmodus den Vite-Server (`src/main/index.ts`) |
| 2   | Node-Integration für Fremdinhalte aus           | ✅    | `nodeIntegration: false` (`src/main/window-options.ts`); es gibt keine Fremdinhalte      |
| 3   | Context Isolation an                            | ✅    | `contextIsolation: true`                                                                |
| 4   | Berechtigungsanfragen behandeln                 | ✅    | alle verweigert (`src/main/security/index.ts`)                                          |
| 5   | `webSecurity` nicht abschalten                  | ✅    | `webSecurity: true`                                                                     |
| 6   | Content-Security-Policy                         | ✅    | beim Build eingefügt (`config/csp.ts`, getestet); kein `unsafe-inline`, kein `eval`     |
| 7   | `allowRunningInsecureContent` nicht setzen      | ✅    | nicht gesetzt (Voreinstellung: aus)                                                     |
| 8   | Experimentelle Funktionen nicht aktivieren      | ✅    | nicht gesetzt                                                                           |
| 9   | `enableBlinkFeatures` nicht verwenden           | ✅    | nicht gesetzt; zusätzlich `disableBlinkFeatures: 'Auxclick'`                            |
| 10  | `<webview>` nicht verwenden                     | ✅    | `will-attach-webview` wird abgewiesen                                                   |
| 11  | Navigation begrenzen                            | ✅    | `will-navigate` nur zur eigenen Seite                                                   |
| 12  | Neue Fenster begrenzen                          | ✅    | `setWindowOpenHandler` verweigert immer; https-Links öffnen im Browser                  |
| 13  | `shell.openExternal` nur mit geprüften URLs     | ✅    | nur `https` (`isAllowedExternalUrl`, auch im IPC-Vertrag geprüft)                       |
| 14  | Aktuelle Electron-Version                       | ✅    | 45.x; der Dependabot-Eintrag meldet neue Versionen (`.github/dependabot.yml`)           |
| 15  | Absender von IPC-Nachrichten prüfen             | ✅    | `isTrustedSender` vor jeder Eingabeprüfung (`src/main/ipc/register.ts`)                 |
| 16  | Sandbox an                                      | ✅    | `sandbox: true` und `app.enableSandbox()` für alle Fenster                              |
| 17  | Eigene Protokolle statt `file://`               | ➖    | nicht umgesetzt; das Fenster lädt aus dem eigenen Paket, `grantFileProtocolExtraPrivileges` bleibt an (siehe unten) |
| 18  | Die Eingaben jedes IPC-Aufrufs prüfen           | ✅    | zod-Schema je Aufruf, vor dem Handler ([IPC-Vertrag](ipc.md))                           |

Zusätzlich: Ein E2E-Test (`test/e2e/security.spec.ts`) prüft, dass alle Fenster sandboxed und isoliert laufen und dass `window.playwerk` genau die erwarteten Bereiche hat.

## Fuses

Fuses sind Schalter, die beim Packen in das Programm geschrieben werden (`electronFuses` in `electron-builder.yml`). Sie entfernen, was die App nicht braucht.

| Fuse                                   | Wert | Begründung                                                                                                  |
| -------------------------------------- | ---- | ----------------------------------------------------------------------------------------------------------- |
| `enableNodeCliInspectArguments`        | aus  | `--inspect` am Hauptprozess der App ist wirkungslos (geprüft am gepackten Programm: kein Debug-Port)          |
| `enableCookieEncryption`               | an   | kostet nichts; die App nutzt keine Cookies                                                                  |
| `onlyLoadAppFromAsar`                  | an   | die App wird nur aus `app.asar` geladen, kein untergeschobener `app`-Ordner                                 |
| `runAsNode`                            | **an, mit Absicht** | Der Language Server, der Git-Hook und die Kommandozeile (`playwerk docs`, `scan`) starten das eigene Programm mit `ELECTRON_RUN_AS_NODE=1`. Ohne die Fuse gingen sie nicht (M2-10). |
| `enableNodeOptionsEnvironmentVariable` | **an, mit Absicht** | Sie schließt `NODE_EXTRA_CA_CERTS` ein, das man hinter einem Firmen-Proxy für den Modell-Download braucht. |
| `grantFileProtocolExtraPrivileges`     | an   | das Fenster wird über `file://` geladen; ein eigenes Protokoll wäre die Alternative (offen, siehe Punkt 17) |
| `enableEmbeddedAsarIntegrityValidation`| aus  | braucht das signierte Paket; kommt mit M5-08                                                                |

**Grenze der Aussage:** Mit `runAsNode` an kann jemand, der das Programm mit `ELECTRON_RUN_AS_NODE=1` startet, beliebigen Node-Code ausführen (auch mit `--inspect`; geprüft). Das gilt nur für Menschen, die ohnehin Programme als derselbe Benutzer starten dürfen; es ist keine Rechteausweitung. Die Fuse schützt hier also den Hauptprozess der App, nicht das Programm als Werkzeug.

## macOS: ad-hoc-Signatur

Das Umschalten einer Fuse ändert das Programm und macht die mitgelieferte Signatur ungültig; auf Apple Silicon beendet das System die App dann sofort (Exit 137, gemessen). Unsignierte Builds bekommen deshalb eine Ad-hoc-Signatur (`scripts/adhoc-sign.mjs`, `afterSign`). Mit einem echten Zertifikat (`CSC_LINK`/`CSC_NAME`, M5-08) signiert electron-builder selbst, und das Skript tut nichts.

## Abhängigkeiten

- `npm audit --omit=dev --audit-level=high` läuft in der CI und bricht bei „hoch“ oder „kritisch“ ab.
- Dependabot meldet Updates (`.github/dependabot.yml`): wöchentlich für npm (kleine Updates gebündelt), monatlich für GitHub Actions.
- Stand beim Anlegen: 2 Befunde der Stufe „mittel“, beide `glob` im Language Server (`GHSA-qxr8-q827-836c`, `GHSA-c6wh-w8c3-cv3g`); die Behebung ist ein Hauptversionssprung des Servers. Die betroffene Funktion (`ignore`-Muster mit Klammern) bekommt dort kein Fremder zu sehen. Beobachten.
