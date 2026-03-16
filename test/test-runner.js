#!/usr/bin/env node
/**
 * ProxyMCP test runner: local, Docker, SSE, profile, extension.
 * Run: node test/test-runner.js [--local] [--docker] [--sse] [--all]
 */

const http = require('http');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const PROXY_PORT = 13020;
const WEBMCP_PORT = 13021;
const SSE_PORT = 13022;

let serverProcess = null;
let results = { passed: 0, failed: 0, skipped: 0 };

function log(msg, type = 'info') {
  const prefix = type === 'ok' ? '  ✓' : type === 'fail' ? '  ✗' : type === 'skip' ? '  ○' : '  ';
  console.log(prefix, msg);
}

function httpGet(url, { abortAfterHeaders = false } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      if (abortAfterHeaders) {
        req.destroy();
        resolve({ status: res.statusCode, data: '' });
        return;
      }
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode, data }));
    });
    req.on('error', reject);
    req.setTimeout(abortAfterHeaders ? 3000 : 5000, () => {
      req.destroy();
      reject(new Error('Timeout'));
    });
  });
}

function httpPost(url, body, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const opts = {
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json, text/event-stream',
        ...extraHeaders,
      },
    };
    const req = http.request(opts, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode, data, headers: res.headers }));
    });
    req.on('error', reject);
    req.setTimeout(10000, () => {
      req.destroy();
      reject(new Error('Timeout'));
    });
    req.write(JSON.stringify(body));
    req.end();
  });
}

function startServer(args = []) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, PORT: PROXY_PORT, WEBMCP_PORT, SSE_PORT };
    serverProcess = spawn('node', ['index.js', ...args], {
      cwd: path.join(__dirname, '..'),
      env: { ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    serverProcess.stdout?.on('data', (d) => (out += d.toString()));
    serverProcess.stderr?.on('data', (d) => (out += d.toString()));
    const done = () => {
      if (serverProcess) {
        serverProcess.kill('SIGTERM');
        serverProcess = null;
      }
      resolve();
    };
    const t = setTimeout(() => {
      if (out.includes('ProxyMCP') || out.includes('WebMCP')) resolve();
    }, 4000);
    serverProcess.on('error', (e) => {
      clearTimeout(t);
      reject(e);
    });
    serverProcess.on('exit', (code) => {
      clearTimeout(t);
      if (code !== 0 && code !== null) reject(new Error(`Exit ${code}`));
    });
    setTimeout(() => resolve(), 3000);
  });
}

function stopServer() {
  if (serverProcess) {
    serverProcess.kill('SIGTERM');
    serverProcess = null;
  }
}

async function testLocal() {
  console.log('\n--- Local: Proxy + WebMCP ---');
  try {
    await startServer([]);
    const r = await httpGet(`http://localhost:${PROXY_PORT}/`);
    if (r.status === 200 && r.data.includes('StealthProxy') || r.data.includes('html')) {
      log('Proxy UI responds', 'ok');
      results.passed++;
    } else {
      log(`Proxy UI: status=${r.status}`, 'fail');
      results.failed++;
    }
  } catch (e) {
    log(`Local proxy: ${e.message}`, 'fail');
    results.failed++;
  }
  stopServer();
}

async function testProfileAvailability() {
  console.log('\n--- Profile mode availability ---');
  const bm = require('../browser-manager.js');
  const has = bm.hasProfileAvailable();
  if (has) {
    log('Chrome profile found (profile mode available)', 'ok');
    results.passed++;
  } else {
    log('No Chrome profile (profile mode will fallback to clean)', 'skip');
    results.skipped++;
  }
}

async function testExtensionPath() {
  console.log('\n--- Extension installs to browser ---');
  const extPath = path.join(__dirname, '..', 'extensions', 'microsoft-sso');
  const manifestPath = path.join(extPath, 'manifest.json');
  if (fs.existsSync(manifestPath)) {
    log('Extension manifest found (loaded via --load-extension in profile mode)', 'ok');
    results.passed++;
  } else {
    log('Extension not installed (add manifest.json to extensions/microsoft-sso/)', 'skip');
    results.skipped++;
  }
}

async function testDocker() {
  console.log('\n--- Docker build & run ---');
  const cwd = path.join(__dirname, '..');
  const containerName = 'proxymcp-test-' + Date.now();
  const dockerProxyPort = 3030;
  try {
    spawn('docker', ['rm', '-f', containerName], { stdio: 'ignore' });
    const build = spawn('docker', ['build', '-t', 'proxymcp-test', '.'], { cwd, stdio: 'pipe' });
    await new Promise((res, rej) => {
      build.on('exit', (c) => (c === 0 ? res() : rej(new Error(`Build exit ${c}`))));
    });
    log('Docker build OK', 'ok');
    results.passed++;

    const run = spawn('docker', [
      'run', '--rm', '-d',
      '-p', `${dockerProxyPort}:3000`,
      '-p', '4800:4797',
      '--name', containerName,
      'proxymcp-test',
    ], { cwd, stdio: 'pipe' });
    await new Promise((res, rej) => {
      run.on('exit', (c) => (c === 0 ? res() : rej(new Error(`Run exit ${c}`))));
    });

    await new Promise((r) => setTimeout(r, 5000));
    const r = await httpGet(`http://localhost:${dockerProxyPort}/`);
    if (r.status === 200) {
      log('Docker container: Proxy UI responds', 'ok');
      results.passed++;
    } else {
      log(`Docker proxy: status=${r.status}`, 'fail');
      results.failed++;
    }

    spawn('docker', ['stop', containerName], { stdio: 'ignore' });
  } catch (e) {
    log(`Docker: ${e.message}`, 'fail');
    results.failed++;
    spawn('docker', ['rm', '-f', containerName], { stdio: 'ignore' });
  }
}

async function main() {
  const args = process.argv.slice(2);
  const doAll = args.includes('--all') || args.length === 0;
  const doLocal = doAll || args.includes('--local');
  const doDocker = doAll || args.includes('--docker');
  const doSse = doAll || args.includes('--sse');

  console.log('ProxyMCP Test Runner');
  console.log('===================');

  if (doLocal) await testLocal();
  if (doSse) {
    console.log('\n--- SSE + Streamable HTTP transport ---');
    try {
      await startServer(['--sse']);
      await new Promise((r) => setTimeout(r, 3000));
      const mcpBase = `http://localhost:${PROXY_PORT}`;
      const r1 = await httpGet(`${mcpBase}/sse`, { abortAfterHeaders: true });
      if (r1.status === 200) {
        log('SSE endpoint responds', 'ok');
        results.passed++;
      } else {
        log(`SSE: status=${r1.status}`, 'fail');
        results.failed++;
      }
      const initBody = {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'test', version: '1.0' },
        },
      };
      const r2 = await httpPost(`${mcpBase}/mcp`, initBody);
      const sessionId = r2.headers && (r2.headers['mcp-session-id'] || r2.headers['Mcp-Session-Id']);
      if (r2.status === 200) {
        let parsed;
        try {
          parsed = JSON.parse(r2.data);
        } catch (_) {
          const dataLine = r2.data.split(/\r?\n/).find((l) => l.startsWith('data:'));
          parsed = dataLine ? JSON.parse(dataLine.slice(5).trim()) : null;
        }
        if (parsed && parsed.result && parsed.result.serverInfo) {
          log('Streamable HTTP /mcp (Cursor MCP): initialize OK', 'ok');
          results.passed++;
        } else {
          log('Streamable HTTP /mcp: unexpected response', 'fail');
          results.failed++;
        }
      } else {
        log(`Streamable HTTP /mcp: status=${r2.status}`, 'fail');
        results.failed++;
      }
      // Verify list_tools returns result as object (not array) - fixes Cursor invalid_union
      if (sessionId && r2.status === 200) {
        const listToolsBody = { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} };
        const r3 = await httpPost(`${mcpBase}/mcp`, listToolsBody, {
          'mcp-session-id': sessionId,
        });
        if (r3.status === 200) {
          let parsed3;
          try {
            parsed3 = typeof r3.data === 'string' ? JSON.parse(r3.data) : r3.data;
          } catch (_) {
            parsed3 = null;
          }
          const result = parsed3 && parsed3.result;
          const isObject = result && typeof result === 'object' && !Array.isArray(result);
          const hasTools = isObject && Array.isArray(result.tools);
          if (isObject && hasTools) {
            log('tools/list response shape OK (result is object with tools)', 'ok');
            results.passed++;
          } else {
            log(`tools/list: result must be object with tools (got ${Array.isArray(result) ? 'array' : typeof result})`, 'fail');
            results.failed++;
          }
        }
      }
    } catch (e) {
      log(`SSE/MCP: ${e.message || e}`, 'fail');
      results.failed++;
    }
    stopServer();
  }
  await testProfileAvailability();
  await testExtensionPath();
  if (doDocker) await testDocker();

  console.log('\n--- Summary ---');
  console.log(`  Passed: ${results.passed}, Failed: ${results.failed}, Skipped: ${results.skipped}`);
  process.exit(results.failed > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
