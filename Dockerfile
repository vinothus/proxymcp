# ProxyMCP — Node + Chromium for Puppeteer + WebMCP
FROM node:20-bookworm-slim

# Chromium and dependencies for Puppeteer (headless)
RUN apt-get update && apt-get install -y --no-install-recommends \
    chromium \
    fonts-liberation \
    libappindicator3-1 \
    libasound2 \
    libatk-bridge2.0-0 \
    libatk1.0-0 \
    libcups2 \
    libdbus-1-3 \
    libdrm2 \
    libgbm1 \
    libgtk-3-0 \
    libnspr4 \
    libnss3 \
    libx11-xcb1 \
    libxcomposite1 \
    libxdamage1 \
    libxrandr2 \
    xdg-utils \
    && rm -rf /var/lib/apt/lists/*

ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev

COPY . .

RUN mkdir -p /app/cookies && chown -R node:node /app

EXPOSE 3000 4797 3001

ENV PORT=3000
ENV WEBMCP_PORT=4797
ENV SSE_PORT=3001

USER node

# Default: proxy + WebMCP + SSE (for Cursor MCP). Use http://localhost:3001/sse
CMD ["node", "index.js", "--sse"]
