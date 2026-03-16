# ProxyMCP Local deploy — run on machine (no Docker)
# MCP endpoint: http://localhost:3001/mcp (Cursor config)

$ErrorActionPreference = "Stop"
$projDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $projDir

Write-Host "ProxyMCP Local Deploy" -ForegroundColor Cyan
Write-Host "====================" -ForegroundColor Cyan

# Use distinct ports to avoid conflicts
$env:PORT = "3000"
$env:WEBMCP_PORT = "4797"
$env:SSE_PORT = "3001"

Write-Host "`nStarting server (Proxy: 3000, WebMCP: 4797, MCP: 3001)..." -ForegroundColor Yellow
Write-Host "Press Ctrl+C to stop`n" -ForegroundColor Gray

node index.js --sse
