# Sonic Suite: the synths + tape storage, in one small image (no packages to install).
ARG BASE=node:22-alpine
FROM ${BASE}
WORKDIR /app
COPY sonic_server/server.js sonic_server/keys.js sonic_server/package.json sonic_server/cards.json ./
COPY sonic_suite ./public
# Starts as root to take ownership of the volume, then drops to the "node" user.
ENV NODE_ENV=production PORT=8080 PUBLIC_DIR=/app/public DATA_DIR=/data RUN_AS=node
EXPOSE 8080
CMD ["node", "/app/server.js"]
