# WebMCP Tools – Analysis and Why Fill Email Failed

## All WebMCP tools (from webmcp-bridge.js)

When the StealthProxy page loads, it connects to the WebMCP server and registers these **17 tools** (same names as before we removed them from proxy). They are exposed with a **channel prefix** so Cursor sees names like **`mcp-<name>`** (when the client connects with path `/mcp`).

| # | Tool name | Purpose | Can fill email on Jira? |
|---|-----------|--------|--------------------------|
| 1 | `navigate_to` | Go to URL | N/A |
| 2 | `get_current_url` | Return current URL | N/A |
| 3 | `take_screenshot` | PNG screenshot | N/A |
| 4 | `get_page_info` | Title, URL, meta | N/A |
| 5 | `get_page_text` | Visible text | N/A |
| 6 | `get_page_structure` | Semantic structure | N/A |
| 7 | `list_forms` | List forms | Yes – discover form/field |
| 8 | `submit_form` | Fill + submit form | Yes – if form known |
| 9 | **`fill_field`** | **Set field by selector/name** | **Yes – direct fit for email** |
| 10 | `get_form_state` | Read field values | N/A |
| 11 | `list_interactive_elements` | Buttons, inputs, links | Yes – find email input |
| 12 | `click_element` | Click by selector/text | Yes – click Continue |
| 13 | `read_element` | Read text/attribute | N/A |
| 14 | `type_text` | Type into input | Yes – alternative to fill_field |
| 15 | `list_dialogs` | List modals | N/A |
| 16 | `submit_dialog` | Fill + submit dialog | Yes – dialog submit |
| 17 | `close_dialog` | Close dialog | N/A |

So **WebMCP can fill the email**: `fill_field` (or `type_text`) and `click_element` are the right tools. They run in the **session that was navigated** (the one that loaded Jira when you clicked LOAD), so the context is correct.

---

## Why “fill email” failed when using only WebMCP

Two separate issues:

### 1. Cursor didn’t have the WebMCP tools in its list

- WebMCP tools exist only **after** a client (e.g. StealthProxy) connects and sends **`registerTool`**.
- Cursor’s tool list is filled by **`listTools`** from the MCP server. If that runs **before** the proxy UI is open and connected, the list only has proxy tools + built‑ins (e.g. 3 proxy + 3 `_webmcp_*`). So Cursor never sees `mcp-fill_field`, `mcp-click_element`, etc.
- When we tried to call `mcp-fill_field`, Cursor reported “tool not found” because that name was never in the list it received.

**What to do:**  
Open the **StealthProxy UI** (headed browser + load proxy URL) **first**, wait for it to connect to WebMCP, then let Cursor **reload/refresh MCP tools** (if your client supports it) so it gets the updated list including all `mcp-*` tools.

### 2. Tool name Cursor sends may include a server prefix

- Cursor sometimes calls tools with a full name like **`user-proxymcpnode-mcp-fill_field`**.
- The WebMCP server stores tools under **`mcp-fill_field`** (channel prefix only). So lookup by full name failed.

**Fix (done in code):**  
In the WebMCP server’s **`callTool`** handler we now try:

1. `toolsRegistry[tool]` (exact name),
2. If missing and `tool` contains `-`, then `toolsRegistry[tool.replace(/^[^-]+-/, '')]` (strip first segment, e.g. `user-proxymcpnode-mcp-fill_field` → `mcp-fill_field`).

So even if Cursor sends the prefixed name, the server can still find and run the WebMCP tool.

---

## Using only WebMCP to fill email (no proxy tools)

Flow that should work:

1. **Headed browser** – use proxy: `proxymcp-switch_to_headed_browser` (only way to switch; no WebMCP tool for this).
2. **Load Jira** – use proxy: `proxymcp-stealthproxy_load_url` with the Jira URL and `mode: profile` (only way to “LOAD” in StealthProxy; no WebMCP equivalent).
3. **Ensure WebMCP tools are visible** – proxy UI must be open and connected; Cursor should list tools again so it sees `mcp-fill_field`, `mcp-click_element`, etc.
4. **Fill email** – WebMCP: **`mcp-fill_field`** with `name: 'username'`, `value: 'vinoth.paulraj@hidglobal.com'` (or use `selector` if you prefer).
5. **Click Continue** – WebMCP: **`mcp-click_element`** with `text: 'Continue'`.

So:

- **Proxy only:** switch to headed, StealthProxy LOAD (and optionally bring session to front).
- **WebMCP only for page interaction:** navigate (if needed), fill_field, click_element, take_screenshot, etc., all via `mcp-*` tools.

The session that receives these WebMCP calls is the one that was navigated to Jira when you clicked LOAD, so `fill_field` and `click_element` run on the Jira login page.

---

## Summary

| Question | Answer |
|----------|--------|
| Can WebMCP fill the email? | Yes. `mcp-fill_field` (and `mcp-type_text`) can. |
| Why did it fail before? | (1) Cursor had no `mcp-*` tools in its list (client not connected / list not refreshed). (2) Tool name with server prefix wasn’t resolved (now fixed). |
| What to do? | Open StealthProxy first, refresh MCP tools so Cursor sees `mcp-*`, then use `mcp-fill_field` and `mcp-click_element`. |
| Proxy vs WebMCP for this flow? | Use proxy only for headed + StealthProxy LOAD; use WebMCP for all page actions (fill, click, screenshot, etc.). |
