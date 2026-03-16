# Running ProxyMCP on Windows

On Windows, `npx -y @vinoth320/proxymcp --sse` can fail with `'proxymcp' is not recognized` because of how the npm bin wrapper is invoked. Use one of the options below.

## Option 1: From the project directory (recommended when developing)

From `proxymcp` folder:

```powershell
node index.js --sse
```

Or use the npm script:

```powershell
npm run start:sse
```

## Option 2: Via npx using node (works from anywhere)

This runs the package with `node` so the bin wrapper is not used:

```powershell
npx -y node -e "require('child_process').spawnSync(process.execPath, [require.resolve('@vinoth320/proxymcp'), '--sse'], {stdio:'inherit'})"
```

## Option 3: Install then run

```powershell
npm install -g @vinoth320/proxymcp
proxymcp --sse
```

If `proxymcp` is still not recognized, use:

```powershell
node "%APPDATA%\npm\node_modules\@vinoth320\proxymcp\index.js" --sse
```

## Ports (defaults)

- **3000** – Proxy / StealthProxy UI  
- **3001** – MCP over SSE (use this URL in Cursor: `http://localhost:3001/sse`)  
- **4797** – WebMCP WebSocket  

Override with env: `PORT`, `SSE_PORT`, `WEBMCP_PORT`.
