# ProxyMCP Docker deploy — build, run, verify
# MCP endpoint: http://localhost:3002/mcp (Cursor config)

$ErrorActionPreference = "Stop"
$projDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $projDir

Write-Host "ProxyMCP Docker Deploy" -ForegroundColor Cyan
Write-Host "=====================" -ForegroundColor Cyan

# Stop any existing container
$name = "proxymcp"
docker rm -f $name 2>&1 | Out-Null

Write-Host "`n1. Building image..." -ForegroundColor Yellow
docker build -t proxymcp .

Write-Host "`n2. Starting container..." -ForegroundColor Yellow
docker run -d --name $name `
  -p 3010:3000 `
  -p 4798:4797 `
  -p 3002:3001 `
  -e WEBMCP_SERVER_TOKEN=proxymcp-docker-token `
  -e WEBMCP_ADVERTISE_PORT=4798 `
  proxymcp node index.js --sse

Start-Sleep -Seconds 6

Write-Host "`n3. Verifying endpoints..." -ForegroundColor Yellow
try {
  $r = Invoke-WebRequest -Uri "http://localhost:3002/" -UseBasicParsing -TimeoutSec 5
  $j = $r.Content | ConvertFrom-Json
  Write-Host "   MCP health: OK ($($j.service))" -ForegroundColor Green
} catch {
  Write-Host "   MCP health: FAIL - $($_.Exception.Message)" -ForegroundColor Red
  docker logs $name
  exit 1
}

$body = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}'
$headers = @{"Content-Type"="application/json"; "Accept"="application/json, text/event-stream"}
try {
  $r = Invoke-WebRequest -Uri "http://localhost:3002/mcp" -Method POST -Headers $headers -Body $body -UseBasicParsing -TimeoutSec 10
  if ($r.StatusCode -eq 200) { Write-Host "   POST /mcp: OK" -ForegroundColor Green } else { Write-Host "   POST /mcp: $($r.StatusCode)" -ForegroundColor Red }
} catch {
  Write-Host "   POST /mcp: FAIL - $($_.Exception.Message)" -ForegroundColor Red
}

try {
  $r = Invoke-WebRequest -Uri "http://localhost:3002/sse" -UseBasicParsing -TimeoutSec 5
  if ($r.StatusCode -eq 200) { Write-Host "   GET /sse: OK" -ForegroundColor Green } else { Write-Host "   GET /sse: $($r.StatusCode)" -ForegroundColor Red }
} catch {
  Write-Host "   GET /sse: FAIL - $($_.Exception.Message)" -ForegroundColor Red
}

Write-Host "`n--- Cursor MCP Config ---" -ForegroundColor Cyan
Write-Host @"
Add to Cursor MCP settings (JSON):

{
  "mcpServers": {
    "proxymcp": {
      "url": "http://localhost:3002/mcp"
    }
  }
}

Ports: Proxy UI http://localhost:3010 | WebMCP ws://localhost:4798/mcp
"@ -ForegroundColor White

Write-Host "`nContainer running. Logs: docker logs -f $name" -ForegroundColor Gray
