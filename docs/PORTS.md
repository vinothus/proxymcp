# ProxyMCP port layout

Default ports and env overrides:

| Mode | Proxy UI | WebMCP WS | MCP (Streamable HTTP) | Env vars |
|------|-----------|-----------|------------------------|-----------|
| **--sse** | 3000 | 4797 | on 3000 (/mcp) | PORT, WEBMCP_PORT, SSE_PORT |
| **--stdio --with-server** | 3001 | 4798 | on 3001 (/mcp) | PROXY_PORT, EMBEDDED_WEBMCP_PORT |

- **Proxy UI**: StealthProxy page and `/api/token`. Env: `PORT` or `PROXY_PORT`.
- **WebMCP**: WebSocket at `ws://host:port/mcp?token=...`. Env: `WEBMCP_PORT` (--sse) or `EMBEDDED_WEBMCP_PORT` (--with-server).
- **MCP HTTP**: When using --sse or --with-server, MCP routes are mounted on the Proxy app (no separate port).

If you see **EADDRINUSE** (port in use), either stop the other process or use different ports:

```powershell
# Example: use 3010, 4799, 3011
$env:PORT=3010; $env:WEBMCP_PORT=4799; $env:PROXY_PORT=3011; node index.js --sse
```

```powershell
# With-server (stdio) mode
$env:PROXY_PORT=3011; $env:EMBEDDED_WEBMCP_PORT=4799; node index.js --stdio --with-server
```

---

## Port still "in use" after killing the process

**Why:** When you kill the process, the OS can keep the port in **TIME_WAIT** for 30–120 seconds. During that time the port is not reusable for a new server. You cannot kill TIME_WAIT (it’s owned by the kernel).

**Options:**

1. **Wait 1–2 minutes** then start again on the same port.
2. **Use different ports** so you don’t depend on the same port right after a kill:
   ```powershell
   $env:PORT=3010; $env:WEBMCP_PORT=4799; node index.js --sse
   # or
   $env:PROXY_PORT=3011; $env:EMBEDDED_WEBMCP_PORT=4799; node index.js --stdio --with-server
   ```

**Kill only the listener:** The script `scripts/kill-proxymcp-ports.ps1` kills processes that are **LISTENING** on 3000, 3001, 4797, 4798. It does not (and cannot) clear TIME_WAIT; use alternate ports if you need to start immediately.
