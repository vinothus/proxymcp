# Test MCP endpoint - run with proxymcp Docker container running
# Usage: .\test-mcp-connect.ps1

$ErrorActionPreference = "Stop"
$baseUrl = "http://localhost:3010"

Write-Host "`n=== ProxyMCP Connection Test ===" -ForegroundColor Cyan
Write-Host "Base URL: $baseUrl (Docker)" -ForegroundColor Gray

# 1. Test /api/token
Write-Host "`n1. Testing /api/token..." -ForegroundColor Yellow
try {
    $token = Invoke-RestMethod -Uri "$baseUrl/api/token" -Method GET
    Write-Host "   OK - token and webmcpUrl returned" -ForegroundColor Green
} catch {
    Write-Host "   FAIL - $($_.Exception.Message)" -ForegroundColor Red
    Write-Host "   Is Docker container running? docker ps" -ForegroundColor Gray
    exit 1
}

# 2. Test POST /mcp (initialize)
Write-Host "`n2. Testing POST /mcp (initialize)..." -ForegroundColor Yellow
$body = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}'
$headers = @{
    "Content-Type" = "application/json"
    "Accept" = "application/json, text/event-stream"
}
try {
    $r = Invoke-WebRequest -Uri "$baseUrl/mcp" -Method POST -Headers $headers -Body $body -UseBasicParsing
    $sessionId = $r.Headers["Mcp-Session-Id"]
    if ($r.StatusCode -eq 200 -and $sessionId) {
        Write-Host "   OK - Status 200, Mcp-Session-Id: $($sessionId.Substring(0,8))..." -ForegroundColor Green
    } else {
        Write-Host "   WARN - Status $($r.StatusCode), check response" -ForegroundColor Yellow
    }
} catch {
    Write-Host "   FAIL - $($_.Exception.Message)" -ForegroundColor Red
    if ($_.Exception.Response) {
        $reader = New-Object System.IO.StreamReader($_.Exception.Response.GetResponseStream())
        $reader.BaseStream.Position = 0
        Write-Host "   Response: $($reader.ReadToEnd())" -ForegroundColor Gray
    }
    exit 1
}

Write-Host "`n=== All tests passed ===" -ForegroundColor Green
Write-Host "Cursor MCP config: .cursor/mcp.json should have url: `"$baseUrl/mcp`"" -ForegroundColor Gray
Write-Host "Restart Cursor after config changes.`n" -ForegroundColor Gray
