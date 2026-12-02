# Binari Tailscale ufficiali copiati dall'immagine (niente "curl | sh" in build).
# Per massima ripetibilità fissa la versione: --build-arg TS_VERSION=v1.xx.x
ARG TS_VERSION=stable
FROM tailscale/tailscale:${TS_VERSION} AS ts

FROM node:20-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates android-tools-adb \
 && rm -rf /var/lib/apt/lists/*
COPY --from=ts /usr/local/bin/tailscaled /usr/local/bin/tailscaled
COPY --from=ts /usr/local/bin/tailscale /usr/local/bin/tailscale

# Utente non-root: se il server venisse compromesso non ha privilegi di sistema.
RUN useradd -m -u 10001 app
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server.js start.sh ./
COPY lib ./lib
RUN chmod +x start.sh && chown -R app:app /app
USER app
ENV HOME=/home/app
CMD ["/app/start.sh"]
