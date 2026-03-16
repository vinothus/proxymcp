/**
 * cookie-store.js — JSON file-based cookie persistence
 * Saves/loads browser cookies per domain to survive server restarts.
 */

const fs = require('fs');
const path = require('path');

const COOKIE_DIR = path.join(__dirname, 'cookies');

function ensureDir() {
  if (!fs.existsSync(COOKIE_DIR)) {
    fs.mkdirSync(COOKIE_DIR, { recursive: true });
  }
}

function domainKey(cookies) {
  const domains = new Set();
  for (const c of cookies) {
    const d = (c.domain || '').replace(/^\./, '');
    if (d) domains.add(d);
  }
  return Array.from(domains).sort().join('_').replace(/[^a-z0-9_.-]/gi, '_') || 'default';
}

function saveCookies(cookies, label) {
  ensureDir();
  const key = label || domainKey(cookies);
  const filePath = path.join(COOKIE_DIR, `${key}.json`);
  fs.writeFileSync(filePath, JSON.stringify(cookies, null, 2), 'utf8');
  console.log(`[CookieStore] Saved ${cookies.length} cookies to ${key}.json`);
  return key;
}

function loadCookies(label) {
  ensureDir();
  const filePath = path.join(COOKIE_DIR, `${label}.json`);
  if (!fs.existsSync(filePath)) {
    console.log(`[CookieStore] No saved cookies for "${label}"`);
    return [];
  }
  const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  console.log(`[CookieStore] Loaded ${data.length} cookies from ${label}.json`);
  return data;
}

function listSaved() {
  ensureDir();
  const files = fs.readdirSync(COOKIE_DIR).filter(f => f.endsWith('.json'));
  return files.map(f => {
    const stat = fs.statSync(path.join(COOKIE_DIR, f));
    return {
      label: f.replace('.json', ''),
      file: f,
      size: stat.size,
      modified: stat.mtime.toISOString(),
    };
  });
}

function deleteSaved(label) {
  const filePath = path.join(COOKIE_DIR, `${label}.json`);
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
    return true;
  }
  return false;
}

module.exports = { saveCookies, loadCookies, listSaved, deleteSaved };
