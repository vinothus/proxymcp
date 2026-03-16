# ProxyMCP — Project Analysis and How to Publish

## 1. Project analysis

### What ProxyMCP is

- **Unified server** that combines:
  - **StealthProxy** — Express + WebSocket UI (port 3000/3001), CDP screencast, headed/headless Chrome via Puppeteer (with stealth plugin and optional Microsoft SSO extension).
  - **WebMCP** — WebSocket server (port 4797) for MCP protocol: listTools, callTool, registerTool from browser clients, channels.
  - **MCP transport** — stdio and/or SSE/Streamable HTTP so Cursor (or other MCP clients) can call tools.
- **Proxy tools** (e.g. `switch_to_headed_browser`, `stealthproxy_load_url`) run on the server; **channel tools** (e.g. `channelslocalhost_3001-fill_field`) are registered by the StealthProxy UI and run in the browser session.
- **Entry:** `index.js` — supports `--stdio`, `--sse`, `--with-server`. Main server in `server.js`; browser in `browser-manager.js`; MCP transport in `mcp-transport.js`.

### Key files and layout

| Path | Purpose |
|------|--------|
| `index.js` | CLI entry: start proxy only, or proxy + SSE, or stdio MCP (optionally with embedded server). |
| `server.js` | Express app, proxy WebSocket, WebMCP WebSocket, toolsRegistry, executeProxyTool, channel routing. |
| `browser-manager.js` | Puppeteer launch (clean/profile), createLiveSession, navigateSession, executeTool (webmcputil), takeScreenshot, CDP screencast. |
| `mcp-transport.js` | Connect to WebMCP WS, listTools/callTool handlers, stdio/SSE transport. |
| `proxy-tools.js` | Proxy tool definitions (3 tools: switch_to_headed/headless, stealthproxy_load_url). |
| `public/index.html` | StealthProxy UI (canvas, LOAD, mode, WebSocket client). |
| `public/js/webmcp-bridge.js` | Registers WebMCP tools from the proxy UI and forwards to proxy. |
| `public/js/webmcputil.js` | In-page tools (get_page_text, fill_field, click_element, scroll_page, etc.). |
| `Dockerfile` | Node 20 + Chromium, run `node index.js --sse`. |
| `docker-compose.yml` | Build and run with port mapping (3010, 4798). |

### Dependencies

- **Runtime:** express, ws, puppeteer, puppeteer-extra, puppeteer-extra-plugin-stealth, @modelcontextprotocol/sdk, cors.
- **Dev:** nodemon.

### Ports

| Port | Service |
|------|--------|
| 3000 / 3001 | Proxy UI (HTTP + WebSocket). |
| 4797 | WebMCP WebSocket. |
| 3001 (SSE) | When using `--sse`, MCP can be mounted on proxy (e.g. /mcp, /sse). |

---

## 2. How to publish — steps

### Option A: Publish to GitHub (code and releases)

1. **Create a GitHub repo** (if not already):
   - On GitHub: New repository, name e.g. `proxymcp`.
   - Do not add a README if you already have one locally.

2. **Prepare the repo** (from project root):
   ```powershell
   cd c:\Users\vipaul\webmcp_demo\proxymcp
   git init
   git add .
   git commit -m "Initial commit: ProxyMCP proxy + WebMCP server"
   git branch -M main
   git remote add origin https://github.com/YOUR_USERNAME/proxymcp.git
   git push -u origin main
   ```

3. **Optional: add a license**  
   Create `LICENSE` (e.g. MIT) and commit.

4. **Releases (binaries/source)**  
   On GitHub: Repo → Releases → “Create a new release”. Tag e.g. `v1.0.0`, attach optional artifacts (e.g. zip of the project).

---

### Option B: Publish to npm (installable package)

1. **Create an npm account** at https://www.npmjs.com/signup if needed.

2. **Login from the project**:
   ```powershell
   cd c:\Users\vipaul\webmcp_demo\proxymcp
   npm login
   ```

3. **Ensure `package.json` is publish-ready**:
   - `name`: must be unique on npm (e.g. `proxymcp` or `@your-scope/proxymcp`).
   - Add if missing:
     - `"license": "MIT"` (or your choice).
     - `"repository": { "type": "git", "url": "https://github.com/YOUR_USERNAME/proxymcp.git" }`.
     - `"keywords": ["mcp", "cursor", "browser", "automation", "webmcp", "puppeteer"]`.
   - Optional: `"files": ["*.js", "public/", "extensions/"]` so only needed files are published (node_modules is excluded by default).

4. **Publish**:
   ```powershell
   npm publish
   ```
   (Use `npm publish --access public` if the package is scoped, e.g. `@yourname/proxymcp`.)

5. **Later versions**:
   ```powershell
   npm version patch   # or minor / major
   npm publish
   ```

---

### Option C: Publish Docker image (e.g. Docker Hub)

1. **Create a Docker Hub account** at https://hub.docker.com/signup.

2. **Login**:
   ```powershell
   docker login
   ```

3. **Build and tag** (replace `YOUR_USERNAME` with your Docker Hub username):
   ```powershell
   cd c:\Users\vipaul\webmcp_demo\proxymcp
   docker build -t YOUR_USERNAME/proxymcp:latest .
   docker tag YOUR_USERNAME/proxymcp:latest YOUR_USERNAME/proxymcp:1.0.0
   ```

4. **Push**:
   ```powershell
   docker push YOUR_USERNAME/proxymcp:latest
   docker push YOUR_USERNAME/proxymcp:1.0.0
   ```

5. **Usage for others**:
   ```powershell
   docker run -d -p 3010:3000 -p 4798:4797 YOUR_USERNAME/proxymcp:latest
   ```

---

### Option D: Run locally / “publish” for your team (no registry)

1. **Copy or clone the project** where it should run.

2. **Install and run**:
   ```powershell
   cd proxymcp
   npm ci
   node index.js --sse
   ```
   Proxy UI: http://localhost:3000 (or 3001 if PORT=3001). MCP: http://localhost:3000/mcp (or the port you mount SSE on).

3. **Cursor MCP config** (in Cursor settings):
   ```json
   {
     "mcpServers": {
       "proxymcp": {
         "url": "http://localhost:3000/mcp"
       }
     }
   }
   ```

---

## 3. Checklist before publishing

- [ ] **.gitignore** — Ignore `node_modules/`, `.env`, `.proxymcp-token`, `cookies/`, `*.log`.
- [ ] **.dockerignore** — Exclude `node_modules`, `.git`, `.env` (Dockerfile already uses a clean build).
- [ ] **README.md** — Describe what ProxyMCP is, how to run it (npm start, --stdio, --sse), ports, and Cursor MCP config.
- [ ] **package.json** — `name`, `version`, `description`, `license`, `repository` (and optionally `keywords`, `files` for npm).
- [ ] **Token / secrets** — Do not commit `.env` or real tokens; document `WEBMCP_SERVER_TOKEN` in README.
- [ ] **Optional** — Add a short “Publish” or “Install” section in README linking to this doc or summarizing GitHub / npm / Docker steps.

---

## 4. Quick reference

| Goal | Steps |
|------|--------|
| **Put code on GitHub** | Init repo → add remote → push (see Option A). |
| **Publish to npm** | npm login → fix package.json (name, license, repository) → npm publish (Option B). |
| **Publish Docker image** | docker login → build & tag → docker push (Option C). |
| **Run locally only** | npm ci → node index.js --sse → configure Cursor MCP URL (Option D). |

Use the option that matches where you want to “publish” (GitHub, npm, Docker, or just run it).
