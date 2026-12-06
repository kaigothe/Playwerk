import { homedir } from 'node:os'
import { join } from 'node:path'

/* Start at login: macOS and Windows have it built in, Linux needs a .desktop file in the autostart folder. */

export const AUTOSTART_FILE = 'playwerk.desktop'

export function autostartDir(home = homedir(), xdgConfig = process.env['XDG_CONFIG_HOME']): string {
  return join(xdgConfig || join(home, '.config'), 'autostart')
}

const quote = (arg: string) =>
  /[\s"'\\$`]/.test(arg) ? `"${arg.replace(/(["\\$`])/g, '\\$1')}"` : arg

/** The `.desktop` file that starts the app minimised into the tray. */
export function desktopEntry(executable: string, args: string[] = ['--hidden']): string {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Playwerk',
    `Exec=${[executable, ...args].map(quote).join(' ')}`,
    'X-GNOME-Autostart-enabled=true',
    'Terminal=false',
    '',
  ].join('\n')
}
