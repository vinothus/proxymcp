# Microsoft SSO / Windows 10 Accounts Extension

Profile mode launches Chrome **with this extension loaded** when it is present here, so Microsoft Conditional Access (SSO) can work.

**Note:** A minimal `manifest.json` stub is included for testing. Replace it with the real Windows 10 Accounts extension for SSO (see below).

## Why profile mode is not headless

Profile mode runs Chrome **with a visible window (headed)** by default. Headless Chrome does not run the Microsoft Windows Accounts extension properly, which leads to "Device state: Unregistered" / Error 53000. Headed mode allows the extension to load and communicate with Windows for device compliance.

To force headless in profile mode anyway, set: `STEALTHPROXY_HEADLESS_PROFILE=1` (SSO may still fail).

## How to add the Microsoft extension

**Option A — Copy from your Chrome profile (recommended)**

1. Install the extension in your normal Chrome: [Windows 10 Accounts (Chrome Web Store)](https://chromewebstore.google.com/detail/windows-10-accounts/ppnbnpeolgkicgegkbkbjmhlideopiji).
2. Close Chrome.
3. Copy the extension folder from:
   - `%LOCALAPPDATA%\Google\Chrome\User Data\Default\Extensions\ppnbnpeolgkicgegkbkbjmhlideopiji\<version>\`
   - Paste **the contents of the version folder** (e.g. the folder that contains `manifest.json`) into this directory so that `extensions/microsoft-sso/manifest.json` exists.

**Option B — Unpacked extension**

1. Download or clone the extension (e.g. from Chrome Web Store via a CRX extractor).
2. Place the unpacked files here so that `manifest.json` is at `extensions/microsoft-sso/manifest.json`.

After that, when you start the server and use **Profile** mode, the browser will launch with `--load-extension` pointing to this folder so the Microsoft SSO extension is loaded.
