#!/usr/bin/env bash
# Install an exact, green Git revision into an AV-PvH WordPress tenant.
set -euo pipefail
: "${AVPVH_DEPLOY_HOST:?Set AVPVH_DEPLOY_HOST to the SSH host}"
: "${AVPVH_DEPLOY_SITE:?Set AVPVH_DEPLOY_SITE to the site code}"
: "${AVPVH_DEPLOY_URL:?Set AVPVH_DEPLOY_URL to the WordPress home URL}"
[[ "$AVPVH_DEPLOY_SITE" =~ ^[a-z0-9-]+$ && "$AVPVH_DEPLOY_URL" =~ ^https://[a-zA-Z0-9.-]+$ ]] || exit 2
cd "$(dirname "$0")/.."
check=0
if [[ ${1:-} == --check ]]; then check=1;shift;fi
branch=${1:-main}
git check-ref-format "refs/heads/$branch"
git fetch --quiet origin "refs/heads/$branch"
commit=$(git rev-parse --verify 'FETCH_HEAD^{commit}')
repo=grmt/avpvh-comments
run=$(gh api "repos/$repo/actions/runs?head_sha=$commit&status=success&per_page=50" \
    --jq '.workflow_runs[] | select(.path == ".github/workflows/CI.yml" and .head_repository.full_name == "grmt/avpvh-comments") | .id' |head -1)
if [[ -z "$run" ]]; then echo "No successful CI run for $branch ($commit)." >&2;exit 1;fi
printf 'Git %s  CI https://github.com/%s/actions/runs/%s\n' "$commit" "$repo" "$run"
work=$(mktemp -d)
trap 'rm -f -- "$work/avpvh-comments.zip"; rmdir -- "$work"' EXIT
pkg="$work/avpvh-comments.zip"
git archive --format=zip --prefix=avpvh-comments/ -o "$pkg" "$commit"
unzip -tq "$pkg"
unzip -p "$pkg" avpvh-comments/avpvh-comments.php | grep -E '^ \* Version:'
digest=$(sha256sum "$pkg" |cut -d' ' -f1)
# The server receives only the plugin ZIP. No credentials or checkout on the web server.
remote=$(cat <<'EOT'
set -eu
work=$(mktemp -d)
pkg="$work/avpvh-comments.zip"
trap 'rm -f -- "$pkg"; rmdir -- "$work"' EXIT
cat > "$pkg"
echo "$ZIP_SHA256  $pkg" | sha256sum -c -
site_wp() { wp --user=1 --skip-plugins --skip-themes --url="$SITE_URL" "$@"; }
[ "$(site_wp option get home)" = "$SITE_URL" ] || exit 1
old=$(site_wp plugin get avpvh-comments --field=version 2>/dev/null || true)
echo "Installed version: ${old:-none}"
if [ "$CHECK_ONLY" = 1 ]; then exit 0;fi
site_wp plugin install "$pkg" --force
site_wp plugin activate avpvh-comments
site_wp plugin is-active avpvh-comments
if site_wp plugin is-active rsp-opmerkingen 2>/dev/null; then
    site_wp plugin deactivate rsp-opmerkingen
fi
site_wp plugin get avpvh-comments --fields=name,status,version
EOT
)
# Ship the fixed helper as a shell argument, leaving stdin free for the archive.
helper=$(printf '%s' "$remote"|base64 -w0)
ssh "$AVPVH_DEPLOY_HOST" "cd /opt/docker/scripts && docker compose run --rm --no-deps -T -e SITE_URL=$AVPVH_DEPLOY_URL -e ZIP_SHA256=$digest -e CHECK_ONLY=$check wpcli-$AVPVH_DEPLOY_SITE sh -c \"\$(printf '%s' '$helper' | base64 -d)\"" <"$pkg"
