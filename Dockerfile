FROM node:24-bookworm-slim

# git: reset challenges to their starter state
# python3/make/g++: native fallback for better-sqlite3
RUN apt-get update \
    && apt-get install -y --no-install-recommends git python3 make g++ ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci

COPY . .
RUN chmod +x bin/mc.mjs docker/entrypoint.sh \
    && ln -sf /app/bin/mc.mjs /usr/local/bin/mc

ENTRYPOINT ["/app/docker/entrypoint.sh"]
CMD ["bash"]
