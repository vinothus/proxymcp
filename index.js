#!/usr/bin/env node
/**
 * ProxyMCP — Proxy + WebMCP unified server
 * Combines: headless browser proxy (proxychronus) + WebMCP server (webmcp-server)
 * Supports: stdio and SSE MCP transport. Proxy tools auto-registered for MCP.
 */

const path = require('path');
const fs = require('fs');
const args = process.argv.slice(2);
const useStdio = args.includes('--stdio');
const useSse = args.includes('--sse');
const withServer = args.includes('--with-server');
const proxyPort = parseInt(process.env.PORT || process.env.PROXY_PORT || '3000', 10);
const webmcpPort = parseInt(process.env.WEBMCP_PORT || '4797', 10);
const ssePort = parseInt(process.env.SSE_PORT || '3001', 10);

const TOKEN_FILE = path.join(__dirname, '.proxymcp-token');
const DEFAULT_TOKEN = 'proxymcp-default-token';

async function main() {
  if (useStdio) {
    const { runMcpStdio } = require('./mcp-transport.js');
    let serverToken =
      process.env.WEBMCP_SERVER_TOKEN ||
      (fs.existsSync(TOKEN_FILE) ? fs.readFileSync(TOKEN_FILE, 'utf8').trim() : null) ||
      DEFAULT_TOKEN;

    if (withServer) {
      // Start backend in background (browser + WebMCP). Stdio starts immediately so Cursor
      // connects and sees built-in tools; when WebSocket connects, full tool list is available.
      const altPort = parseInt(process.env.PROXY_PORT || '3001', 10);
      const embeddedWebmcpPort = parseInt(process.env.EMBEDDED_WEBMCP_PORT || '4798', 10);
      // Write token file up front so MCP transport can read it; backend will overwrite with same token.
      const tokenForEmbedded = (process.env.WEBMCP_SERVER_TOKEN || DEFAULT_TOKEN).trim();
      fs.writeFileSync(TOKEN_FILE, tokenForEmbedded, 'utf8');
      process.stderr.write('[ProxyMCP] Starting MCP — server will load in background, tools register on the fly\n');
      // Ignore stdout/stderr errors (e.g. EPIPE when Cursor closes); do NOT exit or Cursor sees "Client closed".
      process.stdout.on('error', () => {});
      process.stderr.on('error', () => {});
      setImmediate(async () => {
        try {
          const { createServer } = require('./server.js');
          const { runMcpSse } = require('./mcp-transport.js');
          const { proxyApp, serverToken: st } = await createServer(altPort, embeddedWebmcpPort, {
            mcpWillMount: true,
            silent: true,
          });
          fs.writeFileSync(TOKEN_FILE, st, 'utf8');
          runMcpSse(embeddedWebmcpPort, ssePort, st, {
            mountOn: proxyApp,
            proxyPort: altPort,
            silent: true,
            skipWebSocketConnect: true,
          }).then(() => process.stderr.write(`[ProxyMCP] Proxy UI ready: http://localhost:${altPort}\n`))
            .catch((err) => process.stderr.write(`[ProxyMCP] MCP route error: ${err.message}\n`));
        } catch (err) {
          process.stderr.write(`[ProxyMCP] Backend start error: ${err.message}\n`);
        }
      });
      // Use token file written by backend (same token as WebMCP server) to avoid 401.
      await runMcpStdio(embeddedWebmcpPort, { proxyPort: altPort, tokenFilePath: TOKEN_FILE });
      // When Cursor disables the server it closes the pipe; exit and release ports.
      let stdinClosed = false;
      function onStdinClose() {
        if (stdinClosed) return;
        stdinClosed = true;
        try {
          const { shutdownServers } = require('./server.js');
          if (shutdownServers) shutdownServers();
          const { closeBrowser } = require('./browser-manager.js');
          if (closeBrowser) closeBrowser().catch(() => {});
        } catch (e) {}
        process.exit(0);
      }
      process.stdin.once('end', onStdinClose);
      process.stdin.once('close', onStdinClose);
      // Keep process alive; stdio transport holds stdin but ref keeps event loop from exiting early.
      setInterval(() => {}, 60000);
      return;
    } else if (serverToken === DEFAULT_TOKEN) {
      process.stderr.write('[ProxyMCP] Using default token. Run "node index.js --sse" first, or use --with-server.\n');
    }

    await runMcpStdio(webmcpPort, serverToken);
    return;
  }

  const { createServer } = require('./server.js');
  const { runMcpSse } = require('./mcp-transport.js');
  const { proxyApp, serverToken } = await createServer(proxyPort, webmcpPort, {
    mcpWillMount: useSse,
  });

  // Write token so stdio mode can connect
  fs.writeFileSync(TOKEN_FILE, serverToken, 'utf8');

  if (useSse) {
    await runMcpSse(webmcpPort, ssePort, serverToken, {
      mountOn: proxyApp,
      proxyPort,
      onLastSessionClosed() {
        try {
          const { shutdownServers } = require('./server.js');
          if (shutdownServers) shutdownServers();
          const { closeBrowser } = require('./browser-manager.js');
          if (closeBrowser) closeBrowser().catch(() => {});
        } catch (e) {}
        process.exit(0);
      },
    });
  }

  return { proxyPort, webmcpPort };
}

main().catch((err) => {
  console.error('Fatal:', err.message || err);
  if (err.code === 'EADDRINUSE') {
    process.stderr.write('Port in use. Use different ports (see docs/PORTS.md), e.g. PORT=3010 WEBMCP_PORT=4799 node index.js --sse\n');
  }
  try {
    const { shutdownServers } = require('./server.js');
    if (shutdownServers) shutdownServers();
  } catch (e) {}
  process.exit(1);
});
