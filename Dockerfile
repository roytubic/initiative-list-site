
# --------- Build frontend ---------
FROM node:22-bookworm-slim AS build-frontend

WORKDIR /app/frontend

COPY frontend/package*.json ./
RUN npm install

COPY frontend ./
RUN npm run build


# --------- Install backend deps (prod only) ---------
FROM node:22-bookworm-slim AS backend-deps

RUN rm -rf /var/lib/apt/lists/* \
    && apt-get clean \
    && apt-get update -o APT::Update::Error-Mode=any \
    && apt-get install -y --no-install-recommends \
        python3 \
        make \
        g++ \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app/backend

COPY backend/package*.json ./
RUN npm install --omit=dev


# --------- Final image ---------
FROM node:22-bookworm-slim AS runtime

WORKDIR /app

# Copy backend code and dependencies
COPY backend ./backend
COPY --from=backend-deps /app/backend/node_modules ./backend/node_modules

# Copy built frontend and public assets
RUN mkdir -p /app/public /app/frontend/build
COPY --from=build-frontend /app/frontend/build/ /app/frontend/build/
COPY frontend/public/ ./public/

# Runtime environment
ENV NODE_ENV=production \
    PORT=3000 \
    DB_PATH=/data/catalog.db

# Run from backend directory
WORKDIR /app/backend

# Make startup script executable
RUN chmod +x /app/backend/start.sh

EXPOSE 3000

# Start application
CMD ["bash", "-lc", "./start.sh"]
