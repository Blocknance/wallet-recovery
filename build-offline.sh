#!/usr/bin/env bash
# build-offline.sh — produce the single-file air-gapped build + checksums.
#
# Inlines the 5 referenced scripts of index.html into one self-contained
# blocknance-offline-wallet.html (no external refs, no network). The page's
# existing strict CSP (connect-src 'none') is preserved, so the browser blocks
# any network access even though the recovery flow never attempts one.
#
# Outputs:  blocknance-offline-wallet.html  and  SHA256SUMS.txt
# Run from the repo root.  No dependencies beyond python3 + sha256sum.
set -euo pipefail
cd "$(dirname "$0")"

for f in index.html app.js recovery-core.js \
         vendor/ethers.umd.min.js vendor/tweetnacl.min.js vendor/stellar-base.min.js; do
  [ -f "$f" ] || { echo "ERROR: $f not found — run from the repo root."; exit 1; }
done

python3 - <<'PYEOF'
import io, re, hashlib, os
html = io.open("index.html", encoding="utf-8").read()

def inline(m):
    src = m.group(1)
    if not os.path.isfile(src):
        raise SystemExit(f"ERROR: referenced script {src} not found")
    data = io.open(src, "rb").read().decode("utf-8")
    return f"<script>\n/* inlined: {src} */\n{data}\n</script>"

out = re.sub(r'<script src="([^"]+)"></script>', inline, html)

# Safety: no external script srcs, no leftover vendor/ refs outside the markers.
assert '<script src=' not in out, "external <script src> still present"
stripped = re.sub(r'/\* inlined:[^*]*\*/', '', out)
assert 'vendor/' not in stripped, "leftover vendor/ reference"

# Must still carry the strict CSP (connect-src 'none').
assert "connect-src 'none'" in out, "CSP connect-src 'none' missing — refusing to build"

io.open("blocknance-offline-wallet.html", "w", encoding="utf-8").write(out)
digest = hashlib.sha256(out.encode("utf-8")).hexdigest()
print(f"built blocknance-offline-wallet.html  ({len(out.encode('utf-8'))} bytes)")
print(f"sha256 {digest}")

# verify no network-capable call sits in OUR code (app.js / recovery-core.js);
# vendor libs may contain dormant fetch strings that the CSP blocks anyway.
marks = [(mm.start(), mm.group(1)) for mm in re.finditer(r'/\* inlined: ([^ ]+) \*/', out)]
def owner(pos):
    cur = "(page/app code)"
    for p, name in marks:
        if p <= pos: cur = name
        else: break
    return cur
ours = sum(1 for mm in re.finditer(r'fetch\(|XMLHttpRequest', out)
           if 'app.js' in owner(mm.start()) or 'recovery-core' in owner(mm.start())
           or 'page' in owner(mm.start()))
print(f"network calls in Blocknance code (must be 0): {ours}")
assert ours == 0, "a network call appeared in our own code"
PYEOF

echo "== writing SHA256SUMS.txt =="
sha256sum blocknance-offline-wallet.html > SHA256SUMS.txt
cat SHA256SUMS.txt
echo "Done. Attach blocknance-offline-wallet.html + SHA256SUMS.txt to the GitHub release."
