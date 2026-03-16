#!/usr/bin/env node
/**
 * Navigate to a URL without MCP — uses Puppeteer directly.
 * Usage: node scripts/navigate-to-url.js [url]
 * Default URL: https://www.google.com
 */

const puppeteer = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
puppeteer.use(StealthPlugin());

const url = process.argv[2] || 'https://www.google.com';

(async () => {
  const browser = await puppeteer.launch({
    headless: false,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-blink-features=AutomationControlled',
      '--window-size=1366,768',
    ],
  });
  const page = await browser.newPage();
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  console.error('Navigated to:', url);
  console.error('Close the browser window or press Ctrl+C to exit.');
})();
