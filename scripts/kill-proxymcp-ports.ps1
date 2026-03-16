# Kill processes LISTENING on ProxyMCP ports (3000, 3001, 4797, 4798).
# Does NOT clear TIME_WAIT; if port still in use after this, wait 1-2 min or use alternate ports (see docs/PORTS.md).

$ports = @(3000, 3001, 4797, 4798)
$pids = @()

foreach ($port in $ports) {
    $lines = netstat -ano | Select-String "LISTENING" | Select-String ":$port\s"
    foreach ($line in $lines) {
        if ($line -match '\s+(\d+)\s*$') {
            $procId = $Matches[1]
            if ($procId -ne '0') { $pids += $procId }
        }
    }
}

$unique = $pids | Sort-Object -Unique
if ($unique.Count -eq 0) {
    Write-Host "No process is LISTENING on 3000, 3001, 4797, 4798."
    exit 0
}

foreach ($p in $unique) {
    Write-Host "Killing PID $p ..."
    taskkill /PID $p /F 2>$null
}
Write-Host "Done. If you still get 'port in use', wait 1-2 min (TIME_WAIT) or use alternate ports (docs/PORTS.md)."
