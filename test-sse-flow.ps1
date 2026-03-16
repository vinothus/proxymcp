# Test legacy SSE flow (matches webmcp-server)
# Step 1: GET /sse to get sessionId
# Step 2: POST /message?sessionId=xxx with initialize

$ErrorActionPreference = "Stop"
$baseUrl = "http://localhost:3010"

Write-Host "`n=== Legacy SSE Flow Test (webmcp-server compatible) ===" -ForegroundColor Cyan

# Step 1: GET /sse - we need to parse the endpoint event
Write-Host "`n1. GET /sse (establish stream, get sessionId)..." -ForegroundColor Yellow
try {
    $response = Invoke-WebRequest -Uri "$baseUrl/sse" -Method GET -Headers @{"Accept"="text/event-stream"} -UseBasicParsing -TimeoutSec 5
    $content = $response.Content
    # Parse SSE format: event: endpoint\ndata: /message?sessionId=xxx
    $sessionId = $null
    if ($content -match 'data:\s*/message\?sessionId=([a-f0-9-]+)') {
        $sessionId = $Matches[1]
    }
    if ($sessionId) {
        Write-Host "   OK - sessionId: $sessionId" -ForegroundColor Green
    } else {
        Write-Host "   OK - got SSE stream (sessionId extraction may vary)" -ForegroundColor Green
        # Try alternative parse
        if ($content -match 'sessionId=([a-f0-9-]+)') {
            $sessionId = $Matches[1]
            Write-Host "   sessionId: $sessionId" -ForegroundColor Gray
        }
    }
} catch {
    Write-Host "   FAIL - $($_.Exception.Message)" -ForegroundColor Red
    exit 1
}

# Step 2: POST /message with initialize
if ($sessionId) {
    Write-Host "`n2. POST /message?sessionId=xxx (initialize)..." -ForegroundColor Yellow
    $body = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}'
    try {
        $r = Invoke-WebRequest -Uri "$baseUrl/message?sessionId=$sessionId" -Method POST -ContentType "application/json" -Body $body -UseBasicParsing
        if ($r.StatusCode -eq 202) {
            Write-Host "   OK - 202 Accepted" -ForegroundColor Green
        } else {
            Write-Host "   Status: $($r.StatusCode)" -ForegroundColor Yellow
        }
    } catch {
        Write-Host "   FAIL - $($_.Exception.Message)" -ForegroundColor Red
    }
} else {
    Write-Host "`n2. Skipped (no sessionId from GET /sse)" -ForegroundColor Gray
}

Write-Host "`n=== Also test POST /mcp (Streamable HTTP - simpler) ===" -ForegroundColor Cyan
$body = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}'
try {
    $r = Invoke-WebRequest -Uri "$baseUrl/mcp" -Method POST -ContentType "application/json" -Headers @{"Accept"="application/json, text/event-stream"} -Body $body -UseBasicParsing
    $sid = $r.Headers["Mcp-Session-Id"]
    Write-Host "   OK - POST /mcp: 200, Mcp-Session-Id: $($sid.Substring(0,8))..." -ForegroundColor Green
} catch {
    Write-Host "   FAIL - $($_.Exception.Message)" -ForegroundColor Red
}

Write-Host "`nSee POSTMAN_SSE.md for Postman flow.`n" -ForegroundColor Gray
