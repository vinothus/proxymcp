# Publish ProxyMCP to npm

## 1. Log in to npm

In a terminal (PowerShell or cmd), run:

```powershell
cd c:\Users\vipaul\webmcp_demo\proxymcp
npm login
```

Enter your **npm username**, **password**, and **email** when prompted.  
If you use 2FA, use an **OTP** when asked.

## 2. Publish

From the same folder:

```powershell
npm publish
```

If the name `proxymcp` is already taken on npm, use a scoped name in `package.json`:

```json
"name": "@your-npm-username/proxymcp"
```

Then publish with public access:

```powershell
npm publish --access public
```

## 3. After publish

- Package URL: `https://www.npmjs.com/package/proxymcp`
- Install: `npm install proxymcp` (or `npm i -g proxymcp` for global)

## 4. Later versions

```powershell
npm version patch   # 1.0.0 → 1.0.1
npm publish
```
