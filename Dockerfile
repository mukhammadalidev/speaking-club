# TalkNest — Speaking Practice Platform
# Docker image for Fly.io, Render, Railway, etc.

FROM node:22-alpine

WORKDIR /app

# Install deps first (better caching)
COPY package*.json ./
RUN npm ci --omit=dev

# Copy source
COPY server ./server
COPY public ./public

# data/ is created at runtime (gitignored)
RUN mkdir -p /app/data

EXPOSE 3000

# Data directory persists on volume mounts
CMD ["node", "server/index.js"]
