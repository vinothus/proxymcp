# Cursor MCP Setup for ProxyMCP

## Recommended: Use stdio (most reliable)

**stdio avoids all HTTP/SSE issues.** Use this if you get "Cannot POST" or "invalid_union":

```json
{
  "mcpServers": {
    "proxymcp": {
      "command": "node",
      "args": ["C:\\Users\\vipaul\\webmcp_demo\\proxymcp\\index.js", "--stdio"],
      "cwd": "C:\\Users\\vipaul\\webmcp_demo\\proxymcp"
    }
  }
}
```

Replace the path with your actual proxymcp folder.

**Option A — With server (recommended):** Use `--with-server` so the full stack starts automatically:
```json
{
  "mcpServers": {
    "proxymcp": {
      "command": "node",
      "args": ["C:\\Users\\vipaul\\webmcp_demo\\proxymcp\\index.js", "--stdio", "--with-server"],
      "cwd": "C:\\Users\\vipaul\\webmcp_demo\\proxymcp"
    }
  }
}
```
- MCP connects to Cursor **immediately** (no timeout). The proxy server and browser load in the background.
- Tools register **on the fly** when WebMCP is ready (WebSocket retries until connected).
- Then open **http://localhost:3001** in your browser — the StealthProxy page auto-connects and loads all 20+ tools.
- Uses WebMCP port **4798** by default (not 4797) to avoid EADDRINUSE. Override with `EMBEDDED_WEBMCP_PORT`.

**Option B — Separate server:** Run `npm run start:sse` in another terminal first, then use `--stdio` only (no `--with-server`).

---

## If you prefer HTTP (streamable-http)

### Single URL (with `--sse`)

MCP is **mounted on the proxy** port. Use the same URL:

| Run mode | Proxy UI | MCP URL (correct) |
|----------|----------|--------------------|
| Local    | http://localhost:3000 | **http://localhost:3000/mcp** |
| Docker   | http://localhost:3010 | **http://localhost:3010/mcp** |

### Cursor config (proxy-webmcp or URL-based)

**Local:**
```json
{
  "mcpServers": {
    "proxymcp": {
      "url": "http://localhost:3000/mcp"
    }
  }
}
```

**Docker:**
```json
{
  "mcpServers": {
    "proxymcp": {
      "url": "http://localhost:3010/mcp"
    }
  }
}
```

**Use `/mcp` not `/sse`** — Cursor prefers `/mcp` for Streamable HTTP.

### Alternative: SSE URL (matches webmcp-server)

If `/mcp` fails, try the SSE endpoint (same as webmcp-server):

```json
{
  "mcpServers": {
    "proxymcp": {
      "url": "http://localhost:3010/sse"
    }
  }
}
```

---

## Verify before adding

**1. Check server is reachable:**
```powershell
# Docker
curl http://localhost:3010/api/token

# Local
curl http://localhost:3000/api/token
```
Should return JSON with `token` and `webmcpUrl`.

**2. Test MCP initialize (Postman or curl):**
- URL: `http://localhost:3010/mcp` (Docker) or `http://localhost:3000/mcp` (local)
- Method: POST
- Headers: `Content-Type: application/json`, `Accept: application/json, text/event-stream`
- Body (raw JSON):
```json
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}
```
- Success: 200 with `Mcp-Session-Id` header and JSON result

**3. If you get "Cannot POST /mcp" (HTML page):** Your request is hitting a different server. Double-check the URL and port.

---

## Deploy

```powershell
cd c:\Users\vipaul\webmcp_demo\proxymcp
npm run start:sse
```

Or Docker: `docker run -d -p 3010:3000 -p 4798:4797 -p 3002:3001 proxymcp node index.js --sse`
