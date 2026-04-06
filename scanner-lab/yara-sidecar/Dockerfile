# YARA CLI on Debian — no Windows yara.exe required on the host
FROM node:20-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends yara \
  && rm -rf /var/lib/apt/lists/* \
  && yara --version

WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY server.js ./

ENV PORT=8088
ENV RULE_DIR=/rules
ENV YARA_RULE_FILES=digivault.yar

EXPOSE 8088
CMD ["node", "server.js"]
