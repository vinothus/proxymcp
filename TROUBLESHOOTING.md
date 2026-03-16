# ProxyMCP Troubleshooting

## Cursor MCP Errors

### "Cannot POST /sse" or "Cannot POST /mcp" (HTML error page)

**Cause:** Cursor is NOT reaching proxymcp. The HTML "Cannot POST" page means the request hit a different server (or wrong port) that has no /mcp or /sse route.

**Fix:**
1. **Verify proxymcp is running:** `docker ps` or `curl http://localhost:3010/api/token` (Docker) / `curl http://localhost:3000/api/token` (local)
2. **Use exact URL in Cursor MCP config:**
   - Docker: `"url": "http://localhost:3010/mcp"` (port 3010, path /mcp)
   - Local: `"url": "http://localhost:3000/mcp"` (port 3000, path /mcp)
3. **No trailing slash** — use `/mcp` not `/mcp/`
4. **Check for port conflicts** — ensure nothing else uses 3010 (Docker) or 3000 (local)
5. **Restart Cursor** after changing MCP config

### "invalid_union" / "Unrecognized key: result" / "expected object, received array"

**Cause:** Response format mismatch. Cursor's client expects a specific JSON-RPC envelope.

**Fixes:**
1. **Use stdio** (most reliable): See [CURSOR_MCP.md](./CURSOR_MCP.md) for stdio config
2. Ensure `enableJsonResponse: true` is set (it is in mcp-transport.js)
3. Restart Cursor after changing MCP config

### ECONNREFUSED (127.0.0.1:3001, 3002, 3030)

**Cause:** MCP server not running, or wrong port.

**Fix:**
- With `--sse`, MCP is on the **same port as the proxy** (3000 local, 3010 Docker)
- Start the server: `node index.js --sse`
- Check that nothing else is using port 3000

### Postman works but Cursor fails

**Cause:** Cursor uses Streamable HTTP with specific headers and response handling. Postman's raw HTTP may succeed where Cursor's client fails on parsing.

**Fix:**
- Use **stdio** config for Cursor (bypasses HTTP entirely)
- Or ensure Cursor URL is exactly `http://localhost:3000/mcp` (no trailing slash, correct port)

### Tools load infinitely / 404 / Postman: first load empty, refresh keeps fetching, cancel then tools appear

**Cause:** Session mismatch, listTools timeout, or rapid `listChanged` notifications causing refetch loops.

**Debug:**
1. Run with `MCP_DEBUG=1 node index.js --sse` (or `MCP_DEBUG=1` in Docker env)
2. Watch stderr for `[MCP:DEBUG]` and `[WebMCP:DEBUG]` logs
3. Look for: `session not found (404)`, `listTools TIMEOUT`, `WebSocket not connected`, or rapid `sendToolListChanged`

**Fixes:**
- **404 / Session not found:** Cursor may be reusing a stale session. Restart Cursor and reconnect.
- **listTools timeout:** WebMCP WebSocket may not be connected yet. Ensure proxy UI has loaded and mcp-transport has connected to ws://localhost:4797/mcp.
- **Infinite refetch:** Debouncing is in place (500ms). If it persists, try stdio mode.
- **Postman:** Send initialize first, copy `Mcp-Session-Id` from response headers, include it in all subsequent requests.

---

## Proxy + WebMCP Flow

### Does the proxy launch a headless browser?

**Yes.** When you:
1. Open the proxy UI (http://localhost:3000) and navigate to a URL, or
2. Call a proxy tool (e.g. `take_screenshot`, `navigate_to`) from Cursor

…the proxy creates a headless Chrome session via `createLiveSession`.

### Does the webpage connect to proxymcp?

**Flow:**
1. **Proxy UI** (localhost:3000) — connects to proxy WebSocket for remote browser control
2. **WebMCP widget** — runs on the proxy UI page; registers tools with the WebMCP server
3. **WebMCP server** (port 4797) — receives connections from:
   - **mcp-transport** (MCP client) — connects with server token, lists/calls tools
   - **Browser clients** — connect via WebMCP widget with token from `_webmcp_get-token` or `/api/token`

**To connect the webpage to proxymcp:**
1. Open http://localhost:3000 (proxy UI)
2. Get token: call `_webmcp_get-token` from Cursor, or fetch http://localhost:3000/api/token
3. Paste token into the WebMCP widget (blue square, bottom-right)
4. The widget connects to ws://localhost:4797/mcp (local) or ws://localhost:4798/mcp (Docker) and registers tools

---

## Quick Checks

| Check | Command / URL |
|-------|---------------|
| Server running | `curl http://localhost:3000/api/token` → JSON with token |
| MCP endpoint | `curl -X POST http://localhost:3000/mcp -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}'` |
| WebMCP (local) | `ws://localhost:4797/mcp?token=YOUR_TOKEN` |
| WebMCP (Docker) | `ws://localhost:4798/mcp?token=YOUR_TOKEN` — `/api/token` returns this when `WEBMCP_ADVERTISE_PORT=4798` |

### Postman: "No tools found" or "Invalid message syntax" on POST /sse or POST /mcp

**Cause:** Body must be valid JSON-RPC. First request must be `initialize`.

**Fix:** Send this exact body (raw JSON):
```json
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}
```
Headers: `Content-Type: application/json`, `Accept: application/json, text/event-stream`
