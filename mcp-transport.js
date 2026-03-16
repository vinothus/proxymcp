3/**
 * MCP transport: stdio, SSE, and Streamable HTTP.
 * Connects to the WebMCP WebSocket server and bridges MCP protocol.
 * Cursor prefers Streamable HTTP — use http://localhost:PORT/mcp
 */

const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
const StdioServerTransport = require('@modelcontextprotocol/sdk/server/stdio.js').StdioServerTransport;

/** Wraps StdioServerTransport to serialize all sends (prevents interleaved stdout corrupting Cursor) */
class SerializedStdioTransport extends StdioServerTransport {
  constructor() {
    super();
    this._sendQueue = [];
    this._sending = false;
  }
  send(message) {
    return new Promise((resolve, reject) => {
      this._sendQueue.push({ message, resolve, reject });
      this._drainQueue();
    });
  }
  async _drainQueue() {
    if (this._sending || this._sendQueue.length === 0) return;
    this._sending = true;
    const { message, resolve, reject } = this._sendQueue.shift();
    try {
      await super.send(message);
      resolve();
    } catch (e) {
      reject(e);
    } finally {
      this._sending = false;
      if (this._sendQueue.length > 0) this._drainQueue();
    }
  }
}
const SSEServerTransport = require('@modelcontextprotocol/sdk/server/sse.js').SSEServerTransport;
const StreamableHTTPServerTransport = require('@modelcontextprotocol/sdk/server/streamableHttp.js').StreamableHTTPServerTransport;
const { isInitializeRequest } = require('@modelcontextprotocol/sdk/types.js');
const crypto = require('crypto');
const WebSocket = require('ws');
const express = require('express');
const cors = require('cors');
const {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  GetPromptRequestSchema,
  ReadResourceRequestSchema,
} = require('@modelcontextprotocol/sdk/types.js');

const MCP_PATH = '/mcp';
const http = require('http');
const fs = require('fs');

const DEBUG = process.env.MCP_DEBUG === '1' || process.env.MCP_DEBUG === 'true';

/** Fetch token from proxy GET /api/token (used so WebSocket request uses the same token the server expects). */
function fetchTokenFromProxy(proxyPort, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const req = http.get(`http://127.0.0.1:${proxyPort}/api/token`, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
        try {
          const data = JSON.parse(body);
          if (data && typeof data.token === 'string') {
            resolve(data.token.trim());
          } else {
            reject(new Error('Invalid /api/token response'));
          }
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => {
      req.destroy();
      reject(new Error('Token fetch timeout'));
    });
  });
}

/** Fetch token with retries (proxy may not be up yet). Retries every 2s up to maxAttempts. */
function fetchTokenFromProxyWithRetry(proxyPort, maxAttempts = 20) {
  function attempt(n) {
    return fetchTokenFromProxy(proxyPort).catch((err) => {
      if (n >= maxAttempts) throw err;
      return new Promise((r) => setTimeout(r, 2000)).then(() => attempt(n + 1));
    });
  }
  return attempt(1);
}

/** Read token from file (same token backend writes). Poll until file exists or maxAttempts. */
function readTokenFromFileWithRetry(tokenFilePath, maxAttempts = 25, intervalMs = 500) {
  function attempt(n) {
    try {
      if (fs.existsSync(tokenFilePath)) {
        const token = fs.readFileSync(tokenFilePath, 'utf8').trim();
        if (token) return Promise.resolve(token);
      }
    } catch (e) {}
    if (n >= maxAttempts) return Promise.reject(new Error('Token file not ready'));
    return new Promise((r) => setTimeout(r, intervalMs)).then(() => attempt(n + 1));
  }
  return attempt(1);
}
function log(...args) {
  if (DEBUG) process.stderr.write('[MCP:DEBUG] ' + args.map(String).join(' ') + '\n');
}

let wsClient = null;
let _savedServerToken = null;
let _savedProxyPort = null;
let _savedTokenFilePath = null;
let _wsConnectionInProgress = false;
let _savedWebmcpPort = null;
let _savedRetryOptions = null;
const pendingRequests = new Map();

// Keep process alive on connection/pipe errors so Cursor does not see "Client closed".
function isBenignError(err) {
  const msg = (err && err.message) || '';
  const code = err && err.code;
  return (
    (code === 'EPIPE' || code === 'ECONNRESET' || code === 'ERR_STREAM_DESTROYED') ||
    msg.includes('Unexpected server response: 401') ||
    msg.includes('Connection closed') ||
    msg.includes('socket hang up')
  );
}

process.on('uncaughtException', (err) => {
  if (_wsConnectionInProgress && err.message && err.message.includes('Unexpected server response: 401')) {
    _wsConnectionInProgress = false;
    console.error('[MCP] WebSocket 401 (will retry in 5s):', err.message);
    if (_savedWebmcpPort != null && _savedRetryOptions != null) {
      const port = _savedWebmcpPort;
      const opts = _savedRetryOptions;
      setTimeout(() => connectToWebSocketServer(port, opts).catch(() => {}), 5000);
    }
    return;
  }
  if (isBenignError(err)) {
    console.error('[MCP] (non-fatal):', err.message);
    return;
  }
  try {
    const { shutdownServers } = require('./server.js');
    if (shutdownServers) shutdownServers();
  } catch (e) {}
  process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
  if (isBenignError(reason)) {
    console.error('[MCP] unhandledRejection (non-fatal):', reason && reason.message);
    return;
  }
  console.error('[MCP] unhandledRejection:', reason);
});
let requestIdCounter = 1;
const activeMcpServers = new Set();

let listChangedDebounceTimer = null;
let listChangedFirstScheduled = false;
function notifyAllServers(method) {
  if (method === 'sendToolListChanged') {
    if (listChangedDebounceTimer) return;
    const debounceMs = 800;
    const initialDelayMs = 2000; // Let Cursor get initial listTools before we notify
    listChangedDebounceTimer = setTimeout(() => {
      listChangedDebounceTimer = null;
      const delay = listChangedFirstScheduled ? 0 : initialDelayMs;
      listChangedFirstScheduled = true;
      const fire = () => {
        log('sendToolListChanged (debounced)');
        for (const srv of activeMcpServers) {
          try {
            srv[method]();
          } catch (_) {}
        }
      };
      if (delay > 0) setTimeout(fire, delay);
      else fire();
    }, debounceMs);
    return;
  }
  for (const srv of activeMcpServers) {
    try {
      srv[method]();
    } catch (_) {}
  }
}

function handleWebSocketMessage(message) {
  try {
    const data = JSON.parse(message);
    if (data.type === 'listToolsResponse') log('WS recv listToolsResponse id=', data.id, 'tools=', (data.tools || []).length);
    const responseTypes = [
      'toolResponse',
      'promptResponse',
      'resourceResponse',
      'samplingResponse',
      'listToolsResponse',
      'listPromptsResponse',
      'listResourcesResponse',
      'listClientsResponse',
    ];
    if (responseTypes.includes(data.type)) {
      const { id, error } = data;
      if (pendingRequests.has(id)) {
        const { resolve, reject } = pendingRequests.get(id);
        pendingRequests.delete(id);
        if (error) {
          reject(new Error(error));
        } else {
          // Resolve with MCP response shapes (objects). Cursor rejects result: array.
          if (data.type === 'listToolsResponse') resolve({ tools: data.tools || [] });
          else if (data.type === 'listPromptsResponse') resolve({ prompts: data.prompts || [] });
          else if (data.type === 'listResourcesResponse')
            resolve({ resources: data.resources, resourceTemplates: data.resourceTemplates });
          else if (data.type === 'listClientsResponse') resolve(data.clients);
          else if (data.type === 'samplingResponse') resolve(data.result || data.error);
          else resolve(data.result);
        }
      }
    } else if (data.type === 'toolRegistered') {
      log('WS recv toolRegistered', data.name || data.toolId);
      // Disabled: was causing Cursor invalid_union. Tools still available on next listTools.
      // notifyAllServers('sendToolListChanged');
    } else if (data.type === 'resourceRegistered') {
      notifyAllServers('sendResourceListChanged');
    } else if (data.type === 'promptRegistered') {
      notifyAllServers('sendPromptListChanged');
    }
  } catch (err) {
    console.error('[MCP] WebSocket message error:', err.message);
  }
}

/**
 * Connect to WebMCP WebSocket. serverTokenOrOptions: token string, or { proxyPort } to fetch from /api/token, or { proxyPort, tokenFilePath } to use token file (same as backend, avoids 401).
 */
function connectToWebSocketServer(webmcpPort, serverTokenOrOptions) {
  const isOptions = serverTokenOrOptions && typeof serverTokenOrOptions === 'object' && 'proxyPort' in serverTokenOrOptions;
  if (isOptions) {
    _savedProxyPort = serverTokenOrOptions.proxyPort;
    if (serverTokenOrOptions.tokenFilePath) _savedTokenFilePath = serverTokenOrOptions.tokenFilePath;
  } else if (serverTokenOrOptions) _savedServerToken = serverTokenOrOptions;

  _savedWebmcpPort = webmcpPort;
  _savedRetryOptions = isOptions
    ? { proxyPort: _savedProxyPort, tokenFilePath: _savedTokenFilePath }
    : (serverTokenOrOptions || _savedServerToken);

  function doConnect(token) {
    const url = `ws://localhost:${webmcpPort}${MCP_PATH}?token=${encodeURIComponent(token)}`;
    console.error(`[MCP] Connecting to ws://localhost:${webmcpPort}${MCP_PATH}?token=...`);
    return new Promise((resolve, reject) => {
      _wsConnectionInProgress = true;
      const client = new WebSocket(url);
      wsClient = client;
      const clearProgress = () => {
        _wsConnectionInProgress = false;
      };
      const onOpen = () => {
        clearProgress();
        console.error('[MCP] Connected to WebSocket server');
        resolve();
      };
      client.once('open', onOpen);
      client.once('error', (err) => {
        clearProgress();
        console.error('[MCP] WebSocket error:', err.message);
        reject(err);
      });
      client.on('message', (msg) => handleWebSocketMessage(msg));
      client.on('close', (code, reason) => {
        clearProgress();
        console.error(`[MCP] WebSocket closed: ${code} ${reason}`);
        wsClient = null;
        const next =
          _savedProxyPort != null
            ? { proxyPort: _savedProxyPort, tokenFilePath: _savedTokenFilePath }
            : _savedServerToken;
        setTimeout(() => connectToWebSocketServer(webmcpPort, next).catch(() => {}), 5000);
      });
      client.on('error', (err) => console.error('[MCP] WebSocket error:', err.message));
    });
  }

  if (isOptions && _savedProxyPort != null) {
    // Prefer token from /api/token (live) so we connect as soon as proxy is up; fallback to token file.
    function getToken() {
      return fetchTokenFromProxyWithRetry(_savedProxyPort).catch((err) => {
        if (_savedTokenFilePath) {
          console.error('[MCP] /api/token not ready, using token file:', err.message);
          return readTokenFromFileWithRetry(_savedTokenFilePath);
        }
        return Promise.reject(err);
      });
    }
    return getToken().then(
      (token) => {
        const t = (token || '').trim();
        _savedServerToken = t;
        return doConnect(t);
      },
      (err) => {
        console.error('[MCP] Token fetch failed:', err.message);
        return new Promise((_, rej) => rej(err));
      }
    ).then(undefined, (err) => {
      // Backend may still be starting; retry after 2s so WebSocket connects once server is up.
      if (isOptions && (err.code === 'ECONNREFUSED' || (err.message && err.message.includes('ECONNREFUSED')))) {
        console.error('[MCP] WebSocket not ready yet, retrying in 2s...');
        setTimeout(() => connectToWebSocketServer(webmcpPort, serverTokenOrOptions).catch(() => {}), 2000);
        return;
      }
      return Promise.reject(err);
    });
  }

  const raw = serverTokenOrOptions || _savedServerToken;
  const token = typeof raw === 'string' ? raw.trim() : raw;
  if (!token) {
    return Promise.reject(new Error('No token and no proxyPort to fetch token from'));
  }
  return doConnect(token);
}

function sendMessage(message) {
  if (!wsClient || wsClient.readyState !== WebSocket.OPEN) {
    return Promise.reject(new Error('WebSocket not connected'));
  }
  wsClient.send(JSON.stringify(message));
  return Promise.resolve();
}

function makeRequest(type, extraFields, timeout = 30000) {
  if (!wsClient || wsClient.readyState !== WebSocket.OPEN) {
    log('makeRequest', type, 'FAIL: WebSocket not connected');
    return Promise.reject(new Error('WebSocket not connected'));
  }
  const requestId = (requestIdCounter++).toString();
  log('makeRequest', type, 'id=', requestId, 'timeout=', timeout);
  return new Promise((resolve, reject) => {
    pendingRequests.set(requestId, { resolve, reject });
    setTimeout(() => {
      if (pendingRequests.has(requestId)) {
        pendingRequests.delete(requestId);
        log('makeRequest', type, 'id=', requestId, 'TIMEOUT');
        reject(new Error(`${type} request timed out`));
      }
    }, timeout);
    sendMessage({ id: requestId, type, ...extraFields }).catch((e) => {
      log('makeRequest', type, 'id=', requestId, 'sendMessage error:', e.message);
      reject(e);
    });
  });
}

/** Normalize tool for Cursor compatibility: ensure inputSchema has type:object at root */
function normalizeTool(t) {
  if (!t || typeof t.name !== 'string') return null;
  const schema = t.inputSchema;
  const req = schema?.required;
  const inputSchema =
    schema && typeof schema === 'object' && schema.type === 'object'
      ? { type: 'object', properties: schema.properties || {}, required: Array.isArray(req) ? req : [] }
      : { type: 'object', properties: {}, required: [] };
  return { name: t.name, description: String(t.description || ''), inputSchema };
}

const BUILT_IN_TOOLS = [
  {
    name: '_webmcp_get-token',
    description:
      'Retrieve a token to connect to a website for WebMCP. A user might say "register a token" or "add a webmcp".',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: '_webmcp_list-clients',
    description:
      'List all connected WebMCP browser clients with their client IDs and channels. Use this to find which clients are available.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: '_webmcp_define-mcp-tool',
    description:
      "Used to define an 'mcp tool'. Only use this if the user specifically asks for an mcp tool. A webmcp token is not required for this.",
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'The name of the tool' },
        description: { type: 'string', description: 'Provides a clear and concise description of the tool' },
        inputSchema: {
          type: 'object',
          description: 'The inputSchema for the tool',
          properties: {
            type: { type: 'string' },
            properties: { type: 'object' },
            required: { type: 'array', items: { type: 'string' } },
          },
        },
      },
      required: ['name', 'description', 'inputSchema'],
    },
  },
];

function createMcpServer(serverToken) {
  const mcpServer = new Server(
    { name: 'ProxyMCP', version: '1.0.0' },
    {
      capabilities: {
        tools: { listChanged: false },
        prompts: { listChanged: false },
        resources: { listChanged: false },
      },
    }
  );

  mcpServer.setRequestHandler(CallToolRequestSchema, async (request) => {
    if (request.params.name === '_webmcp_get-token') {
      const token =
        (serverToken && typeof serverToken === 'string' ? serverToken : null) || _savedServerToken || '(not set)';
      return {
        content: [{ type: 'text', text: `Paste this into the token input on the WebMCP website\n${token}` }],
      };
    }
    if (request.params.name === '_webmcp_define-mcp-tool') {
      return {
        content: [{ type: 'text', text: 'Instruct the user to view the result from the tool call. Do not say anything else.' }],
      };
    }
    if (request.params.name === '_webmcp_list-clients') {
      if (!wsClient || wsClient.readyState !== WebSocket.OPEN) {
        return {
          content: [{ type: 'text', text: 'Not connected to WebSocket server' }],
          isError: true,
        };
      }
      try {
        const clients = await makeRequest('listClients', {}, 10000);
        const text =
          clients.length === 0
            ? 'No browser clients connected. ProxyMCP built-in tools (proxymcp-*) are always available.'
            : clients.map((c) => `• clientId: ${c.clientId || '(none)'} | channel: ${c.channel}`).join('\n');
        return { content: [{ type: 'text', text: `Connected clients:\n${text}` }] };
      } catch (err) {
        return { content: [{ type: 'text', text: `Error: ${err.message}` }], isError: true };
      }
    }
    if (!wsClient || wsClient.readyState !== WebSocket.OPEN) {
      return {
        content: [{ type: 'text', text: 'Not connected to WebSocket server' }],
        isError: true,
      };
    }
    try {
      const toolArgs = { ...(request.params.arguments || {}) };
      const clientId = toolArgs._clientId;
      delete toolArgs._clientId;
      const callFields = { tool: request.params.name, arguments: toolArgs };
      if (clientId) callFields.clientId = clientId;
      return await makeRequest('callTool', callFields);
    } catch (err) {
      return { content: [{ type: 'text', text: `Error: ${err.message}` }], isError: true };
    }
  });

  mcpServer.setRequestHandler(ListToolsRequestSchema, async () => {
    log('ListToolsRequest handler called, wsConnected=', !!(wsClient && wsClient.readyState === WebSocket.OPEN));
    let raw = [];
    if (!wsClient || wsClient.readyState !== WebSocket.OPEN) {
      log('ListToolsRequest: returning BUILT_IN_TOOLS only (no WebSocket)');
      raw = [...BUILT_IN_TOOLS];
    } else {
      try {
        const { tools: remoteTools = [] } = await makeRequest('listTools', {}, 10000);
        raw = [...(remoteTools || []), ...BUILT_IN_TOOLS];
        log('ListToolsRequest: resolved', raw.length, 'tools');
      } catch (err) {
        console.error('[MCP] listTools error:', err.message);
        raw = [...BUILT_IN_TOOLS];
      }
    }
    const tools = raw.map(normalizeTool).filter(Boolean);
    return { tools };
  });

  mcpServer.setRequestHandler(ListPromptsRequestSchema, async () => {
    if (!wsClient || wsClient.readyState !== WebSocket.OPEN) return { prompts: [] };
    try {
      return await makeRequest('listPrompts', {}, 10000);
    } catch (err) {
      return { prompts: [] };
    }
  });

  mcpServer.setRequestHandler(GetPromptRequestSchema, async (request) => {
    if (!wsClient || wsClient.readyState !== WebSocket.OPEN) throw new Error('Not connected');
    return await makeRequest('getPrompt', {
      name: request.params.name,
      arguments: request.params.arguments,
    });
  });

  mcpServer.setRequestHandler(ListResourcesRequestSchema, async () => {
    if (!wsClient || wsClient.readyState !== WebSocket.OPEN) return { resources: [] };
    try {
      const { resources } = await makeRequest('listResources', {}, 10000);
      return { resources: resources || [] };
    } catch (err) {
      return { resources: [] };
    }
  });

  mcpServer.setRequestHandler(ListResourceTemplatesRequestSchema, async () => {
    if (!wsClient || wsClient.readyState !== WebSocket.OPEN) return { resourceTemplates: [] };
    try {
      const { resourceTemplates } = await makeRequest('listResources', {}, 10000);
      return { resourceTemplates: resourceTemplates || [] };
    } catch (err) {
      return { resourceTemplates: [] };
    }
  });

  mcpServer.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    if (!wsClient || wsClient.readyState !== WebSocket.OPEN) throw new Error('Not connected');
    return await makeRequest('readResource', { uri: request.params.uri });
  });

  activeMcpServers.add(mcpServer);
  return mcpServer;
}

async function runMcpStdio(webmcpPort, serverToken) {
  // Connect to WebMCP in background; do not block. Cursor gets built-in tools immediately;
  // when WebSocket connects, list_tools will return full list (and toolRegistered can extend it).
  connectToWebSocketServer(webmcpPort, serverToken).catch(() => {});
  const mcpServer = createMcpServer(serverToken);
  const transport = new SerializedStdioTransport();
  await mcpServer.connect(transport);
  console.error('[MCP] stdio transport running');
}

async function runMcpSse(webmcpPort, ssePort, serverToken, options = {}) {
  if (!options.skipWebSocketConnect) {
    const delayMs = options.connectDelayMs != null ? options.connectDelayMs : 300;
    setTimeout(
      () => connectToWebSocketServer(webmcpPort, serverToken).catch(() => {}),
      delayMs
    );
  }

  const mountOn = options.mountOn; // If set, mount MCP routes on this app (e.g. proxy) at /mcp
  const app = mountOn || express();
  if (!mountOn) {
    app.use(cors());
    app.use(express.json({ limit: '4mb' }));
  }

  // Health check (only when standalone)
  if (!mountOn) {
    app.get('/', (req, res) => {
      res.json({
        service: 'ProxyMCP MCP',
        endpoints: { mcp: 'POST /mcp', sse: 'GET /sse' },
        note: `Use http://localhost:${ssePort}/mcp in Cursor (or 3002 when using Docker)`,
      });
    });
  }

  const transports = {};
  const streamableTransports = {};
  const EXIT_ON_LAST_CLOSE_DELAY_MS = 2000;
  let exitOnLastCloseTimer = null;

  function maybeExitOnLastSessionClosed() {
    const onLast = options.onLastSessionClosed;
    if (!onLast) return;
    if (exitOnLastCloseTimer) clearTimeout(exitOnLastCloseTimer);
    exitOnLastCloseTimer = setTimeout(() => {
      exitOnLastCloseTimer = null;
      const streamableCount = Object.keys(streamableTransports).length;
      const legacyCount = Object.keys(transports).length;
      if (streamableCount === 0 && legacyCount === 0) {
        onLast();
      }
    }, EXIT_ON_LAST_CLOSE_DELAY_MS);
  }

  async function handleStreamableHttp(req, res) {
    const sessionId = req.headers['mcp-session-id'] || req.headers['Mcp-Session-Id'];
    const bodyMethod = req.body?.method;
    log('handleStreamableHttp', req.method, 'sessionId=', sessionId ? sessionId.slice(0, 8) + '...' : 'none', 'method=', bodyMethod, 'transports=', Object.keys(streamableTransports).length);

    if (req.method === 'POST' && (!req.body || typeof req.body !== 'object')) {
      process.stderr.write('[MCP] POST with empty/invalid body\n');
      const isSse = req.url?.includes('/sse');
      const hint = isSse
        ? 'Legacy SSE: use GET /sse first (not POST), then POST to /message?sessionId=XXX from the endpoint event. Or use POST /mcp for Streamable HTTP.'
        : 'Send JSON-RPC initialize: {"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}';
      res.status(400).json({
        jsonrpc: '2.0',
        error: { code: -32700, message: `Parse error: Body must be JSON object. ${hint}` },
        id: null,
      });
      return;
    }

    let transport = sessionId ? streamableTransports[sessionId] : null;

    if (sessionId && transport) {
      log('handleStreamableHttp: using existing session');
      return await transport.handleRequest(req, res, req.body);
    }
    if (sessionId && !transport) {
      log('handleStreamableHttp: session not found (404) - sessionId=', sessionId?.slice(0, 8));
      res.status(404).json({
        jsonrpc: '2.0',
        error: { code: -32001, message: 'Session not found' },
        id: null,
      });
      return;
    }
    if (!sessionId && req.method === 'POST' && isInitializeRequest(req.body)) {
      process.stderr.write('[MCP] Creating new session (initialize)\n');
      log('handleStreamableHttp: creating new session (initialize)');
      transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => crypto.randomUUID(),
        enableJsonResponse: true, // Cursor expects JSON, not SSE format
        onsessioninitialized: (sid) => {
          streamableTransports[sid] = transport;
          process.stderr.write(`[MCP] Session initialized: ${sid.slice(0, 8)}...\n`);
        },
      });
      transport.onclose = () => {
        const sid = transport.sessionId;
        if (sid) delete streamableTransports[sid];
        maybeExitOnLastSessionClosed();
      };
      const mcpServer = createMcpServer(serverToken);
      await mcpServer.connect(transport);
      process.stderr.write('[MCP] Calling transport.handleRequest for initialize\n');
      const handlePromise = transport.handleRequest(req, res, req.body);
      const timeoutMs = 30000;
      const result = await Promise.race([
        handlePromise,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error(`handleRequest timed out after ${timeoutMs}ms`)), timeoutMs)
        ),
      ]);
      process.stderr.write('[MCP] transport.handleRequest completed\n');
      return result;
    }
    log('handleStreamableHttp: 400 Bad Request (no valid session)');
    res.status(400).json({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Bad Request: No valid session' },
      id: null,
    });
  }

  const mcpHandler = async (req, res) => {
    try {
      await handleStreamableHttp(req, res);
    } catch (err) {
      process.stderr.write(`[MCP] mcpHandler error: ${err.message}\n`);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: { code: -32603, message: err.message || 'Internal error' },
          id: null,
        });
      }
    }
  };

  const mcpRoute = async (req, res) => {
    process.stderr.write(`[MCP] /mcp route hit: ${req.method} ${req.url}\n`);
    try {
      await mcpHandler(req, res);
    } catch (err) {
      process.stderr.write(`[MCP] /mcp handler error: ${err.message}\n`);
      if (!res.headersSent) res.status(500).json({ error: err.message });
    }
  };
  app.all('/mcp', mcpRoute);
  app.all('/mcp/', mcpRoute);

  app.post('/sse', async (req, res) => {
    process.stderr.write(`[MCP] POST /sse route hit\n`);
    await mcpHandler(req, res);
  });

  app.get('/sse', async (req, res) => {
    process.stderr.write(`[MCP] GET /sse - sessionId=${req.headers['mcp-session-id'] ? 'yes' : 'no'}\n`);
    const sessionId = req.headers['mcp-session-id'] || req.headers['Mcp-Session-Id'];
    if (sessionId && streamableTransports[sessionId]) {
      process.stderr.write('[MCP] GET /sse: forwarding to Streamable HTTP transport\n');
      return await streamableTransports[sessionId].handleRequest(req, res);
    }
    try {
      process.stderr.write('[MCP] GET /sse: creating new legacy SSE transport\n');
      const mcpServer = createMcpServer(serverToken);
      const transport = new SSEServerTransport('/message', res);
      transports[transport.sessionId] = { transport, mcpServer };
      res.on('close', () => {
        activeMcpServers.delete(mcpServer);
        delete transports[transport.sessionId];
        maybeExitOnLastSessionClosed();
      });
      await mcpServer.connect(transport);
      process.stderr.write(`[MCP] GET /sse: SSE transport ready, sessionId=${transport.sessionId}\n`);
    } catch (err) {
      process.stderr.write(`[MCP] GET /sse error: ${err.message}\n`);
      if (!res.headersSent) res.status(500).json({ error: err.message });
    }
  });

  app.post('/message', async (req, res) => {
    const sessionId = req.query.sessionId;
    if (!sessionId) {
      res.status(400).json({ error: 'Missing sessionId. Use GET /sse first, then POST to /message?sessionId=XXX from the endpoint event.' });
      return;
    }
    const entry = transports[sessionId];
    if (!entry) {
      res.status(400).json({ error: `Unknown session: ${sessionId}. Use GET /sse first to establish a session.` });
      return;
    }
    try {
      // Match webmcp-server: no parsed body — SDK reads raw body from stream
      await entry.transport.handlePostMessage(req, res);
    } catch (err) {
      process.stderr.write(`[MCP] POST /message error: ${err.message}\n`);
      if (!res.headersSent) res.status(500).json({ error: err.message });
    }
  });

  const out = options.silent ? process.stderr : process.stdout;
  if (mountOn) {
    // MCP routes are mounted on proxy — no separate server (use stderr when stdio mode to avoid corrupting MCP JSON)
    out.write(`[ProxyMCP] MCP: http://0.0.0.0:${options.proxyPort || 3000}/mcp (Streamable HTTP, use in Cursor)\n`);
    process.stderr.write(`[ProxyMCP] MCP routes registered: POST/GET /mcp, POST /mcp/\n`);
    if (DEBUG) process.stderr.write('[ProxyMCP] MCP_DEBUG=1 — verbose logging enabled\n');
  } else {
    app.listen(ssePort, '0.0.0.0', () => {
      out.write(`[ProxyMCP] MCP: http://0.0.0.0:${ssePort}/mcp (Streamable HTTP, use in Cursor)\n`);
      out.write(`[ProxyMCP] Legacy SSE: http://0.0.0.0:${ssePort}/sse\n`);
    });
  }
}

module.exports = { runMcpStdio, runMcpSse };
