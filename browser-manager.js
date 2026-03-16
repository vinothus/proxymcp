/**
 * browser-manager.js v4.2 — Dual-Mode: Clean + Profile Browser
 * Supports launching with user's Chrome profile for SSO/device compliance.
 * Uses CDP screencast to stream frames and forward input events.
 * Injects webmcputil tool functions into headless pages for MCP control.
 */

const puppeteer = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
const fs = require('fs');
const path = require('path');
const os = require('os');
puppeteer.use(StealthPlugin());

/** Log to stderr only (stdout is used by MCP stdio transport for JSON-RPC). */
function log(msg) {
  process.stderr.write(String(msg) + '\n');
}

let browser = null;
let currentMode = 'clean';
/** When true, launch in headless mode; when false, launch headed (visible window). */
let headlessPreferred = true;
const liveSessions = new Map();

const webmcpUtilCode = fs.readFileSync(path.join(__dirname, 'public', 'js', 'webmcputil.js'), 'utf8');

const INJECTION_CODE = `
window.__wmcpTools = {};
window.__wmcpToolsReady = false;

window.WebMCP = function(opts) {
  this.availableTools = new Map();
};
window.WebMCP.prototype.registerTool = function(name, desc, schema, fn) {
  window.__wmcpTools[name] = fn;
};
window.WebMCP.prototype.registerPrompt = function() {};
window.WebMCP.prototype.registerResource = function() {};

${webmcpUtilCode}

document.addEventListener('DOMContentLoaded', function() {
  setTimeout(function() {
    window.__wmcpToolsReady = true;
    console.log('[WebMCPUtil] ' + Object.keys(window.__wmcpTools).length + ' tools ready');
  }, 200);
});
`;

function getChromeProfileRoot() {
  const platform = os.platform();
  if (platform === 'win32') {
    return path.join(os.homedir(), 'AppData', 'Local', 'Google', 'Chrome', 'User Data');
  }
  if (platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'Google', 'Chrome');
  }
  const chrome = path.join(os.homedir(), '.config', 'google-chrome');
  const chromium = path.join(os.homedir(), '.config', 'chromium');
  return fs.existsSync(chrome) ? chrome : chromium;
}
const CHROME_PROFILE_ROOT = getChromeProfileRoot();

// Microsoft Windows 10 Accounts / Single Sign-On extension (for Conditional Access / SSO).
// Chrome Web Store: https://chromewebstore.google.com/detail/ppnbnpeolgkicgegkbkbjmhlideopiji
const MICROSOFT_SSO_EXTENSION_ID = 'ppnbnpeolgkicgegkbkbjmhlideopiji';

/** Path to bundled Microsoft SSO extension. Profile copy already includes user's Extensions; this is for when you add it here. */
function getMicrosoftSsoExtensionPath() {
  const bundled = path.join(__dirname, 'extensions', 'microsoft-sso');
  if (fs.existsSync(bundled) && fs.existsSync(path.join(bundled, 'manifest.json'))) {
    return path.resolve(bundled);
  }
  return null;
}

const PROFILE_DIRS_TO_COPY = [
  'Cookies', 'Login Data', 'Local Storage', 'Session Storage',
  'Extensions', 'Preferences', 'Secure Preferences', 'Web Data',
  'Network', 'IndexedDB', 'databases',
];

function getProfileTempDir() {
  return path.join(os.tmpdir(), 'stealthproxy-profile');
}

function copyProfileToTemp() {
  const src = CHROME_PROFILE_ROOT;
  const dest = getProfileTempDir();

  if (!fs.existsSync(src)) {
    throw new Error(`Chrome profile not found at ${src}`);
  }

  log('[Profile] Copying Chrome profile to temp dir...');

  fs.mkdirSync(path.join(dest, 'Default'), { recursive: true });

  const localStatePath = path.join(src, 'Local State');
  if (fs.existsSync(localStatePath)) {
    fs.copyFileSync(localStatePath, path.join(dest, 'Local State'));
  }

  for (const item of PROFILE_DIRS_TO_COPY) {
    const srcItem = path.join(src, 'Default', item);
    const destItem = path.join(dest, 'Default', item);
    if (!fs.existsSync(srcItem)) continue;

    const stat = fs.statSync(srcItem);
    if (stat.isDirectory()) {
      fs.cpSync(srcItem, destItem, { recursive: true, force: true });
    } else {
      fs.mkdirSync(path.dirname(destItem), { recursive: true });
      fs.copyFileSync(srcItem, destItem);
    }
  }

  log('[Profile] Profile copied successfully');
  return dest;
}

async function ensureBrowser(mode) {
  mode = mode || 'clean';

  if (browser && browser.connected && currentMode === mode) return browser;

  if (browser && browser.connected && currentMode !== mode) {
    log(`[Browser] Mode change: ${currentMode} -> ${mode}, relaunching...`);
    for (const [id] of liveSessions) {
      await closeSession(id);
    }
    try { await browser.close(); } catch (e) {}
    browser = null;
  }

  currentMode = mode;

  if (mode === 'profile') {
    const profileHeadless = process.env.STEALTHPROXY_HEADLESS_PROFILE === '1';
    log('[Browser] Launching Chrome in PROFILE mode (with SSO/extensions)...');
    let tempDir;
    try {
      tempDir = copyProfileToTemp();
    } catch (e) {
      log('[Profile] Failed to copy profile:', e.message);
      log('[Profile] Falling back to clean mode');
      currentMode = 'clean';
      return ensureBrowser('clean');
    }

    // Profile mode: respect headlessPreferred (from switch_to_headed/headless tools) and env.
    const profileHeadlessNow = headlessPreferred && profileHeadless;
    if (!profileHeadlessNow) {
      log('[Profile] Using headed Chrome (not headless) so Microsoft SSO/compliance extensions can run.');
    } else {
      log('[Profile] Headless profile mode (STEALTHPROXY_HEADLESS_PROFILE=1). SSO may not work.');
    }

    const launchArgs = [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-blink-features=AutomationControlled',
      '--disable-infobars',
      '--window-size=1366,768',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--lang=en-US,en',
      '--enable-features=NetworkService,NetworkServiceInProcess',
      '--disable-background-networking',
    ];

    const microsoftSsoPath = getMicrosoftSsoExtensionPath();
    if (microsoftSsoPath) {
      launchArgs.push('--load-extension=' + microsoftSsoPath.replace(/\//g, path.sep));
      log('[Profile] Loading Microsoft SSO extension from: ' + microsoftSsoPath);
    } else {
      log('[Profile] Microsoft SSO extension not found. Add it to extensions/microsoft-sso or install in Chrome. See README.');
    }

    browser = await puppeteer.launch({
      headless: profileHeadlessNow ? 'new' : false,
      userDataDir: tempDir,
      args: launchArgs,
      defaultViewport: profileHeadlessNow ? { width: 1366, height: 768 } : null,
      ignoreDefaultArgs: ['--disable-extensions'],
    });
    log('[Browser] Chrome launched (profile mode — extensions enabled, ' + (profileHeadlessNow ? 'headless' : 'headed') + ')');

  } else {
    log('[Browser] Launching Chrome in CLEAN mode (' + (headlessPreferred ? 'headless' : 'headed') + ')...');
    browser = await puppeteer.launch({
      headless: headlessPreferred ? 'new' : false,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-blink-features=AutomationControlled',
        '--disable-infobars',
        '--window-size=1366,768',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--lang=en-US,en',
        '--disable-extensions',
        '--disable-background-networking',
      ],
      defaultViewport: headlessPreferred ? { width: 1366, height: 768 } : null,
    });
    log('[Browser] Chrome launched (clean mode)');
  }

  browser.on('disconnected', () => {
    log('[Browser] Chrome disconnected');
    browser = null;
    liveSessions.clear();
  });

  return browser;
}

async function createLiveSession(sessionId, onFrame, onNavigated, mode) {
  const b = await ensureBrowser(mode);
  const page = await b.newPage();
  await page.setExtraHTTPHeaders({ 'Accept-Language': 'en-US,en;q=0.9' });

  await page.evaluateOnNewDocument(INJECTION_CODE);

  const cdp = await page.createCDPSession();

  const session = { page, cdp, streaming: false, url: null, onFrame, onNavigated, mode: mode || 'clean' };
  liveSessions.set(sessionId, session);

  cdp.on('Page.screencastFrame', async (params) => {
    try {
      await cdp.send('Page.screencastFrameAck', { sessionId: params.sessionId });
    } catch (e) {}
    if (onFrame) onFrame(params.data, params.metadata);
  });

  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) {
      session.url = frame.url();
      if (onNavigated) onNavigated(frame.url(), page.title().catch(() => ''));
    }
  });

  return session;
}

async function navigateSession(sessionId, url) {
  const session = liveSessions.get(sessionId);
  if (!session) throw new Error('No session');

  session.url = url;
  log(`[Browser] Navigating to ${url}`);

  // Restart screencast so frames keep flowing after navigation (fixes StealthProxy canvas not refreshing)
  if (session.streaming) {
    try {
      await session.cdp.send('Page.stopScreencast');
    } catch (e) {}
    session.streaming = false;
  }

  await session.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});

  if (!session.streaming) {
    await session.cdp.send('Page.startScreencast', {
      format: 'jpeg',
      quality: 75,
      maxWidth: 1366,
      maxHeight: 768,
      everyNthFrame: 1,
    });
    session.streaming = true;
    log('[Browser] Screencast started');
  }
}

async function forwardInput(sessionId, event) {
  const session = liveSessions.get(sessionId);
  if (!session) return;

  const cdp = session.cdp;
  try {
    switch (event.type) {
      case 'mousemove':
        await cdp.send('Input.dispatchMouseEvent', {
          type: 'mouseMoved', x: event.x, y: event.y,
        });
        break;

      case 'mousedown':
        await cdp.send('Input.dispatchMouseEvent', {
          type: 'mousePressed', x: event.x, y: event.y,
          button: event.button || 'left', clickCount: event.clickCount || 1,
        });
        break;

      case 'mouseup':
        await cdp.send('Input.dispatchMouseEvent', {
          type: 'mouseReleased', x: event.x, y: event.y,
          button: event.button || 'left', clickCount: event.clickCount || 1,
        });
        break;

      case 'click':
        await cdp.send('Input.dispatchMouseEvent', {
          type: 'mousePressed', x: event.x, y: event.y,
          button: 'left', clickCount: 1,
        });
        await cdp.send('Input.dispatchMouseEvent', {
          type: 'mouseReleased', x: event.x, y: event.y,
          button: 'left', clickCount: 1,
        });
        break;

      case 'scroll':
        await cdp.send('Input.dispatchMouseEvent', {
          type: 'mouseWheel', x: event.x, y: event.y,
          deltaX: event.deltaX || 0, deltaY: event.deltaY || 0,
        });
        break;

      case 'keydown':
        await cdp.send('Input.dispatchKeyEvent', {
          type: event.key.length === 1 ? 'keyDown' : 'rawKeyDown',
          key: event.key,
          code: event.code || '',
          text: event.key.length === 1 ? event.key : undefined,
          windowsVirtualKeyCode: event.keyCode || 0,
          nativeVirtualKeyCode: event.keyCode || 0,
        });
        break;

      case 'keyup':
        await cdp.send('Input.dispatchKeyEvent', {
          type: 'keyUp',
          key: event.key,
          code: event.code || '',
          windowsVirtualKeyCode: event.keyCode || 0,
          nativeVirtualKeyCode: event.keyCode || 0,
        });
        break;
    }
  } catch (e) {}
}

async function executeTool(sessionId, toolName, args) {
  const session = liveSessions.get(sessionId);
  if (!session) return { content: [{ type: 'text', text: 'Error: No browser session active' }] };

  try {
    const result = await session.page.evaluate((name, toolArgs) => {
      if (!window.__wmcpTools || !window.__wmcpTools[name]) {
        var available = Object.keys(window.__wmcpTools || {}).join(', ');
        return {
          content: [{ type: 'text', text: 'Error: Tool "' + name + '" not found. Ready: ' + window.__wmcpToolsReady + '. Available: ' + available }]
        };
      }
      try {
        return window.__wmcpTools[name](toolArgs || {});
      } catch (e) {
        return { content: [{ type: 'text', text: 'Tool error: ' + e.message }] };
      }
    }, toolName, args);
    return result;
  } catch (e) {
    return { content: [{ type: 'text', text: 'Evaluate error: ' + e.message }] };
  }
}

async function evaluateInSession(sessionId, code) {
  const session = liveSessions.get(sessionId);
  if (!session) return { error: 'No session' };
  try {
    const result = await session.page.evaluate(code);
    return { result: String(result) };
  } catch (e) {
    return { error: e.message };
  }
}

async function takeScreenshot(sessionId) {
  const session = liveSessions.get(sessionId);
  if (!session) return null;
  return await session.page.screenshot({ type: 'png', encoding: 'base64' });
}

function getSessionUrl(sessionId) {
  const session = liveSessions.get(sessionId);
  return session ? session.url : null;
}

/** Bring a session's page to front (so StealthProxy UI stays visible when remote tab loads). */
async function bringSessionToFront(sessionId) {
  const session = liveSessions.get(sessionId);
  if (!session) return;
  try {
    await session.page.bringToFront();
  } catch (e) {}
}

// --- Cookie persistence ---

async function getCookies(sessionId) {
  const session = liveSessions.get(sessionId);
  if (!session) return [];
  return await session.page.cookies();
}

async function setCookies(sessionId, cookies) {
  const session = liveSessions.get(sessionId);
  if (!session) return false;
  if (cookies.length === 0) return true;
  await session.page.setCookie(...cookies);
  return true;
}

async function closeSession(sessionId) {
  const session = liveSessions.get(sessionId);
  if (!session) return;
  try {
    if (session.streaming) {
      await session.cdp.send('Page.stopScreencast').catch(() => {});
    }
    await session.page.close().catch(() => {});
  } catch (e) {}
  liveSessions.delete(sessionId);
}

async function closeBrowser() {
  for (const [id] of liveSessions) {
    await closeSession(id);
  }
  if (browser) {
    try { await browser.close(); } catch (e) {}
    browser = null;
  }
}

function getCurrentMode() {
  return currentMode;
}

/** Switch to headed (visible) browser. Next launch will show a window. */
async function switchToHeaded() {
  if (headlessPreferred === false) return;
  headlessPreferred = false;
  for (const [id] of liveSessions) {
    await closeSession(id);
  }
  if (browser) {
    try {
      await browser.close();
    } catch (e) {}
    browser = null;
  }
  log('[Browser] Switched to headed (visible) mode');
}

/** Switch to headless browser. Next launch will run without a visible window. */
async function switchToHeadless() {
  if (headlessPreferred === true) return;
  headlessPreferred = true;
  for (const [id] of liveSessions) {
    await closeSession(id);
  }
  if (browser) {
    try {
      await browser.close();
    } catch (e) {}
    browser = null;
  }
  log('[Browser] Switched to headless mode');
}

function isHeadlessPreferred() {
  return headlessPreferred;
}

function hasProfileAvailable() {
  return fs.existsSync(CHROME_PROFILE_ROOT);
}

module.exports = {
  ensureBrowser,
  createLiveSession,
  navigateSession,
  forwardInput,
  executeTool,
  evaluateInSession,
  takeScreenshot,
  getSessionUrl,
  bringSessionToFront,
  getCookies,
  setCookies,
  closeSession,
  closeBrowser,
  getCurrentMode,
  hasProfileAvailable,
  switchToHeaded,
  switchToHeadless,
  isHeadlessPreferred,
};
