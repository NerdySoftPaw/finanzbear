#!/usr/bin/env bash
# Deploys an already pushed image through a GitOps repo (Argo CD) – with safeguards:
# only if the image exists on GHCR, and back to the previous version if the rollout fails.
# Instance settings come from scripts/deploy.env (not in git, see deploy.env.example).
# Usage: scripts/deploy.sh 1.4.0
set -euo pipefail
version="${1:?Version, e.g. 1.4.0}"
here="$(cd "$(dirname "$0")" && pwd)"
[ -f "$here/deploy.env" ] || { echo "scripts/deploy.env fehlt (Vorlage: scripts/deploy.env.example)." >&2; exit 1; }
# shellcheck source=/dev/null
source "$here/deploy.env"
: "${IMAGE:?}" "${GITOPS_DIR:?}" "${GITOPS_FILE:?}" "${NAMESPACE:?}" "${DEPLOYMENT:?}" "${ARGO_APP:?}" "${HEALTH_URL:?}"
[ -n "${KUBECONFIG:-}" ] && export KUBECONFIG
repo="${IMAGE#ghcr.io/}"
name="${IMAGE##*/}"

status=$(curl -s -o /dev/null -w "%{http_code}" -H "Authorization: Bearer $(gh auth token | base64)" \
  -H "Accept: application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json, application/vnd.docker.distribution.manifest.v2+json" \
  "https://ghcr.io/v2/${repo}/manifests/${version}")
if [ "$status" != "200" ]; then
  echo "Abbruch: ${IMAGE}:${version} gibt es auf GHCR nicht (erst scripts/build-image.sh ${version})." >&2
  exit 1
fi

cd "$GITOPS_DIR"
git pull -q
current=$(grep -oE "${name}:[0-9]+\.[0-9]+\.[0-9]+" "$GITOPS_FILE" | head -1 | cut -d: -f2)
if [ "$current" = "$version" ]; then
  echo "Läuft schon: ${version}"
  exit 0
fi

set_version() {
  sed -i '' "s/${name}:$1/${name}:$2/" "$GITOPS_FILE"
  git commit -qam "${ARGO_APP} $2"
  git push -q
  kubectl -n argocd annotate application "$ARGO_APP" argocd.argoproj.io/refresh=hard --overwrite >/dev/null
  sleep 20
}

set_version "$current" "$version"
if kubectl -n "$NAMESPACE" rollout status "deploy/$DEPLOYMENT" --timeout=240s && [ "$(curl -s -o /dev/null -w '%{http_code}' "$HEALTH_URL")" = "200" ]; then
  echo "Live: ${version}"
else
  echo "Rollout von ${version} fehlgeschlagen – zurück auf ${current}." >&2
  set_version "$version" "$current"
  kubectl -n "$NAMESPACE" rollout status "deploy/$DEPLOYMENT" --timeout=240s || true
  exit 1
fi
