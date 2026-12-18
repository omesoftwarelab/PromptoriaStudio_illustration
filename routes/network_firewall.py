"""Windows-only firewall management for this installation."""
import base64
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path


def _encoded(script):
    return base64.b64encode(script.encode('utf-16le')).decode('ascii')


def _run(script, elevated=False):
    if os.name != 'nt':
        raise RuntimeError('Windows firewall is available only on Windows.')
    exe = str(Path(os.environ['SystemRoot']) / 'System32/WindowsPowerShell/v1.0/powershell.exe')
    script = "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; " + script
    if elevated:
        payload = _encoded('try { ' + script + '; exit 0 } catch { exit 1 }')
        script = f"$p=Start-Process -FilePath '{exe.replace(chr(39), chr(39)*2)}' -ArgumentList '-NoProfile -NonInteractive -EncodedCommand {payload}' -Verb RunAs -Wait -PassThru; exit $p.ExitCode"
    result = subprocess.run([exe, '-NoProfile', '-NonInteractive', '-EncodedCommand', _encoded(script)], capture_output=True, encoding='utf-8', errors='replace', creationflags=subprocess.CREATE_NO_WINDOW, timeout=None if elevated else 20)
    if elevated and result.returncode == 2:
        raise RuntimeError('ファイアウォール設定の復元に失敗しました。')
    if result.returncode:
        raise RuntimeError('Firewall configuration failed or administrator approval was cancelled.' if elevated else 'Windows network query failed.')
    return result.stdout.strip()


def _spec(config, host):
    root = str(Path(__file__).resolve().parent.parent).casefold()
    prefix = 'PromptoriaStudio-' + hashlib.sha256(root.encode()).hexdigest()[:16]
    return dict(host=host or '', program=str(Path(sys.executable).resolve()), pid=os.getpid(), enabled=config['tailscale'], active=[config['tailscale'], bool(config['tailscale'] and config.get('mobile_username') and config.get('mobile_password_hash'))], ports=[config['port'], config['muse_port'], config['mobile_port']], names=[prefix+'-MUSE', prefix+'-MobileViewer'])


def _header(spec):
    encoded = base64.b64encode(json.dumps(spec).encode()).decode()
    return f"$s=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{encoded}')) | ConvertFrom-Json; "


CHECK = r'''
if ($s.enabled) {
  $iface = @(Get-NetIPAddress -AddressFamily IPv4 -IPAddress $s.host | Where-Object { $_.InterfaceAlias -eq 'Tailscale' })
  if ($iface.Count -ne 1) { throw 'Tailscale interface not found' }
}
'''
MATCH = r'''
function Matches($i) {
  $r = @(Get-NetFirewallRule -Name $s.names[$i] -ErrorAction SilentlyContinue)
  if ($r.Count -eq 0 -and !$s.active[$i]) { return $true }; if ($r.Count -ne 1) { return $false }
  if (!$s.active[$i]) { return ($r[0].Enabled -eq 'False') }
  $p = $r | Get-NetFirewallPortFilter; $a = $r | Get-NetFirewallAddressFilter
  $f = $r | Get-NetFirewallInterfaceFilter; $app = $r | Get-NetFirewallApplicationFilter
  return ($r.Enabled -eq 'True' -and $r.Direction -eq 'Inbound' -and $r.Action -eq 'Allow' -and $r.Profile -eq 'Any' -and $p.Protocol -eq 'TCP' -and "$($p.LocalPort)" -eq "$($s.ports[$i+1])" -and "$($a.LocalAddress)" -in @($s.host, "$($s.host)/32") -and "$($a.RemoteAddress)" -in @('100.64.0.0/10', '100.64.0.0/255.192.0.0') -and "$($f.InterfaceAlias)" -eq 'Tailscale' -and $app.Program -eq $s.program)
}
'''


def status(config, host):
    spec = _spec(config, host)
    raw = _run(_header(spec) + CHECK + MATCH + "@{muse=(Matches 0); mobile=(Matches 1)} | ConvertTo-Json -Compress")
    return json.loads(raw)


SNAPSHOT = r'''
# Capture the managed rules before making any changes.
$before = @{}
foreach ($name in $s.names) {
  $r = Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue
  if ($r) {
    $p = $r | Get-NetFirewallPortFilter; $a = $r | Get-NetFirewallAddressFilter
    $f = $r | Get-NetFirewallInterfaceFilter; $app = $r | Get-NetFirewallApplicationFilter
    $before[$name] = @{ Enabled=[string]$r.Enabled; Direction=[string]$r.Direction; Action=[string]$r.Action; Profile=[string]$r.Profile; Protocol=[string]$p.Protocol; LocalPort=$p.LocalPort; RemoteAddress=$a.RemoteAddress; LocalAddress=$a.LocalAddress; InterfaceAlias=$f.InterfaceAlias; Program=$app.Program }
  }
}
'''


def configure(config, host):
    spec = _spec(config, host)
    current = status(config, host)
    if all(current.values()):
        return None
    before = json.loads(_run(_header(spec) + SNAPSHOT + '$before | ConvertTo-Json -Depth 6 -Compress'))
    _run(_header(spec) + CHECK + MATCH + SNAPSHOT + r'''
$changed = @()
try {
  for ($i=0; $i -lt 2; $i++) {
    if (Matches $i) { continue }
    $name = $s.names[$i]
    $changed += $name
    $old = Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue
    if (!$s.active[$i]) { if ($old) { $old | Disable-NetFirewallRule }; continue }
    $params = @{ Direction='Inbound'; Action='Allow'; Protocol='TCP'; LocalPort=$s.ports[$i+1]; LocalAddress=$s.host; RemoteAddress='100.64.0.0/10'; InterfaceAlias='Tailscale'; Program=$s.program; Profile='Any'; Enabled='True' }
    if ($old) { Set-NetFirewallRule -Name $name @params | Out-Null }
    else { New-NetFirewallRule -Name $name -DisplayName $name @params | Out-Null }
  }
  if (!(Matches 0) -or !(Matches 1)) { throw 'Firewall rule verification failed.' }
} catch {
  $failure = $_
  $restoreFailed = $false
  foreach ($name in $changed) {
    try {
      $r = Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue
      if ($before.ContainsKey($name)) {
        $params = $before[$name]
        if ($r) { Set-NetFirewallRule -Name $name @params | Out-Null }
        else { New-NetFirewallRule -Name $name -DisplayName $name @params | Out-Null }
      } elseif ($r) { $r | Remove-NetFirewallRule }
    } catch { $restoreFailed = $true }
  }
  if ($restoreFailed) { exit 2 }
  throw $failure
}
''', elevated=True)

    return (spec, before)


def restore(snapshot):
    if snapshot is None:
        return
    spec, before = snapshot
    encoded = base64.b64encode(json.dumps(before).encode()).decode()
    _run(_header(spec) + f"$saved=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{encoded}')) | ConvertFrom-Json; " + r'''
$failed = $false
foreach ($name in $s.names) {
  try {
    $r = Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue
    $property = $saved.PSObject.Properties[$name]
    if ($property) {
      $params = @{}
      foreach ($p in $property.Value.PSObject.Properties) { $params[$p.Name] = $p.Value }
      if ($r) { Set-NetFirewallRule -Name $name @params | Out-Null }
      else { New-NetFirewallRule -Name $name -DisplayName $name @params | Out-Null }
    } elseif ($r) { $r | Remove-NetFirewallRule }
  } catch { $failed = $true }
}
if ($failed) { exit 2 }
''', elevated=True)
