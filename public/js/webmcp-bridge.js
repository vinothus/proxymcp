/**
 * webmcp-bridge.js — Bridges WebMCP tools to headless browser
 * Loaded on the main StealthProxy page (localhost:3000).
 * Registers all webmcputil tools + proxy-specific tools with the local WebMCP widget.
 * Tool calls are forwarded via WebSocket to the server, which executes them
 * in the headless Chrome page context.
 */
(function () {
  'use strict';

  var pendingCalls = {};

  function initBridge() {
    if (typeof WebMCP === 'undefined') {
      setTimeout(initBridge, 200);
      return;
    }
    if (!window._proxyWS) {
      setTimeout(initBridge, 200);
      return;
    }

    var mcp = new WebMCP({
      color: '#6366f1',
      position: 'bottom-left',
      size: '40px',
      padding: '16px',
      inactivityTimeout: 3600000
    });

    // Listen for tool results on the proxy WS
    window._proxyWS.addEventListener('message', function (e) {
      try {
        var msg = JSON.parse(e.data);
        if (msg.type === 'toolResult' && pendingCalls[msg.id]) {
          pendingCalls[msg.id](msg.result);
          delete pendingCalls[msg.id];
        }
      } catch (err) {}
    });

    function callRemoteTool(toolName, args) {
      return new Promise(function (resolve, reject) {
        var ws = window._proxyWS;
        if (!ws || ws.readyState !== WebSocket.OPEN) {
          reject(new Error('Not connected to proxy server'));
          return;
        }
        var id = 'tool-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
        pendingCalls[id] = resolve;
        setTimeout(function () {
          if (pendingCalls[id]) {
            delete pendingCalls[id];
            reject(new Error('Tool call timeout (30s)'));
          }
        }, 30000);
        ws.send(JSON.stringify({ type: 'executeTool', id: id, tool: toolName, args: args || {} }));
      });
    }

    // ── Proxy-specific tools ──

    mcp.registerTool('navigate_to',
      'Navigate the remote headless browser to a URL. Use this to load any webpage.',
      {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Full URL to navigate to (e.g. https://youtube.com)' }
        },
        required: ['url']
      },
      function (args) { return callRemoteTool('navigate_to', args); }
    );

    mcp.registerTool('get_current_url',
      'Get the current URL of the page loaded in the remote browser.',
      { type: 'object', properties: {} },
      function () { return callRemoteTool('get_current_url', {}); }
    );

    mcp.registerTool('take_screenshot',
      'Take a PNG screenshot of the current page in the remote browser.',
      { type: 'object', properties: {} },
      function () { return callRemoteTool('take_screenshot', {}); }
    );

    // ── Page Reading tools (from webmcputil) ──

    mcp.registerTool('get_page_info',
      'Get page metadata: title, URL, meta description, language, favicon, and all meta tags.',
      { type: 'object', properties: {} },
      function () { return callRemoteTool('get_page_info', {}); }
    );

    mcp.registerTool('get_page_text',
      'Get all visible text content from the page. Optionally filter by CSS selector and limit length.',
      {
        type: 'object',
        properties: {
          selector: { type: 'string', description: 'CSS selector to scope text extraction (default: entire page)' },
          maxLength: { type: 'number', description: 'Maximum character count to return (default: 8000)' }
        }
      },
      function (args) { return callRemoteTool('get_page_text', args); }
    );

    mcp.registerTool('get_page_structure',
      'Get semantic page structure: headings hierarchy, landmark elements, and element counts.',
      { type: 'object', properties: {} },
      function () { return callRemoteTool('get_page_structure', {}); }
    );

    // ── Form tools ──

    mcp.registerTool('list_forms',
      'List all forms on the page with their fields, types, current values, and selectors.',
      { type: 'object', properties: {} },
      function () { return callRemoteTool('list_forms', {}); }
    );

    mcp.registerTool('submit_form',
      'Fill fields in a form and optionally submit it. Use list_forms first to discover form IDs and field names.',
      {
        type: 'object',
        properties: {
          formId: { type: 'string', description: 'Form id, name, index (0-based), or CSS selector' },
          fields: { type: 'object', description: 'Object mapping field names to values' },
          submit: { type: 'boolean', description: 'Whether to click the submit button after filling (default: true)' }
        },
        required: ['formId']
      },
      function (args) { return callRemoteTool('submit_form', args); }
    );

    mcp.registerTool('fill_field',
      'Set the value of a single form field by CSS selector or name.',
      {
        type: 'object',
        properties: {
          selector: { type: 'string', description: 'CSS selector for the field' },
          name: { type: 'string', description: 'Field name attribute (used if selector not provided)' },
          value: { type: 'string', description: 'Value to set' }
        },
        required: ['value']
      },
      function (args) { return callRemoteTool('fill_field', args); }
    );

    mcp.registerTool('get_form_state',
      'Read current values of all fields in a specific form.',
      {
        type: 'object',
        properties: {
          formId: { type: 'string', description: 'Form id, name, index (0-based), or CSS selector' }
        },
        required: ['formId']
      },
      function (args) { return callRemoteTool('get_form_state', args); }
    );

    // ── Element Interaction tools ──

    mcp.registerTool('list_input_elements',
      'List all fillable inputs: input (text, email, password, etc.), textarea, select. Use to find selector/name for fill_field.',
      { type: 'object', properties: {} },
      function () { return callRemoteTool('list_input_elements', {}); }
    );

    mcp.registerTool('list_interactive_elements',
      'List all clickable elements on the page: buttons, links, tabs, and elements with onclick handlers. Does not include text/email inputs (use list_input_elements for those).',
      { type: 'object', properties: {} },
      function () { return callRemoteTool('list_interactive_elements', {}); }
    );

    mcp.registerTool('click_element',
      'Click a button, link, or any element by CSS selector or visible text.',
      {
        type: 'object',
        properties: {
          selector: { type: 'string', description: 'CSS selector of the element to click' },
          text: { type: 'string', description: 'Visible text of the element to click (partial match)' }
        }
      },
      function (args) { return callRemoteTool('click_element', args); }
    );

    mcp.registerTool('read_element',
      'Read the text content or a specific attribute of any element by CSS selector.',
      {
        type: 'object',
        properties: {
          selector: { type: 'string', description: 'CSS selector of the element to read' },
          attribute: { type: 'string', description: 'Attribute name to read instead of text content' }
        },
        required: ['selector']
      },
      function (args) { return callRemoteTool('read_element', args); }
    );

    mcp.registerTool('type_text',
      'Type text into an input or textarea character by character, firing input events.',
      {
        type: 'object',
        properties: {
          selector: { type: 'string', description: 'CSS selector of the input/textarea' },
          text: { type: 'string', description: 'Text to type' },
          clear: { type: 'boolean', description: 'Clear existing value before typing (default: false)' }
        },
        required: ['selector', 'text']
      },
      function (args) { return callRemoteTool('type_text', args); }
    );

    // ── Dialog tools ──

    mcp.registerTool('list_dialogs',
      'List all currently open dialogs, modals, and popups with their fields and buttons.',
      { type: 'object', properties: {} },
      function () { return callRemoteTool('list_dialogs', {}); }
    );

    mcp.registerTool('submit_dialog',
      'Fill fields in an open dialog/modal and click its action button.',
      {
        type: 'object',
        properties: {
          dialogSelector: { type: 'string', description: 'CSS selector for a specific dialog' },
          fields: { type: 'object', description: 'Object mapping field names to values' },
          buttonText: { type: 'string', description: 'Text of the button to click' }
        }
      },
      function (args) { return callRemoteTool('submit_dialog', args); }
    );

    mcp.registerTool('close_dialog',
      'Close or dismiss an open dialog/modal.',
      {
        type: 'object',
        properties: {
          dialogSelector: { type: 'string', description: 'CSS selector for a specific dialog' }
        }
      },
      function (args) { return callRemoteTool('close_dialog', args); }
    );

    mcp.registerTool('scroll_page',
      'Scroll the page or a scrollable element (direction: down, up, top, bottom; optional amount and selector).',
      {
        type: 'object',
        properties: {
          direction: { type: 'string', description: 'down, up, top, or bottom' },
          amount: { type: 'number', description: 'Pixels for down/up (default 400)' },
          selector: { type: 'string', description: 'Optional scrollable element selector' }
        }
      },
      function (args) { return callRemoteTool('scroll_page', args); }
    );

    mcp.registerTool('wait_ms',
      'Wait for milliseconds (100–10000). Use before list_* or click on slow/SPA pages.',
      { type: 'object', properties: { ms: { type: 'number', description: 'Milliseconds to wait' } } },
      function (args) { return callRemoteTool('wait_ms', args); }
    );

    mcp.registerTool('hover_element',
      'Hover over an element to open dropdowns or tooltips. Use selector or text.',
      {
        type: 'object',
        properties: {
          selector: { type: 'string', description: 'CSS selector' },
          text: { type: 'string', description: 'Visible text of element' }
        }
      },
      function (args) { return callRemoteTool('hover_element', args); }
    );

    mcp.registerTool('press_key',
      'Press a key (e.g. Enter, Escape, Tab) on active element or selector.',
      {
        type: 'object',
        properties: {
          key: { type: 'string', description: 'Key name: Enter, Escape, Tab, etc.' },
          selector: { type: 'string', description: 'Optional element selector' }
        },
        required: ['key']
      },
      function (args) { return callRemoteTool('press_key', args); }
    );

    mcp.registerTool('double_click_element',
      'Double-click an element by selector or text.',
      {
        type: 'object',
        properties: { selector: { type: 'string' }, text: { type: 'string' } }
      },
      function (args) { return callRemoteTool('double_click_element', args); }
    );

    mcp.registerTool('right_click_element',
      'Right-click an element (context menu) by selector or text.',
      {
        type: 'object',
        properties: { selector: { type: 'string' }, text: { type: 'string' } }
      },
      function (args) { return callRemoteTool('right_click_element', args); }
    );

    window._webmcpBridge = { mcp: mcp, callRemoteTool: callRemoteTool };
    console.log('[WebMCP Bridge] Initialized — 24 tools registered (21 page tools + 3 proxy tools)');

    // Auto-connect to WebMCP with token from same-origin /api/token (StealthProxy page)
    fetch('/api/token')
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (data.token && data.webmcpUrl) {
          var server = data.webmcpUrl.replace(/^wss?:\/\//, '').replace(/\/mcp.*$/, '');
          var conn = { server: server, token: data.token };
          mcp.connect(btoa(JSON.stringify(conn)));
          console.log('[WebMCP Bridge] Auto-connecting to WebMCP...');
        }
      })
      .catch(function (err) { console.warn('[WebMCP Bridge] Auto-connect skipped:', err.message); });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initBridge);
  } else {
    initBridge();
  }
})();
