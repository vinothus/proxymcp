#!/usr/bin/env node
/**
 * Proxy E2E test: navigate to youtube.com, take screenshot via MCP tools.
 * Requires server running (npm start or docker).
 * For Docker: WEBMCP_SERVER_TOKEN=proxymcp-docker-token
 */

const WebSocket = require('ws');

const WEBMCP_PORT = parseInt(process.env.WEBMCP_PORT || '4797', 10);
const TOKEN = process.env.WEBMCP_SERVER_TOKEN || process.env.WEBMCP_TOKEN || '';

async function runProxyTest() {
  console.log('ProxyMCP E2E: navigate youtube.com + screenshot\n');

  if (!TOKEN) {
    console.error('Set WEBMCP_SERVER_TOKEN (Docker uses proxymcp-docker-token)');
    process.exit(1);
  }

  const wsUrl = `ws://localhost:${WEBMCP_PORT}/mcp?token=${TOKEN}`;
  console.log('Connecting to WebMCP...');

  const wsClient = new WebSocket(wsUrl);
  const pending = new Map();
  let reqId = 1;

  await new Promise((resolve, reject) => {
    wsClient.on('open', resolve);
    wsClient.on('error', reject);
    setTimeout(() => reject(new Error('WebSocket timeout')), 10000);
  });

  function send(type, extra = {}) {
    return new Promise((resolve, reject) => {
      const id = String(reqId++);
      pending.set(id, { resolve, reject });
      wsClient.send(JSON.stringify({ id, type, ...extra }));
      setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject(new Error(`${type} timeout`));
        }
      }, 15000);
    });
  }

  wsClient.on('message', (raw) => {
    const data = JSON.parse(raw.toString());
    if (data.id && pending.has(data.id)) {
      const { resolve } = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) resolve({ error: data.error });
      else resolve(data);
    }
  });

  console.log('1. Listing tools...');
  const listRes = await send('listTools');
  const tools = listRes.tools || [];
  console.log(`   Found ${tools.length} tools`);
  const navTool = tools.find((t) => t.name && t.name.includes('navigate_to'));
  const shotTool = tools.find((t) => t.name && t.name.includes('take_screenshot'));
  if (!navTool || !shotTool) {
    console.error('   Missing navigate_to or take_screenshot');
    process.exit(1);
  }

  console.log('2. Navigating to https://www.youtube.com...');
  const navRes = await send('callTool', {
    tool: navTool.name,
    arguments: { url: 'https://www.youtube.com' },
  });
  if (navRes.error) {
    console.error('   Navigate error:', navRes.error);
    process.exit(1);
  }
  console.log('   OK');

  await new Promise((r) => setTimeout(r, 3000));

  console.log('3. Taking screenshot...');
  const shotRes = await send('callTool', {
    tool: shotTool.name,
    arguments: {},
  });
  if (shotRes.error) {
    console.error('   Screenshot error:', shotRes.error);
    process.exit(1);
  }
  const content = shotRes.result?.content || [];
  const img = content.find((c) => c.type === 'image');
  if (img && img.data) {
    const fs = require('fs');
    const out = require('path').join(__dirname, '..', 'test-screenshot.png');
    fs.writeFileSync(out, Buffer.from(img.data, 'base64'));
    console.log(`   Saved to ${out}`);
  } else {
    console.log('   Screenshot taken (no image in response)');
  }

  wsClient.close();
  console.log('\nProxy E2E: PASSED');
}

runProxyTest().catch((e) => {
  console.error('FAILED:', e.message);
  process.exit(1);
});
