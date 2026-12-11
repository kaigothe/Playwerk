# Installation

Playwerk braucht **Ansible auf dem Rechner, der Ansible ausführt** (dem „Controller“). Playwerk bringt Ansible nicht mit, sondern nutzt die vorhandene Installation und hilft beim Einrichten: Beim ersten Start prüft die App, was fehlt, und bietet an, es zu installieren.

| Was                                | Wofür                                          | Pflicht |
| ---------------------------------- | ---------------------------------------------- | ------- |
| `ansible-core` 2.17 oder neuer     | Läufe, Inventar, Variablen, Modul-Dokumentation | ja      |
| `git`                              | Git-Ansicht, Secret-Scanner-Hook               | ja      |
| `ansible-lint`                     | Prüfung im Editor und im Bereich „Ausführen“   | nein    |

## Stand der Pakete

Fertige, signierte Installationspakete sind für Version 1.0 geplant ([M5-08](../plan/M5-v1.0-open-source-release.md)). Bis dahin startet Playwerk aus dem Quellcode:

```bash
git clone https://github.com/kaigothe/Playwerk.git
cd Playwerk
npm install
npm run dev
```

Voraussetzung: Node.js 24 oder neuer. Ein lauffähiges Paket baust du mit `npm run package:mac` oder `npm run package:linux`; es ist nicht signiert.

## macOS

1. Ansible installieren, zum Beispiel mit Homebrew: `brew install ansible` (oder `pipx install ansible-core`).
2. Optional: `brew install ansible-lint`.
3. Playwerk starten. Findet die App Ansible nicht, zeigt sie unter „Einstellungen“, welche Werkzeuge fehlen. Liegt Ansible in einem ungewöhnlichen Ordner (zum Beispiel ein Python-venv), trage dort den Ordner mit `ansible` und `ansible-playbook` ein.

Playwerk liest den Suchpfad deiner Login-Shell, damit Programme aus Homebrew gefunden werden, auch wenn die App aus dem Finder gestartet wird.

## Linux

1. Ansible über den Paketmanager oder `pipx` installieren: `pipx install --include-deps ansible` (oder `sudo apt install ansible-core`, `sudo dnf install ansible-core`).
2. Optional: `pipx install ansible-lint`.
3. Playwerk starten. Der Vault-Schlüsselbund braucht `libsecret` oder KWallet; ohne sie merkt sich Playwerk das Vault-Passwort nur für die Sitzung und sagt es im Dialog.

## Windows mit WSL2

Ansible läuft nicht unter Windows selbst, sondern in **WSL2**. Playwerk startet die Werkzeuge dort.

1. WSL2 mit einer Distribution einrichten (`wsl --install` in einer Administrator-PowerShell, danach neu starten).
2. In der Distribution Ansible installieren: `sudo apt update && sudo apt install -y pipx git && pipx install --include-deps ansible`.
3. Playwerk starten. Es nimmt die Standard-Distribution, in der Ansible läuft (sonst die erste, in der Ansible gefunden wird); eine Auswahl in den Einstellungen gibt es noch nicht. Projekte liegen am besten **im WSL-Dateisystem** (`\\wsl$\<Distribution>\home\…`): das ist deutlich schneller als `C:\`.

Hinweis: Windows mit WSL2 ist gebaut, aber noch nicht auf echter Hardware geprüft. Fehler dort bitte als Issue melden.

## Wenn der Start mit „Electron uninstall“ abbricht

Dann fehlt das Electron-Programm selbst. Im Projektordner: `node node_modules/electron/install.js`, danach `npm run dev`. Ursachen sind ein abgebrochener Download, eine gesperrte Verbindung oder `ignore-scripts` in der npm-Einstellung.

## Wenn die App abstürzt

Stürzt ein Teil der App ab (die Seite des Fensters, ein Hilfsprozess), schreibt Playwerk einen **Absturzbericht** in den Datenordner der App unter `crash-reports/` und lädt die Seite neu. Der Bericht bleibt auf deinem Rechner; **nichts wird gesendet**. Er nennt Version, System und Grund, ohne Projektpfade außerhalb deines Home-Ordners und ohne Geheimnisse. Willst du einen Fehler melden, lies die Datei und hänge sie nur an, wenn du das möchtest.

Datenordner: macOS `~/Library/Application Support/Playwerk`, Linux `~/.config/Playwerk`, Windows `%APPDATA%\Playwerk`.
