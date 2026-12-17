#!/usr/bin/env bash
# Builds the server image locally (podman, linux/amd64) and pushes it to GHCR.
# Usage: scripts/build-image.sh 1.4.0 [--no-push]
# Image name: IMAGE from scripts/deploy.env (default: finanzbear, local only).
# Pushing needs a one-time `podman login ghcr.io` with a token that may write packages.
set -euo pipefail
version="${1:?Version, e.g. 1.4.0}"
cd "$(dirname "$0")/.."
# shellcheck source=/dev/null
[ -f scripts/deploy.env ] && source scripts/deploy.env
repo="${IMAGE:-finanzbear}"
image="${repo}:${version}"
if [ "$(git describe --tags --exact-match 2>/dev/null)" != "v${version}" ]; then
  echo "HEAD ist nicht v${version} – erst das Tag auschecken." >&2
  exit 1
fi
podman build --platform linux/amd64 -f Dockerfile \
  --label "org.opencontainers.image.source=https://github.com/NerdySoftPaw/finanzbear" \
  --label "org.opencontainers.image.version=${version}" \
  --label "org.opencontainers.image.revision=$(git rev-parse HEAD)" \
  -t "$image" .
podman image inspect "$image" --format 'Architektur: {{.Architecture}} · {{.Size}} Bytes'
if [ "${2:-}" != "--no-push" ]; then
  podman push "$image"
  echo "gepusht: $image"
  # Keep the podman VM disk from filling up: older local builds (they are on GHCR) and
  # dangling layers go; base images and the cargo/npm cache mounts stay.
  podman images --format '{{.Repository}}:{{.Tag}}' | grep "^${repo}:" | grep -v ":${version}\$" | xargs -r podman rmi -f >/dev/null 2>&1 || true
  podman image prune -f >/dev/null 2>&1 || true
fi
