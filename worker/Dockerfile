# syntax=docker/dockerfile:1
# Meeting Buddy Live Co-Worker: a Linux desktop (Xvfb + fluxbox) with Chromium, LibreOffice and
# PulseAudio, viewable through noVNC on :6080, driven by the Node control server on :8790.

FROM node:22-bookworm AS build
WORKDIR /app
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN pnpm build && pnpm prune --prod

FROM node:22-bookworm AS runtime
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      tini ca-certificates procps dbus-x11 x11-utils xdotool imagemagick \
      xvfb fluxbox x11vnc novnc websockify \
      pulseaudio pulseaudio-utils \
      python3 python3-openpyxl python3-pandas \
      libreoffice-calc \
      fonts-liberation fonts-noto-core fonts-noto-color-emoji \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=build /app/node_modules ./node_modules

# Chromium version-matched to playwright-core, plus its system libraries. Before the app code, so
# code changes do not re-download the browser.
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN node node_modules/playwright-core/cli.js install --with-deps chromium \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /data/browser-profile /data/artifacts \
 && chown -R node:node /data

COPY --from=build /app/package.json ./package.json
COPY --from=build /app/dist ./dist
# Both are executable in the repo; COPY keeps the mode (no --chmod: the legacy builder lacks it).
COPY scripts ./scripts
COPY entrypoint.sh ./entrypoint.sh

ENV NODE_ENV=production \
    PORT=8790 \
    DISPLAY=:99 \
    SCREEN_GEOMETRY=1280x800x24 \
    BROWSER_PROFILE_DIR=/data/browser-profile \
    ARTIFACT_DIR=/data/artifacts \
    XDG_RUNTIME_DIR=/tmp/runtime-node

USER node
VOLUME ["/data"]
EXPOSE 8790 6080
HEALTHCHECK --interval=15s --timeout=3s --start-period=30s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:8790/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--", "/app/entrypoint.sh"]
