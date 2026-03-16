# ProxyMCP Feature Comparison

| Feature | webmcp-server | proxychronus | ProxyMCP | Notes |
|---------|:-------------:|:------------:|:--------:|-------|
| **Proxy / Browser** |
| Proxy UI (Express + WebSocket) | ❌ | ✅ | ✅ | |
| CDP screencast streaming | ❌ | ✅ | ✅ | |
| Navigate, setMode (clean/profile) | ❌ | ✅ | ✅ | |
| Mouse/keyboard/scroll input | ❌ | ✅ | ✅ | |
| evaluate (inject code) | ❌ | ✅ | ✅ | |
| Screenshot API | ❌ | ✅ | ✅ | /api/screenshot/:sessionId |
| Cookie ops (get/set/save/load/list) | ❌ | ✅ | ✅ | |
| Profile mode (Chrome profile) | ❌ | ✅ | ✅ | |
| Microsoft SSO extension | ❌ | ✅ | ✅ | extensions/microsoft-sso |
| Stealth (puppeteer-extra-plugin-stealth) | ❌ | ✅ | ✅ | |
| **WebMCP WebSocket** |
| /mcp path (MCP client) | ✅ | ❌ | ✅ | |
| Token auth | ✅ | ❌ | ✅ | WEBMCP_SERVER_TOKEN |
| Channels | ✅ | ❌ | ✅ | |
| listTools | ✅ | ❌ | ✅ | |
| listPrompts | ✅ | ❌ | ✅ | |
| listResources | ✅ | ❌ | ✅ | |
| listClients | ✅ | ❌ | ✅ | |
| setClientId | ✅ | ❌ | ✅ | |
| registerTool (from browser) | ✅ | ❌ | ✅ | |
| registerPrompt | ✅ | ❌ | ✅ | |
| registerResource | ✅ | ❌ | ✅ | |
| callTool | ✅ | ❌ | ✅ | |
| getPrompt | ✅ | ❌ | ✅ | |
| readResource | ✅ | ❌ | ✅ | |
| createSamplingMessage | ✅ | ❌ | ✅ | |
| /register path | ✅ | ❌ | ✅ | No-op echo for WebMCP widget auto-connect |
| **MCP Built-in Tools** |
| _webmcp_get-token | ✅ | ❌ | ✅ | |
| _webmcp_list-clients | ✅ | ❌ | ✅ | |
| _webmcp_define-mcp-tool | ✅ | ❌ | ✅ | |
| **Proxy Tools (built-in)** |
| 17 webmcputil tools | ❌ | ✅ | ✅ | navigate_to, take_screenshot, get_page_text, etc. |
| **MCP Transport** |
| stdio | ✅ | ❌ | ✅ | |
| SSE (legacy) | ✅ | ❌ | ✅ | |
| Streamable HTTP | ❌ | ❌ | ✅ | Cursor preferred |
| **Deployment** |
| Docker | ✅ | ✅ | ✅ | |
| Daemon/PID mode | ✅ | ❌ | ❌ | Not needed for ProxyMCP |
| Tauri desktop | ❌ | ✅ | ❌ | Ignored per spec |

**Legend:** ✅ Present | ❌ Not in source
