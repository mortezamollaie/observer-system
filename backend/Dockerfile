ARG IMAGE_REGISTRY=docker.io/library

FROM ghcr.io/sagernet/sing-box:v1.14.2 AS singbox

FROM ${IMAGE_REGISTRY}/python:3.12-slim

# Optional package mirrors for networks where the official sources are slow or blocked.
# DEBIAN_MIRROR replaces deb.debian.org and must serve /debian and /debian-security.
ARG PIP_INDEX_URL=https://pypi.org/simple
ARG DEBIAN_MIRROR=

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

RUN if [ -n "$DEBIAN_MIRROR" ]; then \
        sed -i -E \
            -e "s|https?://deb.debian.org/debian-security|${DEBIAN_MIRROR}/debian-security|g" \
            -e "s|https?://security.debian.org/debian-security|${DEBIAN_MIRROR}/debian-security|g" \
            -e "s|https?://deb.debian.org/debian|${DEBIAN_MIRROR}/debian|g" \
            /etc/apt/sources.list.d/debian.sources; \
    fi \
    && apt-get update \
    && apt-get install -y --no-install-recommends adduser \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=singbox /usr/local/bin/sing-box /usr/local/bin/sing-box
COPY requirements.txt .
RUN pip install --no-cache-dir --index-url "$PIP_INDEX_URL" -r requirements.txt
COPY app ./app
RUN addgroup --system --gid 10001 observer \
    && adduser --system --uid 10001 --ingroup observer observer \
    && chown -R observer:observer /app
USER 10001:10001

EXPOSE 8000
# The frontend proxy forwards the visitor address; trust it only from private networks.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips", "10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,127.0.0.1,::1,fc00::/7"]
