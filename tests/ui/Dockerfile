FROM mcr.microsoft.com/playwright:v1.62.1-noble

ARG GEIST_VERSION=1.8.0
ARG GEIST_SHA256=ee309b6b0762f89c3e8a799f700bee0323315ff047df3a587af978f8180daa28

RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends \
        fonts-jetbrains-mono \
        fonts-liberation \
        fonts-noto-core \
        fonts-noto-color-emoji \
        fonts-dejavu-core \
        libnss3-tools \
        curl \
        unzip \
        ca-certificates; \
    rm -rf /var/lib/apt/lists/*; \
    mkdir -p /usr/local/share/fonts/geist-mono; \
    curl -fsSL -o /tmp/geist.zip \
        "https://github.com/vercel/geist-font/releases/download/${GEIST_VERSION}/geist-font-${GEIST_VERSION}.zip"; \
    echo "${GEIST_SHA256}  /tmp/geist.zip" | sha256sum -c -; \
    unzip -j /tmp/geist.zip \
        "geist-font-${GEIST_VERSION}/fonts/GeistMono/otf/*.otf" \
        -d /usr/local/share/fonts/geist-mono; \
    rm /tmp/geist.zip; \
    fc-cache -f

WORKDIR /workspace

# Playwright ships Chromium on Linux ARM64 and Chrome for Testing on Linux AMD64.
# Both must select the enrolled certificate for the local deployment.
COPY local-mtls-policy.json /etc/chromium/policies/managed/local-mtls.json
COPY local-mtls-policy.json /etc/opt/chrome_for_testing/policies/managed/local-mtls.json

COPY package.json pnpm-lock.yaml ./
RUN corepack enable && corepack prepare pnpm@10.26.0 --activate
RUN pnpm install --frozen-lockfile

# The tests are not in the image. `task test:ui` mounts them at /workspace, so a
# change of a test needs no new image.

ENTRYPOINT ["/workspace/node_modules/.bin/playwright", "test", \
            "--config", "/workspace/playwright.config.ts"]
