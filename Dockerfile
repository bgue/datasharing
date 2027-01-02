# Sonic Suite: the synths + tape storage, in one small image (no packages at run time).
# Node 24 is supported until April 2028 (Node 22 ends April 2027): the best fit for a deploy-once app.
ARG BASE=node:24-alpine

# 1. Third-party files the pages use (Tailwind CSS, fonts, three.js, QR, MediaPipe), from
#    versions pinned in sonic_server/vendor/package-lock.json, so no page loads from a CDN.
FROM ${BASE} AS vendor
WORKDIR /b
COPY sonic_server/vendor/package.json sonic_server/vendor/package-lock.json sonic_server/vendor/
RUN cd sonic_server/vendor && npm ci --ignore-scripts --no-audit --no-fund
COPY sonic_server/build-vendor.js sonic_server/
COPY sonic_suite sonic_suite
RUN node sonic_server/build-vendor.js

# 2. The server
FROM ${BASE}
WORKDIR /app
COPY sonic_server/server.js sonic_server/keys.js sonic_server/chains.js sonic_server/duo.js sonic_server/band.js sonic_server/traffic.js sonic_server/register.js sonic_server/morning.js sonic_server/shelves.js sonic_server/clips.js sonic_server/package.json sonic_server/cards.json ./
COPY --from=vendor /b/sonic_suite ./public
# Starts as root to take ownership of the volume, then drops to the "node" user.
ENV NODE_ENV=production PORT=8080 PUBLIC_DIR=/app/public DATA_DIR=/data RUN_AS=node
EXPOSE 8080
CMD ["node", "/app/server.js"]
