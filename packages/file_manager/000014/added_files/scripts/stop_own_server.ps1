<#
  stop_own_server.ps1 - Stop only this app's own server that listens on a port.

  Spec (Japanese summary is in docs/startup_scripts.md):
  - If nothing listens on -Port, do nothing and exit 0.
  - If the listening process (or its parent, e.g. the uvicorn --reload supervisor)
    has -Marker in its command line, stop that process tree and exit 0.
  - Otherwise another program owns the port (for example another app on 8001):
    do NOT stop it, print what owns it, and exit 2 so the caller can abort.
  The file is ASCII only so that Windows PowerShell 5.1 reads it correctly.
#>
param(
    [Parameter(Mandatory = $true)][int]$Port,
    [Parameter(Mandatory = $true)][string]$Marker
)

function Get-CommandLine([int]$ProcessId) {
    $p = Get-CimInstance Win32_Process -Filter "ProcessId=$ProcessId" -ErrorAction SilentlyContinue
    if ($p) { return $p } else { return $null }
}

$owners = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique | Where-Object { $_ -gt 0 })
if ($owners.Count -eq 0) {
    Write-Output "Port $Port is free."
    exit 0
}

$targets = @()
foreach ($ownerId in $owners) {
    $proc = Get-CommandLine $ownerId
    if ($proc -and $proc.CommandLine -and $proc.CommandLine.Contains($Marker)) {
        $targets += $ownerId
        continue
    }
    $parent = $null
    if ($proc) { $parent = Get-CommandLine $proc.ParentProcessId }
    if ($parent -and $parent.CommandLine -and $parent.CommandLine.Contains($Marker)) {
        $targets += $parent.ProcessId
        continue
    }
    $name = if ($proc) { $proc.Name } else { "unknown" }
    Write-Output "Port $Port is used by another program (PID $ownerId, $name). It was NOT stopped."
    Write-Output "Set FILE_MANAGER_PORT to another port and start again."
    exit 2
}

foreach ($targetId in ($targets | Select-Object -Unique)) {
    Write-Output "Stopping this app's previous server (PID $targetId) on port $Port ..."
    & taskkill.exe /F /T /PID $targetId | Out-Null
}
for ($i = 0; $i -lt 40; $i++) {
    if (-not (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)) {
        Write-Output "Port $Port is now free."
        exit 0
    }
    Start-Sleep -Milliseconds 250
}
Write-Output "Port $Port is still in use."
exit 2
