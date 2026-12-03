# Misst Ansible unter Windows mit WSL2 (Plan M1-15.4). Nicht automatisch ausgeführt: braucht einen
# Windows-Rechner mit WSL2, einer Distribution mit ansible-core und dem Playwerk-Repository.
#
#   powershell -File scripts\wsl-measure.ps1 -Distro Ubuntu
#
# Misst `ansible-inventory --list` und einen kleinen Lauf des Test-Projekts, einmal mit dem Projekt
# auf dem Windows-Dateisystem (/mnt/c/...) und einmal in der Distribution (~/playwerk-measure).
param([string]$Distro = "Ubuntu", [int]$Runs = 5)

$project = (Resolve-Path "$PSScriptRoot\..\test\fixtures\projekt-basis").Path
$wslWin = (wsl.exe -d $Distro --exec wslpath -u ($project -replace '\\', '/')).Trim()
$home = (wsl.exe -d $Distro --exec sh -c 'echo $HOME').Trim()
$linux = "$home/playwerk-measure"

wsl.exe -d $Distro --exec sh -c "rm -rf '$linux' && mkdir -p '$linux' && cp -r '$wslWin/.' '$linux/'" | Out-Null

function Measure-Command-Ms($dir, $args) {
  $times = 1..$Runs | ForEach-Object {
    (Measure-Command { wsl.exe -d $Distro --cd $dir --exec @args | Out-Null }).TotalMilliseconds
  }
  $sorted = $times | Sort-Object
  [pscustomobject]@{ Median = [math]::Round($sorted[[int]($Runs / 2)]); Min = [math]::Round($sorted[0]); Max = [math]::Round($sorted[-1]) }
}

foreach ($place in @(@{ Name = "Windows (/mnt/c)"; Dir = $wslWin }, @{ Name = "Distribution (~)"; Dir = $linux })) {
  Write-Host "== $($place.Name)"
  Write-Host "ansible-inventory --list:"
  Measure-Command-Ms $place.Dir @("ansible-inventory", "-i", "inventory/hosts.yml", "--list", "--vault-password-file", ".vault-pass-test")
  Write-Host "ansible-playbook playbooks/ping.yml:"
  Measure-Command-Ms $place.Dir @("ansible-playbook", "-i", "inventory/hosts.yml", "playbooks/ping.yml", "--vault-password-file", ".vault-pass-test")
}
Write-Host "Leerlauf (wsl.exe --exec true):"
Measure-Command-Ms "~" @("true")
