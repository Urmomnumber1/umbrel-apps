FROM node:22-trixie-slim

# python3 + pip run yt-dlp (which finds the streams) and let the app update it by itself later.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-pip ca-certificates util-linux \
 && rm -rf /var/lib/apt/lists/*
ENV PIP_BREAK_SYSTEM_PACKAGES=1 PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN pip install "yt-dlp[default]"

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY VERSION ./
COPY server ./server
COPY public ./public
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

ENV NODE_ENV=production QT_DATA=/data PORT=8000 HOME=/tmp
EXPOSE 8000
CMD ["/entrypoint.sh"]
