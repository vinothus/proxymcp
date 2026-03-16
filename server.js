/**
 * ProxyMCP unified server: proxy UI + WebMCP WebSocket + built-in proxy tools.
 * Proxy runs on proxyPort; WebMCP runs on webmcpPort.
 */

const express = require('express');
const WebSocket = require('ws');
const http = require('http');
const path = require('path');
const crypto = require('crypto');

const {
  createLiveSession,
  navigateSession,
  forwardInput,
  executeTool,
  takeScreenshot,
  getSessionUrl,
  closeSession,
  closeBrowser,
  getCurrentMode,
  hasProfileAvailable,
  switchToHeaded,
  switchToHeadless,
  evaluateInSession,
  bringSessionToFront,
} = require('./browser-manager');
const cookieStore = require('./cookie-store');
const { PROXY_CHANNEL, registerProxyTools } = require('./proxy-tools');

const MCP_PATH = '/mcp';

// Module-level refs so we can close servers on exit (releases ports cleanly).
let _proxyServerRef = null;
let _webmcpServerRef = null;

function shutdownServers() {
  if (_proxyServerRef) {
    try {
      _proxyServerRef.close();
      _proxyServerRef = null;
    } catch (e) {}
  }
  if (_webmcpServerRef) {
    try {
      _webmcpServerRef.close();
      _webmcpServerRef = null;
    } catch (e) {}
  }
}

function generateToken() {
  return crypto.randomBytes(16).toString('hex');
}

const DEFAULT_TOKEN = 'proxymcp-default-token';

async function createServer(proxyPort, webmcpPort, options = {}) {
  const mcpWillMount = options.mcpWillMount === true;
  const serverToken = (process.env.WEBMCP_SERVER_TOKEN || DEFAULT_TOKEN).trim();

  // --- Tools registry (WebMCP) ---
  const toolsRegistry = {};
  const promptsRegistry = {};
  const resourcesRegistry = {};
  let requestIdCounter = 1;
  const pendingRequests = {};
  const channels = {};
  const clientIdMap = new WeakMap();

  registerProxyTools(toolsRegistry);

  function sendToRequester(requesterWs, id, type, payload) {
    if (requesterWs && requesterWs.readyState === WebSocket.OPEN) {
      try {
        requesterWs.send(JSON.stringify({ id, type, ...payload }));
      } catch (e) {
        console.error('[WebMCP] send error:', e.message);
      }
    }
  }

  async function executeProxyTool(sessionId, toolName, args) {
    if (toolName === 'switch_to_headed_browser') {
      await switchToHeaded();
      mcpSessionReady = false;
      if (mcpSessionId) {
        await closeSession(mcpSessionId).catch(() => {});
        mcpSessionId = null;
      }
      stealthProxyUISessionId = null;
      remoteSessionIdForUI = null;
      await ensureMcpSession();
      const proxyUrl = `http://localhost:${proxyPort}`;
      await navigateSession(mcpSessionId, proxyUrl);
      stealthProxyUISessionId = mcpSessionId;
      return { content: [{ type: 'text', text: `Browser set to headed (visible). Opened proxy UI at ${proxyUrl} so WebMCP can connect.` }] };
    }
    if (toolName === 'switch_to_headless_browser') {
      await switchToHeadless();
      mcpSessionReady = false;
      stealthProxyUISessionId = null;
      remoteSessionIdForUI = null;
      if (mcpSessionId) {
        await closeSession(mcpSessionId).catch(() => {});
        mcpSessionId = null;
      }
      return { content: [{ type: 'text', text: 'Browser set to headless. Next navigation or tool use will run without a visible window.' }] };
    }
    if (toolName === 'take_screenshot') {
      const png = await takeScreenshot(sessionId);
      return png
        ? { content: [{ type: 'image', data: png, mimeType: 'image/png' }] }
        : { content: [{ type: 'text', text: 'Error: No browser session' }] };
    }
    if (toolName === 'navigate_to') {
      try {
        await navigateSession(sessionId, args.url || 'about:blank');
        return { content: [{ type: 'text', text: 'Navigated to: ' + (args.url || 'about:blank') }] };
      } catch (e) {
        return { content: [{ type: 'text', text: 'Navigation error: ' + e.message }] };
      }
    }
    if (toolName === 'get_current_url') {
      const url = getSessionUrl(sessionId) || 'No page loaded';
      return { content: [{ type: 'text', text: url }] };
    }
    if (toolName === 'stealthproxy_load_url') {
      const targetUrl = args.url || 'https://www.google.com';
      const mode = (args.mode || 'profile').toLowerCase() === 'profile' ? 'profile' : 'clean';
      const proxyUrl = `http://localhost:${proxyPort}`;
      const current = getSessionUrl(sessionId) || '';
      if (!current.startsWith(proxyUrl)) {
        await navigateSession(sessionId, proxyUrl);
        await new Promise((r) => setTimeout(r, 800));
      }
      const script = `
        (function() {
          var u = ${JSON.stringify(targetUrl)};
          var m = ${JSON.stringify(mode)};
          var modeBtn = document.querySelector(m === 'profile' ? '#mode-profile' : '#mode-clean');
          if (modeBtn && !modeBtn.classList.contains('active') && !modeBtn.classList.contains('profile-active')) modeBtn.click();
          var inp = document.querySelector('#url-input');
          if (inp) { inp.value = u; inp.dispatchEvent(new Event('input', { bubbles: true })); }
          var loadBtn = document.querySelector('#load-btn');
          if (loadBtn) loadBtn.click();
          return 'OK: ' + m + ', url=' + u;
        })();
      `;
      const evalRes = await evaluateInSession(sessionId, script);
      if (evalRes.error) {
        return { content: [{ type: 'text', text: 'StealthProxy load error: ' + evalRes.error }], isError: true };
      }
      return { content: [{ type: 'text', text: `StealthProxy: selected ${mode}, set URL to ${targetUrl}, clicked LOAD. ${evalRes.result || ''}` }] };
    }
    if (toolName === 'remote_page_list_interactive') {
      if (!remoteSessionIdForUI) {
        return { content: [{ type: 'text', text: 'No remote page. Load a URL in StealthProxy (LOAD button) first.' }], isError: true };
      }
      const script = `
        (function() {
          var out = [];
          var sel = 'input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=image]), button, a[href], [role=button], textarea, select';
          document.querySelectorAll(sel).forEach(function(el, idx) {
            var tag = el.tagName.toLowerCase();
            var type = (el.type || '').toLowerCase();
            var name = el.name || '';
            var id = el.id || '';
            var placeholder = (el.placeholder || '').slice(0, 60);
            var esc = function(s) { return (s || '').replace(/\\\\/g, '\\\\\\\\').replace(/"/g, '\\\\"'); };
            var selector = id ? '[id="' + esc(id) + '"]' : (name && (tag === 'input' || tag === 'select' || tag === 'textarea') ? tag + '[name="' + esc(name) + '"]' : (placeholder ? tag + '[placeholder*="' + esc(placeholder.slice(0, 30)) + '"]' : tag + ':nth-of-type(' + (idx + 1) + ')'));
            out.push({ tag: tag, type: type || '-', name: name || '-', id: id || '-', placeholder: placeholder || '-', selector: selector });
          });
          return JSON.stringify(out, null, 2);
        })();
      `;
      const evalRes = await evaluateInSession(remoteSessionIdForUI, script);
      if (evalRes.error) {
        return { content: [{ type: 'text', text: 'remote_page_list_interactive error: ' + evalRes.error }], isError: true };
      }
      return { content: [{ type: 'text', text: 'Interactive elements (use selector with remote_page_fill):\n' + (evalRes.result || '[]') }] };
    }
    if (toolName === 'remote_page_fill') {
      const sel = args.selector;
      const val = args.value;
      if (!remoteSessionIdForUI) {
        return { content: [{ type: 'text', text: 'No remote page. Load a URL in StealthProxy (LOAD button) first.' }], isError: true };
      }
      const script = `
        (function() {
          var el = document.querySelector(${JSON.stringify(sel)});
          if (!el) return 'No element for selector';
          el.value = ${JSON.stringify(val)};
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return 'OK';
        })();
      `;
      const evalRes = await evaluateInSession(remoteSessionIdForUI, script);
      if (evalRes.error) {
        return { content: [{ type: 'text', text: 'remote_page_fill error: ' + evalRes.error }], isError: true };
      }
      return { content: [{ type: 'text', text: `Filled ${sel}: ${evalRes.result || 'OK'}` }] };
    }
    return await executeTool(sessionId, toolName, args || {});
  }

  let mcpSessionId = null;
  let mcpSessionReady = false;
  /** When set, this session is the StealthProxy UI tab; bring it to front after remote navigate. */
  let stealthProxyUISessionId = null;
  /** When using StealthProxy UI, this is the "remote" tab (the one that loads the URL); we run fill/evaluate here. */
  let remoteSessionIdForUI = null;

  async function ensureMcpSession() {
    if (mcpSessionReady && mcpSessionId) return mcpSessionId;
    mcpSessionId = mcpSessionId || `mcp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const noop = () => {};
    await createLiveSession(mcpSessionId, noop, noop, 'clean');
    mcpSessionReady = true;
    return mcpSessionId;
  }

  const executeProxyToolBound = async (toolName, args) => {
    await ensureMcpSession();
    return executeProxyTool(mcpSessionId, toolName, args);
  };

  // --- Proxy server (Express + WebSocket) ---
  const proxyApp = express();
  const proxyServer = http.createServer(proxyApp);
  const proxyWss = new WebSocket.Server({ server: proxyServer });

  // Request logger (always on for debugging)
  proxyApp.use((req, res, next) => {
    process.stderr.write(`[Proxy] ${req.method} ${req.url} -> ${req.socket.remoteAddress}\n`);
    next();
  });

  if (mcpWillMount) {
    proxyApp.use(require('cors')());
    // Skip express.json for POST /message so SDK can read raw body (matches webmcp-server)
    proxyApp.use((req, res, next) => {
      if (req.path === '/message' && req.method === 'POST') return next();
      express.json({ limit: '4mb' })(req, res, next);
    });
  }
  proxyApp.use('/js', express.static(path.join(__dirname, 'public', 'js')));
  proxyApp.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
  });
  // Token for WebMCP widget — same-origin only, so proxy UI can auto-connect
  // Use WEBMCP_ADVERTISE_HOST / WEBMCP_ADVERTISE_PORT in Docker (e.g. 4798 when host maps 4798:4797)
  proxyApp.get('/api/token', (req, res) => {
    const host = process.env.WEBMCP_ADVERTISE_HOST || 'localhost';
    const port = process.env.WEBMCP_ADVERTISE_PORT
      ? parseInt(process.env.WEBMCP_ADVERTISE_PORT, 10)
      : webmcpPort;
    const webmcpUrl = `ws://${host}:${port}${MCP_PATH}`;
    res.json({ token: serverToken, webmcpUrl });
  });

  proxyApp.get('/api/screenshot/:sessionId', async (req, res) => {
    try {
      const png = await takeScreenshot(req.params.sessionId);
      if (!png) return res.status(404).json({ error: 'No session' });
      res.setHeader('Content-Type', 'image/png');
      res.send(Buffer.from(png, 'base64'));
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // Wrong port hint — only when MCP is on a separate port (not mounted)
  if (!mcpWillMount) {
    const mcpPort = process.env.SSE_PORT || '3001';
    const mcpPortDocker = '3002';
    proxyApp.all('/mcp', (req, res) => {
      res.status(400).json({
        error: 'Wrong port',
        message: 'This is the Proxy UI (port 3000/3010). MCP is on a different port.',
        cursorConfig: {
          local: `"url": "http://localhost:${mcpPort}/mcp"`,
          docker: `"url": "http://localhost:${mcpPortDocker}/mcp"`,
        },
      });
    });
    proxyApp.all('/sse', (req, res) => {
      res.status(400).json({
        error: 'Wrong port',
        message: 'This is the Proxy UI (port 3000/3010). MCP is on a different port.',
        cursorConfig: {
          local: `"url": "http://localhost:${mcpPort}/mcp"`,
          docker: `"url": "http://localhost:${mcpPortDocker}/mcp"`,
        },
      });
    });
  }

  proxyWss.on('connection', (ws) => {
    const sessionId = `s-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    let sessionReady = false;
    let sessionMode = 'clean';

    ws.send(JSON.stringify({
      type: 'connected',
      sessionId,
      profileAvailable: hasProfileAvailable(),
      currentMode: getCurrentMode(),
    }));

    function onFrame(base64Data, metadata) {
      if (ws.readyState !== WebSocket.OPEN) return;
      ws.send(JSON.stringify({
        type: 'frame',
        data: base64Data,
        width: metadata.deviceWidth,
        height: metadata.deviceHeight,
      }));
    }
    function onNavigated(url, titlePromise) {
      if (ws.readyState !== WebSocket.OPEN) return;
      Promise.resolve(titlePromise).then((title) => {
        ws.send(JSON.stringify({ type: 'navigated', url, title }));
      });
    }

    ws.on('message', async (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch (e) {
        return;
      }
      switch (msg.type) {
        case 'navigate': {
          let mode = msg.mode || sessionMode;
          const currentMode = getCurrentMode();
          if (stealthProxyUISessionId && mode !== currentMode) {
            mode = currentMode;
          }
          const modeChanged = sessionReady && mode !== sessionMode;
          sessionMode = mode;
          if (modeChanged) {
            await closeSession(sessionId).catch(() => {});
            sessionReady = false;
          }
          if (!sessionReady) {
            await createLiveSession(sessionId, onFrame, onNavigated, mode);
            sessionReady = true;
          }
          if (stealthProxyUISessionId) {
            remoteSessionIdForUI = sessionId;
          }
          try {
            await navigateSession(sessionId, msg.url);
            if (stealthProxyUISessionId) {
              await bringSessionToFront(stealthProxyUISessionId);
            }
            ws.send(JSON.stringify({ type: 'status', status: 'loaded', url: msg.url, mode }));
          } catch (e) {
            ws.send(JSON.stringify({ type: 'error', message: e.message }));
          }
          break;
        }
        case 'setMode':
          sessionMode = msg.mode || 'clean';
          ws.send(JSON.stringify({ type: 'modeChanged', mode: sessionMode }));
          break;
        case 'mousemove':
        case 'mousedown':
        case 'mouseup':
        case 'click':
        case 'scroll':
        case 'keydown':
        case 'keyup':
          await forwardInput(sessionId, msg);
          break;
        case 'evaluate': {
          const { evaluateInSession } = require('./browser-manager');
          const result = await evaluateInSession(sessionId, msg.code);
          ws.send(JSON.stringify({ type: 'eval_result', id: msg.id, ...result }));
          break;
        }
        case 'screenshot': {
          const png = await takeScreenshot(sessionId);
          if (png) ws.send(JSON.stringify({ type: 'screenshot', data: png }));
          break;
        }
        case 'getCookies': {
          const { getCookies } = require('./browser-manager');
          const cookies = await getCookies(sessionId);
          ws.send(JSON.stringify({ type: 'cookies', cookies }));
          break;
        }
        case 'setCookies': {
          const { setCookies } = require('./browser-manager');
          const ok = await setCookies(sessionId, msg.cookies || []);
          ws.send(JSON.stringify({ type: 'cookiesSet', success: ok, count: (msg.cookies || []).length }));
          break;
        }
        case 'saveCookies': {
          const { getCookies } = require('./browser-manager');
          const cookies = await getCookies(sessionId);
          const label = cookieStore.saveCookies(cookies, msg.label);
          ws.send(JSON.stringify({ type: 'cookiesSaved', label, count: cookies.length }));
          break;
        }
        case 'loadCookies': {
          const { setCookies } = require('./browser-manager');
          const saved = cookieStore.loadCookies(msg.label);
          if (saved.length > 0) await setCookies(sessionId, saved);
          ws.send(JSON.stringify({ type: 'cookiesLoaded', label: msg.label, count: saved.length }));
          break;
        }
        case 'listSavedCookies': {
          const list = cookieStore.listSaved();
          ws.send(JSON.stringify({ type: 'savedCookiesList', items: list }));
          break;
        }
        case 'executeTool': {
          const { id, tool, args } = msg;
          if (tool === 'take_screenshot') {
            const png = await takeScreenshot(sessionId);
            ws.send(JSON.stringify({
              type: 'toolResult',
              id,
              result: png
                ? { content: [{ type: 'image', data: png, mimeType: 'image/png' }] }
                : { content: [{ type: 'text', text: 'Error: No browser session' }] },
            }));
          } else if (tool === 'navigate_to') {
            try {
              if (!sessionReady) {
                await createLiveSession(sessionId, onFrame, onNavigated, sessionMode);
                sessionReady = true;
              }
              await navigateSession(sessionId, args.url);
              ws.send(JSON.stringify({
                type: 'toolResult',
                id,
                result: { content: [{ type: 'text', text: 'Navigated to: ' + args.url }] },
              }));
            } catch (e) {
              ws.send(JSON.stringify({
                type: 'toolResult',
                id,
                result: { content: [{ type: 'text', text: 'Navigation error: ' + e.message }] },
              }));
            }
          } else if (tool === 'get_current_url') {
            const url = getSessionUrl(sessionId) || 'No page loaded';
            ws.send(JSON.stringify({
              type: 'toolResult',
              id,
              result: { content: [{ type: 'text', text: url }] },
            }));
          } else {
            const result = await executeTool(sessionId, tool, args || {});
            ws.send(JSON.stringify({ type: 'toolResult', id, result }));
          }
          break;
        }
      }
    });

    ws.on('close', () => closeSession(sessionId));
  });

  const out = options.silent ? process.stderr : process.stdout;

  // --- WebMCP server ---
  const webmcpServer = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ProxyMCP WebSocket server');
  });

  const webmcpWss = new WebSocket.Server({
    server: webmcpServer,
    verifyClient: (info, cb) => {
      const rawUrl = info.req.url || info.req.path || '';
      const url = new URL(rawUrl.startsWith('/') ? rawUrl : '/' + rawUrl, 'http://localhost');
      const token = (url.searchParams.get('token') || url.searchParams.get('Token') || '').trim();
      const pathname = (url.pathname || '/').replace(/\/$/, '') || '/';
      const pathOk = pathname === MCP_PATH || pathname === '/mcp';
      if (pathOk) {
        if (token && token === serverToken) {
          process.stderr.write('[WebMCP] WebSocket client accepted (token OK)\n');
          return cb(true);
        }
        process.stderr.write(`[WebMCP] 401: tokenLen=${token.length} expectedLen=${serverToken.length}\n`);
        return cb(false, 401, 'Unauthorized');
      }
      return cb(true);
    },
  });

  const REGISTER_PATH = '/register';
  webmcpWss.on('connection', (ws, req) => {
    const url = new URL(req.url || '', 'http://localhost');
    const pathname = url.pathname || '/';
    const clientChannel = pathname === MCP_PATH ? MCP_PATH : pathname || '/';

    // Handle /register (no-op: echo token if valid, for WebMCP widget compatibility)
    if (pathname === REGISTER_PATH) {
      const timeout = setTimeout(() => {
        ws.close(1008, 'Registration timeout');
      }, 10000);
      ws.once('message', (msg) => {
        clearTimeout(timeout);
        try {
          const data = JSON.parse(Buffer.from(msg.toString(), 'base64').toString('utf8'));
          const token = (data.token || '').trim();
          if (token && token === serverToken) {
            const channelPath = (data.host || 'localhost').replace(/[.:]/g, '_');
            ws.send(JSON.stringify({
              type: 'registerSuccess',
              channel: `/${channelPath}`,
              message: 'Registration successful',
              token: serverToken,
            }));
          } else {
            ws.send(JSON.stringify({ type: 'error', message: 'Invalid token' }));
          }
        } catch (e) {
          ws.send(JSON.stringify({ type: 'error', message: 'Invalid registration data' }));
        }
        ws.close();
      });
      return;
    }

    if (!channels[clientChannel]) channels[clientChannel] = new Set();
    channels[clientChannel].add(ws);

    ws.send(JSON.stringify({ type: 'welcome', channel: clientChannel }));

    ws.on('message', (raw) => {
      let data;
      try {
        data = JSON.parse(raw.toString());
      } catch (e) {
        ws.send(JSON.stringify({ type: 'error', message: 'Invalid JSON' }));
        return;
      }
      if (!data || typeof data.type !== 'string') {
        ws.send(JSON.stringify({ type: 'error', message: 'Invalid message' }));
        return;
      }

      switch (data.type) {
        case 'ping':
          ws.send(JSON.stringify({ id: data.id, type: 'pong', timestamp: Date.now() }));
          break;

        case 'listTools': {
          const tools = Object.entries(toolsRegistry).map(([toolId, info]) => ({
            name: `${info.channel.slice(1)}-${info.originalName}`,
            description: info.description,
            inputSchema: info.inputSchema,
          }));
          if (process.env.MCP_DEBUG === '1' || process.env.MCP_DEBUG === 'true') {
            process.stderr.write(`[WebMCP:DEBUG] listTools id=${data.id} tools=${tools.length}\n`);
          }
          ws.send(JSON.stringify({ id: data.id, type: 'listToolsResponse', tools }));
          break;
        }

        case 'setClientId': {
          const { clientId } = data;
          if (!clientId || typeof clientId !== 'string') {
            ws.send(JSON.stringify({ type: 'error', message: 'Invalid clientId' }));
            break;
          }
          clientIdMap.set(ws, clientId);
          ws.send(JSON.stringify({ type: 'clientIdSet', clientId }));
          break;
        }

        case 'registerTool': {
          const { name, description, inputSchema } = data;
          if (!name) {
            ws.send(JSON.stringify({ type: 'error', message: 'Tool name is required' }));
            break;
          }
          const pathPrefix = (clientChannel && typeof clientChannel.slice === 'function') ? clientChannel.slice(1) : '';
          const toolId = pathPrefix ? `${pathPrefix}-${name}` : name;
          toolsRegistry[toolId] = {
            channel: clientChannel,
            name,
            description: description || `Tool: ${name}`,
            inputSchema,
            originalName: name,
          };
          ws.send(JSON.stringify({ type: 'toolRegistered', name, toolId }));
          break;
        }

        case 'registerPrompt': {
          const { name, description, arguments: promptArgs } = data;
          if (!name) {
            ws.send(JSON.stringify({ type: 'error', message: 'Prompt name is required' }));
            break;
          }
          const pathPrefix = (clientChannel && typeof clientChannel.slice === 'function') ? clientChannel.slice(1) : '';
          const promptId = pathPrefix ? `${pathPrefix}-${name}` : name;
          promptsRegistry[promptId] = {
            channel: clientChannel,
            name,
            description: description || `Prompt: ${name}`,
            arguments: promptArgs || [],
            originalName: name,
          };
          ws.send(JSON.stringify({ type: 'promptRegistered', name, promptId }));
          break;
        }

        case 'registerResource': {
          const { uri, name, description, mimeType, isTemplate, uriTemplate } = data;
          if ((!uri && !uriTemplate) || !name) {
            ws.send(JSON.stringify({ type: 'error', message: 'Resource URI/template and name are required' }));
            break;
          }
          const pathPrefix = (clientChannel && typeof clientChannel.slice === 'function') ? clientChannel.slice(1) : '';
          const resourceId = pathPrefix ? `${pathPrefix}-${name}` : name;
          resourcesRegistry[resourceId] = {
            channel: clientChannel,
            name,
            description: description || `Resource: ${name}`,
            uri,
            uriTemplate,
            isTemplate: !!isTemplate,
            mimeType,
            originalName: name,
          };
          ws.send(JSON.stringify({ type: 'resourceRegistered', name, resourceId }));
          break;
        }

        case 'listPrompts': {
          const isMcp = clientChannel === MCP_PATH;
          const entries = Object.entries(promptsRegistry)
            .filter(([, info]) => isMcp || info.channel === clientChannel);
          const prompts = entries.map(([, info]) => ({
            name: isMcp ? `${info.channel.slice(1)}-${info.originalName}` : info.originalName,
            description: info.description,
            arguments: info.arguments,
          }));
          ws.send(JSON.stringify({ id: data.id, type: 'listPromptsResponse', prompts }));
          break;
        }

        case 'listResources': {
          const isMcp = clientChannel === MCP_PATH;
          const resources = [];
          const resourceTemplates = [];
          for (const [, info] of Object.entries(resourcesRegistry)) {
            if (!isMcp && info.channel !== clientChannel) continue;
            const displayName = isMcp ? `${info.channel.slice(1)}-${info.originalName}` : info.originalName;
            if (info.isTemplate) {
              resourceTemplates.push({ name: displayName, description: info.description, uriTemplate: info.uriTemplate, mimeType: info.mimeType });
            } else {
              resources.push({ name: displayName, description: info.description, uri: info.uri, mimeType: info.mimeType });
            }
          }
          ws.send(JSON.stringify({ id: data.id, type: 'listResourcesResponse', resources, resourceTemplates }));
          break;
        }

        case 'listClients': {
          const clients = [];
          for (const [ch, set] of Object.entries(channels)) {
            if (ch === MCP_PATH) continue;
            for (const w of set) {
              if (w.readyState === WebSocket.OPEN) {
                clients.push({ clientId: clientIdMap.get(w) || null, channel: ch });
              }
            }
          }
          ws.send(JSON.stringify({ id: data.id, type: 'listClientsResponse', clients }));
          break;
        }

        case 'callTool': {
          const { id, tool, arguments: args, clientId: requestedClientId } = data;
          // Cursor may send tool name with server prefix (e.g. user-proxymcpnode-mcp-fill_field); try without first segment
          let toolInfo = toolsRegistry[tool];
          if (!toolInfo && tool.includes('-')) {
            const withoutPrefix = tool.replace(/^[^-]+-/, '');
            toolInfo = toolsRegistry[withoutPrefix];
          }
          if (!toolInfo) {
            sendToRequester(ws, id, 'toolResponse', { error: `Tool not found: ${tool}` });
            return;
          }
          const targetChannel = toolInfo.channel;
          const toolName = toolInfo.originalName;

          if (targetChannel === PROXY_CHANNEL) {
            (async () => {
              try {
                const result = await executeProxyToolBound(toolName, args || {});
                sendToRequester(ws, id, 'toolResponse', { result });
              } catch (e) {
                sendToRequester(ws, id, 'toolResponse', {
                  error: e.message || 'Tool execution failed',
                });
              }
            })();
            return;
          }

          const channelClients = channels[targetChannel];
          if (!channelClients || channelClients.size === 0) {
            sendToRequester(ws, id, 'toolResponse', {
              error: `No clients in channel ${targetChannel}`,
            });
            return;
          }
          let targetClient = null;
          if (requestedClientId) {
            for (const w of channelClients) {
              if (w.readyState === WebSocket.OPEN && clientIdMap.get(w) === requestedClientId) {
                targetClient = w;
                break;
              }
            }
            if (!targetClient) {
              sendToRequester(ws, id, 'toolResponse', {
                error: `Client "${requestedClientId}" not found in channel ${targetChannel}`,
              });
              return;
            }
          } else {
            targetClient = channelClients.values().next().value;
          }
          const requestId = (requestIdCounter++).toString();
          pendingRequests[requestId] = { originalId: id, requesterWs: ws };
          setTimeout(() => {
            if (pendingRequests[requestId]) {
              delete pendingRequests[requestId];
              sendToRequester(ws, id, 'toolResponse', { error: 'Tool call timed out' });
            }
          }, 30000);
          targetClient.send(
            JSON.stringify({ id: requestId, type: 'callTool', tool: toolName, arguments: args || {} })
          );
          break;
        }

        case 'toolResponse': {
          const { id, result, error } = data;
          const pending = pendingRequests[id];
          if (pending) {
            delete pendingRequests[id];
            sendToRequester(pending.requesterWs, pending.originalId, 'toolResponse', {
              result,
              error,
            });
          }
          break;
        }

        case 'getPrompt': {
          const { id, name, arguments: promptArgs } = data;
          let targetChannel;
          let promptName;
          const promptInfo = Object.values(promptsRegistry).find((p) => p.originalName === name || `${p.channel.slice(1)}-${p.originalName}` === name);
          if (promptInfo) {
            targetChannel = promptInfo.channel;
            promptName = promptInfo.originalName;
          } else {
            sendToRequester(ws, id, 'promptResponse', { error: `Prompt not found: ${name}` });
            break;
          }
          const chSet = channels[targetChannel];
          if (!chSet || chSet.size === 0) {
            sendToRequester(ws, id, 'promptResponse', { error: `No clients in channel ${targetChannel}` });
            break;
          }
          const reqId = (requestIdCounter++).toString();
          pendingRequests[reqId] = { originalId: id, requesterWs: ws };
          setTimeout(() => {
            if (pendingRequests[reqId]) {
              delete pendingRequests[reqId];
              sendToRequester(ws, id, 'promptResponse', { error: 'Prompt request timed out' });
            }
          }, 30000);
          chSet.values().next().value.send(JSON.stringify({ id: reqId, type: 'getPrompt', name: promptName, arguments: promptArgs }));
          break;
        }

        case 'readResource': {
          const { id, uri } = data;
          let resourceInfo = null;
          for (const [, info] of Object.entries(resourcesRegistry)) {
            if (!info.isTemplate && info.uri === uri) {
              resourceInfo = info;
              break;
            }
          }
          if (!resourceInfo) {
            for (const [, info] of Object.entries(resourcesRegistry)) {
              if (info.isTemplate && uri.startsWith((info.uriTemplate || '').split('{')[0])) {
                resourceInfo = info;
                break;
              }
            }
          }
          if (!resourceInfo) {
            sendToRequester(ws, id, 'resourceResponse', { error: `Resource not found: ${uri}` });
            break;
          }
          const chSet = channels[resourceInfo.channel];
          if (!chSet || chSet.size === 0) {
            sendToRequester(ws, id, 'resourceResponse', { error: `No clients in channel ${resourceInfo.channel}` });
            break;
          }
          const reqId = (requestIdCounter++).toString();
          pendingRequests[reqId] = { originalId: id, requesterWs: ws };
          setTimeout(() => {
            if (pendingRequests[reqId]) {
              delete pendingRequests[reqId];
              sendToRequester(ws, id, 'resourceResponse', { error: 'Resource request timed out' });
            }
          }, 30000);
          chSet.values().next().value.send(JSON.stringify({ id: reqId, type: 'readResource', uri }));
          break;
        }

        case 'createSamplingMessage': {
          const { id, messages, systemPrompt, includeContext, temperature, maxTokens, stopSequences, metadata, modelPreferences } = data;
          if (clientChannel !== MCP_PATH) {
            sendToRequester(ws, id, 'samplingResponse', { error: 'Sampling is only available through MCP path' });
            break;
          }
          let targetWs = null;
          for (const [ch, set] of Object.entries(channels)) {
            if (ch !== MCP_PATH && set.size > 0) {
              targetWs = set.values().next().value;
              break;
            }
          }
          if (!targetWs) {
            sendToRequester(ws, id, 'samplingResponse', { error: 'No clients available for sampling' });
            break;
          }
          const reqId = (requestIdCounter++).toString();
          pendingRequests[reqId] = { originalId: id, requesterWs: ws };
          setTimeout(() => {
            if (pendingRequests[reqId]) {
              delete pendingRequests[reqId];
              sendToRequester(ws, id, 'samplingResponse', { error: 'Sampling request timed out' });
            }
          }, 60000);
          targetWs.send(JSON.stringify({
            id: reqId,
            type: 'createSamplingMessage',
            messages,
            systemPrompt,
            includeContext,
            temperature,
            maxTokens,
            stopSequences,
            metadata,
            modelPreferences,
          }));
          break;
        }

        case 'promptResponse': {
          const { id, result, error } = data;
          const pending = pendingRequests[id];
          if (pending) {
            delete pendingRequests[id];
            sendToRequester(pending.requesterWs, pending.originalId, 'promptResponse', { result, error });
          }
          break;
        }

        case 'resourceResponse': {
          const { id, result, error } = data;
          const pending = pendingRequests[id];
          if (pending) {
            delete pendingRequests[id];
            sendToRequester(pending.requesterWs, pending.originalId, 'resourceResponse', { result, error });
          }
          break;
        }

        case 'samplingResponse': {
          const { id, result, error } = data;
          const pending = pendingRequests[id];
          if (pending) {
            delete pendingRequests[id];
            sendToRequester(pending.requesterWs, pending.originalId, 'samplingResponse', { result, error });
          }
          break;
        }

        default:
          ws.send(JSON.stringify({ type: 'error', message: `Unknown type: ${data.type}` }));
      }
    });

    ws.on('close', () => {
      if (channels[clientChannel]) {
        channels[clientChannel].delete(ws);
        if (channels[clientChannel].size === 0) delete channels[clientChannel];
      }
    });
  });

  return new Promise((resolve, reject) => {
    const onListenError = (err) => {
      if (err.code === 'EADDRINUSE') {
        process.stderr.write(`[ProxyMCP] ERROR: Port in use. Try: PORT=3010 WEBMCP_PORT=4799 node index.js --sse (or --stdio --with-server)\n`);
      }
      reject(err);
    };
    proxyServer.once('error', onListenError);
    webmcpServer.once('error', onListenError);
    proxyServer.listen(proxyPort, '0.0.0.0', () => {
      out.write(`\n[ProxyMCP] Proxy UI: http://0.0.0.0:${proxyPort}\n`);
      out.write(`[ProxyMCP] Chrome Profile: ${hasProfileAvailable() ? 'FOUND' : 'NOT FOUND'}\n\n`);
      webmcpServer.listen(webmcpPort, '0.0.0.0', () => {
        _proxyServerRef = proxyServer;
        _webmcpServerRef = webmcpServer;
        out.write(`[ProxyMCP] WebMCP: ws://0.0.0.0:${webmcpPort}${MCP_PATH}?token=${serverToken}\n`);
        out.write(`[ProxyMCP] MCP stdio: node index.js --stdio\n`);
        out.write(`[ProxyMCP] MCP SSE:   node index.js --sse\n\n`);
        resolve({
          httpServer: proxyServer,
          proxyApp,
          webmcpServer,
          serverToken,
          executeProxyTool: executeProxyToolBound,
        });
      });
    });
  }).then((result) => {
  function doShutdown() {
    shutdownServers();
    closeBrowser().catch(() => {});
  }
  process.on('SIGINT', async () => {
    process.stderr.write('\n[Shutdown] Closing browser and servers...\n');
    await closeBrowser();
    shutdownServers();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    process.stderr.write('\n[Shutdown] SIGTERM: closing servers...\n');
    doShutdown();
    process.exit(0);
  });

  return result;
  });
}

module.exports = { createServer, shutdownServers };
