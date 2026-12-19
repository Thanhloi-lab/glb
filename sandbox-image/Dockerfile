FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends bash git ripgrep python3 ca-certificates libnss3 libatk-bridge2.0-0 libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2 libpango-1.0-0 libcairo2 && rm -rf /var/lib/apt/lists/*
ENV HOME=/tmp TERM=dumb NO_COLOR=1 PAGER=cat GIT_PAGER=cat
USER 1000:1000
WORKDIR /workspace
CMD ["sleep", "infinity"]
