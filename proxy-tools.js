/**
 * Proxy tools schema and executor for MCP.
 * Tools are executed via browser-manager against the default MCP session.
 */

const PROXY_CHANNEL = '/proxymcp';

// Only proxy-only tools (page/interaction tools are provided by WebMCP).
const PROXY_TOOLS = [
  { name: 'switch_to_headed_browser', description: 'Switch to a headed (visible) browser. The next navigation or tool use will open a visible Chrome window so the user can see and interact with the page. Use when the user asks to "show the browser", "use a visible browser", or "see the browser window".', inputSchema: { type: 'object', properties: {} } },
  { name: 'switch_to_headless_browser', description: 'Switch to a headless browser. The next navigation or tool use will run without a visible window (background mode). Use when the user asks to "run in background", "use headless", or "hide the browser".', inputSchema: { type: 'object', properties: {} } },
  { name: 'stealthproxy_load_url', description: 'On the StealthProxy UI (localhost:3001): select Profile or Clean mode, set the URL in the input, and click LOAD. Use when the user wants to load a URL inside the proxy UI (not direct navigate_to).', inputSchema: { type: 'object', properties: { url: { type: 'string', description: 'URL to load (e.g. https://www.google.com)' }, mode: { type: 'string', enum: ['profile', 'clean'], description: 'Mode: profile (headed/Chrome profile) or clean (default)' } }, required: ['url'] } },
];

function registerProxyTools(toolsRegistry) {
  for (const t of PROXY_TOOLS) {
    const toolId = `proxymcp-${t.name}`;
    toolsRegistry[toolId] = {
      channel: PROXY_CHANNEL,
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
      originalName: t.name,
    };
  }
}

module.exports = { PROXY_CHANNEL, PROXY_TOOLS, registerProxyTools };
