# Postman SSE / MCP Testing

## Correct flow (matches webmcp-server)

**Legacy SSE uses GET for /sse, not POST.**

### Step 1: GET /sse (establish stream)

- **Method:** GET
- **URL:** `http://localhost:3010/sse`
- **Headers:** `Accept: text/event-stream`

You will receive an SSE stream. The first event will be:
```
event: endpoint
data: /message?sessionId=<UUID>
```

Copy the `sessionId` from that event.

### Step 2: POST /message (send initialize)

- **Method:** POST
- **URL:** `http://localhost:3010/message?sessionId=<YOUR_SESSION_ID>`
- **Headers:** `Content-Type: application/json`
- **Body (raw JSON):**
```json
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}
```

Response: `202 Accepted`

### Step 3: POST /message (list tools)

- **Method:** POST
- **URL:** `http://localhost:3010/message?sessionId=<YOUR_SESSION_ID>`
- **Headers:** `Content-Type: application/json`
- **Body:**
```json
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
```

The response will arrive via the SSE stream (Step 1), not in the POST response.

---

## Alternative: Streamable HTTP (simpler for Postman)

Use **POST /mcp** instead of the GET+POST flow:

- **Method:** POST
- **URL:** `http://localhost:3010/mcp`
- **Headers:** `Content-Type: application/json`, `Accept: application/json, text/event-stream`
- **Body:**
```json
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}
```

Response: `200 OK` with `Mcp-Session-Id` header. Use that for subsequent requests.

---

## Common mistake

**POST /sse** — proxymcp routes it to Streamable HTTP (same handler as /mcp). For legacy SSE, use **GET /sse** first to establish the stream, then **POST /message?sessionId=XXX** for messages.
