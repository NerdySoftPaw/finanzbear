#!/usr/bin/env bash
# Builds the public finanzbear Server image for amd64 + arm64 (podman, docker format so the
# HEALTHCHECK stays) and, with --push, publishes it as :<version> and :latest on GHCR.
# Usage: scripts/release-server-image.sh 1.6.0 [--push]
# Built locally like every image of this project (no GitHub Actions minutes).
# Pushing needs a one-time `podman login ghcr.io` with a token that may write packages.
set -euo pipefail
version="${1:?Version, e.g. 1.6.0}"
cd "$(dirname "$0")/.."
repo="ghcr.io/nerdysoftpaw/finanzbear-server"
manifest="${repo}:${version}"
if [ "$(git describe --tags --exact-match 2>/dev/null)" != "v${version}" ]; then
  echo "HEAD ist nicht v${version} – erst das Tag auschecken." >&2
  exit 1
fi
podman manifest rm "$manifest" >/dev/null 2>&1 || true
podman build --format docker --platform linux/amd64,linux/arm64 --manifest "$manifest" -f Dockerfile \
  --label "org.opencontainers.image.version=${version}" \
  --label "org.opencontainers.image.revision=$(git rev-parse HEAD)" .
podman manifest inspect "$manifest" | grep '"architecture"'
if [ "${2:-}" = "--push" ]; then
  podman manifest push --all "$manifest" "docker://${repo}:${version}"
  podman manifest push --all "$manifest" "docker://${repo}:latest"
  echo "gepusht: ${repo}:${version} und :latest"
fi
