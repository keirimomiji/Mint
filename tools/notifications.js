import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const icon = new URL('../assets/mint-icon.png', import.meta.url);

export function nativeNotification(title, body, platform = process.platform, env = process.env) {
  if (env.SSH_CONNECTION || env.SSH_TTY) return null;
  if (platform === 'darwin') {
    return ['/usr/bin/osascript', ['-e', 'on run argv', '-e',
      'display notification (item 2 of argv) with title (item 1 of argv)', '-e', 'end run', title, body]];
  }
  if (platform === 'linux' && (env.WAYLAND_DISPLAY || env.DISPLAY || env.DBUS_SESSION_BUS_ADDRESS)) {
    return ['notify-send', ['--app-name=Mint', `--icon=${fileURLToPath(icon)}`, '--expire-time=3500', '--', title, body]];
  }
  if (platform === 'win32' && env.SESSIONNAME !== 'Services') {
    const xmlEscape = (value) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
    const xml = `<toast duration="short"><visual><binding template="ToastGeneric"><image placement="appLogoOverride" src="${xmlEscape(icon.href)}"/><text>${xmlEscape(title)}</text><text>${xmlEscape(body)}</text></binding></visual><audio silent="true"/></toast>`;
    const encodedXml = Buffer.from(xml).toString('base64');
    const command = `
$ErrorActionPreference = 'Stop'
if (-not [Environment]::UserInteractive) { exit 1 }
$app = @(Get-StartApps | Where-Object AppID -eq 'Microsoft.Windows.PowerShell')
if (-not $app.Count) { exit 1 }
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null
[Windows.UI.Notifications.ToastNotification, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] > $null
$doc = [Windows.Data.Xml.Dom.XmlDocument]::new()
$doc.LoadXml([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedXml}')))
$notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('Microsoft.Windows.PowerShell')
if ($notifier.Setting -ne 'Enabled') { exit 1 }
$notifier.Show([Windows.UI.Notifications.ToastNotification]::new($doc))
`;
    return ['powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64')]];
  }
  return null;
}

export async function notify(prefs, title, body, { terminal = true, run = execute, write = console.error } = {}) {
  if (prefs.notifications === 'off') return;
  if (prefs.notifications === 'auto') {
    const native = nativeNotification(title, body);
    if (native) {
      try {
        await run(...native, { timeout: 2500, windowsHide: true });
        return;
      } catch {
        // Missing desktop services and denied OS notifications use the terminal.
      }
    }
  }
  if (terminal) write(`Mint: ${title}. ${body}`);
}
