#!/usr/bin/env bash
set -euo pipefail
ORG=Blocknance; REPO=wallet-recovery; BRANCH=main; CONTAINER=blocknance
DEST=/var/www/blocknance/recover; TOKEN_FILE=/etc/blocknance/.ghtoken
MSG="${1:-update recovery app $(date -u +%Y-%m-%dT%H:%MZ)}"
for f in index.html app.js recovery-core.js vendor/ethers.umd.min.js; do
  [ -e "$f" ] || { echo "ERROR: $f not found — run from the wallet-recovery folder."; exit 1; }
done
[ -r "$TOKEN_FILE" ] || { echo "ERROR: $TOKEN_FILE not found."; exit 1; }
TOKEN="$(sudo cat "$TOKEN_FILE" | tr -d '\r\n')"
[ -n "$TOKEN" ] || { echo "ERROR: token file is empty."; exit 1; }
echo "== 1/3  Push to GitHub Pages =="
REMOTE="https://x-access-token:${TOKEN}@github.com/${ORG}/${REPO}.git"
if [ ! -d .git ]; then git init -q; git branch -M "$BRANCH"; fi
grep -qxF '.ghtoken' .gitignore 2>/dev/null || echo '.ghtoken' >> .gitignore
git add -A
git -c user.email="dev@blocknance.com" -c user.name="Blocknance Deploy" commit -q -m "$MSG" || echo "   (nothing new to commit)"
git push -q "$REMOTE" "HEAD:$BRANCH"
echo "   pushed -> https://blocknance.github.io/${REPO}/"
echo "== 2/3  Deploy to blocknance.com/recover/ =="
sudo lxc exec "$CONTAINER" -- mkdir -p "$DEST/vendor"
for f in index.html app.js recovery-core.js README.md; do
  [ -f "$f" ] && sudo lxc file push "./$f" "$CONTAINER$DEST/$f" --uid 33 --gid 33 --mode 644
done
for f in vendor/ethers.umd.min.js vendor/tweetnacl.min.js vendor/stellar-base.min.js; do
  sudo lxc file push "./$f" "$CONTAINER$DEST/$f" --uid 33 --gid 33 --mode 644
done
echo "   deployed -> https://blocknance.com/recover/"
echo "== 3/3  Smoke test =="
curl -s -o /dev/null -w "   blocknance /recover/  HTTP %{http_code}\n" https://blocknance.com/recover/ || true
curl -s -o /dev/null -w "   github pages          HTTP %{http_code}\n" https://blocknance.github.io/${REPO}/ || true
echo "Done."
