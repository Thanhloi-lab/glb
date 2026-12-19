ARG BASE_IMAGE=node:22-bookworm-slim
FROM ${BASE_IMAGE}

ARG INSTALL_CLOUDFLARED=1

USER root

RUN (command -v rg >/dev/null 2>&1 && command -v git >/dev/null 2>&1 && command -v python3 >/dev/null 2>&1) \
  || (apt-get update \
    && apt-get install -y --no-install-recommends \
      bash git ripgrep python3 ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*)

RUN if [ "${INSTALL_CLOUDFLARED}" = "1" ] && ! command -v cloudflared >/dev/null 2>&1; then \
    arch="$(dpkg --print-architecture)" \
    && case "${arch}" in \
      amd64|arm64) cf_arch="${arch}" ;; \
      *) echo "Unsupported architecture for cloudflared: ${arch}" >&2; exit 1 ;; \
    esac \
    && curl -fsSL "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${cf_arch}" -o /usr/local/bin/cloudflared \
    && chmod 755 /usr/local/bin/cloudflared \
    && cloudflared --version; \
  fi

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --chown=1000:1000 . .

RUN mkdir -p /workspace /app/.agents \
  && chown 1000:1000 /workspace /app /app/.agents

USER 1000:1000

ENV HOME=/tmp \
    NODE_ENV=production \
    WORKSPACE_ROOT=/workspace \
    PORT=8787 \
    GUI_PORT=8788 \
    BRIDGE_BIND_HOST=0.0.0.0 \
    GUI_BIND_HOST=0.0.0.0 \
    BRIDGE_DOCKER_DISABLED=1 \
    BRIDGE_APPROVAL_POLICY=auto \
    TUNNEL_PROVIDER=auto

EXPOSE 8787 8788

HEALTHCHECK --interval=15s --timeout=4s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "launcher.mjs"]
