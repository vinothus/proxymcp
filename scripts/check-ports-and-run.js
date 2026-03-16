#!/usr/bin/env node
/**
 * Check port usage and run stdio or sse to capture console errors.
 * Usage: node scripts/check-ports-and-run.js [--stdio|--sse] [--with-server]
 */

const net = require('net');
const { spawn } = require('child_process');
const path = require('path');

const PORTS = {
  '--stdio --with-server': { proxy: 3001, webmcp: 4798, sse: 3001 },
  '--sse': { proxy: 3000, webmcp: 4797, sse: 3001 },
};

function checkPort(port) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', (err) => resolve({ port, inUse: err.code === 'EADDRINUSE' }));
    s.once('listening', () => {
      s.close(() => resolve({ port, inUse: false }));
    });
    s.listen(port, '127.0.0.1');
  });
}

async function main() {
  const args = process.argv.slice(2);
  const useStdio = args.includes('--stdio');
  const useSse = args.includes('--sse');
  const withServer = args.includes('--with-server');

  let mode;
  if (useStdio && withServer) mode = '--stdio --with-server';
  else if (useSse) mode = '--sse';
  else {
    console.error('Usage: node scripts/check-ports-and-run.js --stdio --with-server  OR  node scripts/check-ports-and-run.js --sse');
    process.exit(1);
  }

  const ports = PORTS[mode];
  console.error('Port layout for', mode, ':', JSON.stringify(ports, null, 2));
  for (const [name, port] of Object.entries(ports)) {
    const r = await checkPort(port);
    if (r.inUse) console.error(`[WARN] Port ${port} (${name}) is in use`);
    else console.error(`[OK] Port ${port} (${name}) is free`);
  }

  const runArgs = [path.join(__dirname, '..', 'index.js'), ...(useStdio ? ['--stdio'] : []), ...(useSse ? ['--sse'] : []), ...(withServer ? ['--with-server'] : [])];
  console.error('Running: node', runArgs.join(' '));
  const child = spawn(process.execPath, runArgs, {
    cwd: path.join(__dirname, '..'),
    stdio: ['inherit', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => process.stdout.write(d));
  child.stderr.on('data', (d) => process.stderr.write(d));
  child.on('error', (err) => {
    console.error('[Spawn error]', err);
    process.exit(1);
  });
  child.on('exit', (code, sig) => {
    console.error('[Process exited] code=', code, 'signal=', sig);
    process.exit(code != null ? code : 1);
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
