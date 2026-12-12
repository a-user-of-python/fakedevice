#!/usr/bin/env bash
# local_gpu_run.sh <IPSW>: one run, on your own machine, from Apple's IPSW to the r129 GPU-completion probe.
#   <IPSW> is iPhone12,1_14.8_18H17_Restore.ipsw (the iPhone 11, iOS 14.8). Already placed assets are reused, so a re-run
#   with no argument picks up where the last one stopped.
# What it does, in order (HANDOFF-V7 Appendix A): place the IPSW's four boot files -> build the Wasm core -> author the SEP
# image, overlays, keybag and trust cache -> boot to the krnl11# shell -> run `gputest clear` to "gt: commit" ->
# tools/gfx_injsub.cjs (a baseline, then each GPU status bit/sub-status mask) -> runs/local/REPORT.txt.
# Needs: node >= 18, python3 (a venv is made in runs/venv with pyimg4, lzfse, cryptography), Rust with the
# wasm32-unknown-unknown target, ~25 GB free disk. macOS or Linux (on Windows, use WSL).
# Send back runs/local/REPORT.txt only. Everything else under runs/ and rootfs/ holds Apple's code: keep it local.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$PWD
OUT=runs/local; mkdir -p "$OUT" runs/agx runs/ckpt
LOG=$OUT/full.log; REP=$OUT/REPORT.txt; : > "$REP"
exec > >(tee -a "$LOG") 2>&1
note() { echo "$*"; echo "$*" | sed "s#$ROOT#.#g; s#$HOME#~#g" >> "$REP"; }
step() { note ""; note "== $* ($(date '+%H:%M:%S'))"; }
fail() { note "FAILED: $*"; note "(full log: runs/local/full.log)"; exit 1; }

step "environment"
note "commit $(git rev-parse --short HEAD) on $(git rev-parse --abbrev-ref HEAD); local changes: $(git status --porcelain | grep -v '^??' | wc -l | tr -d ' ')"
note "os $(uname -sm); node $(node --version 2>/dev/null || echo MISSING); python $(python3 --version 2>&1); cargo $(cargo --version 2>/dev/null || echo MISSING)"
NODEMAJ=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
[ "$NODEMAJ" -ge 18 ] || fail "node 18 or newer is needed"
command -v cargo >/dev/null || fail "Rust is needed (https://rustup.rs), then: rustup target add wasm32-unknown-unknown"

step "python venv"
[ -x runs/venv/bin/python ] || python3 -m venv runs/venv || fail "python3 -m venv failed (on Debian/Ubuntu: sudo apt install python3-venv)"
PY="runs/venv/bin/python -I"
$PY -c 'import pyimg4, lzfse, cryptography' 2>/dev/null || runs/venv/bin/python -m pip install -q pyimg4 lzfse cryptography
$PY -c 'import pyimg4, lzfse, cryptography' || fail "pip could not install pyimg4 lzfse cryptography into runs/venv"
note "venv ok"

step "assets"
need=0; for f in kernelcache/kernelcache.raw runs/agx/armfw_g12p.bin rootfs/sep/sep-firmware.n104.RELEASE.im4p rootfs/rootfs-18H17.img; do [ -s "$f" ] || need=1; done
if [ $need = 1 ]; then
  [ -n "${1:-}" ] || fail "assets missing; pass the IPSW path: tools/local_gpu_run.sh /path/to/iPhone12,1_14.8_18H17_Restore.ipsw"
  $PY tools/place_assets.py "$1"
fi
$PY - <<'EOF' | while IFS= read -r l; do note "$l"; done
import hashlib, os
def sha(p):
    h = hashlib.sha256()
    with open(p, 'rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''): h.update(b)
    return h.hexdigest()
k = sha('kernelcache/kernelcache.raw')
print('kernelcache', os.path.getsize('kernelcache/kernelcache.raw'), 'B', 'sha OK' if k.startswith('2bf684f41f79bd30') else 'SHA MISMATCH ' + k[:16])
print('gpu firmware', os.path.getsize('runs/agx/armfw_g12p.bin'), 'B (expect 776480)')
print('sep im4p', os.path.getsize('rootfs/sep/sep-firmware.n104.RELEASE.im4p'), 'B (expect 8160622)')
with open('rootfs/rootfs-18H17.img', 'rb') as f: b = f.read(36)
print('rootfs', os.path.getsize('rootfs/rootfs-18H17.img'), 'B (expect 8483758080), block 0', 'NXSB ok' if b[32:36] == b'NXSB' else 'NOT APFS')
EOF
grep -q "sha OK" "$REP" || fail "kernelcache is not the 18H17 one"
grep -q "NXSB ok" "$REP" || fail "rootfs image is not an APFS container"

step "wasm core"
(cd wasm && cargo build --release --target wasm32-unknown-unknown) || fail "wasm build (try: rustup target add wasm32-unknown-unknown)"
note "wasm $(wc -c < wasm/target/wasm32-unknown-unknown/release/krnl_core.wasm | tr -d ' ') B"

step "SEP image, overlays, keybag, trust cache (Appendix A steps 0, a-i)"
IMG=rootfs/rootfs-18H17.img; SH=shell/out/krnl11-sh
$PY tools/author_sepimg4.py rootfs/sep/sep-firmware.n104.RELEASE.im4p rootfs/sep/sep-firmware.img4 | tail -1 | while IFS= read -r l; do note "sep img4: $l"; done
$PY tools/author_volumes.py $IMG rootfs/volumes-ksh.overlay --krnl11-sh $SH | grep 'overlay blocks' | while IFS= read -r l; do note "ksh $l"; done
$PY tools/author_effaceable.py rootfs/volumes-ksh.overlay --bag1-key-out runs/bag1.key > /dev/null
node tools/author_launchd_cache.cjs $IMG rootfs/volumes-ksh.overlay runs/launchd-cache.cdhash > /dev/null
$PY tools/author_keybag.py runs/bag1.key --model runs/systembag.kb > /dev/null
$PY tools/author_volumes.py $IMG rootfs/volumes-kb.overlay --krnl11-sh $SH --systembag runs/systembag.kb | grep 'overlay blocks' | while IFS= read -r l; do note "kb $l"; done
$PY tools/author_effaceable.py rootfs/volumes-kb.overlay --bag1-key-out runs/bag1.key > /dev/null
node tools/author_launchd_cache.cjs $IMG rootfs/volumes-kb.overlay runs/launchd-cache-kb.cdhash > /dev/null
note "launchd-cache cdhash ksh $(cat runs/launchd-cache.cdhash) kb $(cat runs/launchd-cache-kb.cdhash) (expect both f58dffb1c9fb34458172993315c4589c8f097207)"
(cd shell && ../runs/venv/bin/python -I build_tc.py out/krnl11.tc out/krnl11-sh --cdhash=../runs/launchd-cache.cdhash) | tail -1 | while IFS= read -r l; do note "trust cache: $l"; done
(cd build && node packcheck.mjs) | tail -1 | while IFS= read -r l; do note "packcheck: $l"; done
# The committed shell (shell/out/krnl11-sh) already carries gputest, so the kb overlay is the kbgpu overlay (steps j-l not needed).

export OVERLAY=$ROOT/rootfs/volumes-kb.overlay EXTRA_TC=$ROOT/shell/out/krnl11.tc GFX_MBOX=1 CORE=wasm
step "boot to the krnl11# shell (Wasm core, kb overlay, GFX_MBOX=1; about 4e9 instructions)"
T0=$(date +%s)
if [ -s runs/ckpt/local.shell.snap ]; then note "reusing runs/ckpt/local.shell.snap"; else
  node tools/checkpoints.cjs runs/ckpt/local 5e8 6e9 | tee "$OUT/boot.txt"
fi
[ -f "$OUT/boot.txt" ] && grep -E "shell at|PANIC|^end" "$OUT/boot.txt" | while IFS= read -r l; do note "boot: $l"; done
grep -h "gfx coproc: firmware" "$LOG" runs/ckpt/local.uart.txt 2>/dev/null | head -1 | cut -c1-80 | while IFS= read -r l; do note "boot: $l"; done
note "boot took $(( $(date +%s) - T0 )) s"
[ -s runs/ckpt/local.shell.snap ] || { note "uart tail:"; tail -c 1500 runs/ckpt/local.uart.txt >> "$REP" 2>/dev/null; fail "no shell prompt"; }

step "gputest clear, up to gt: commit"
T0=$(date +%s)
node tools/gfx_precommit.cjs runs/ckpt/local.shell.snap "$OUT/pre_commit.snap" | tee "$OUT/precommit.txt"
cat "$OUT/precommit.txt" >> "$REP"
note "precommit took $(( $(date +%s) - T0 )) s"
[ -s "$OUT/pre_commit.snap" ] || fail "gputest never reached gt: commit"

step "GPU completion probe: baseline, then each status bit x sub-status mask (tools/gfx_injsub.cjs, +${ATDELTA:-3e8}, APRUN ${APRUN:-2e8})"
T0=$(date +%s)
node tools/gfx_injsub.cjs "$OUT/pre_commit.snap" "+${ATDELTA:-3e8}" | tee "$OUT/injsub.txt"
cat "$OUT/injsub.txt" >> "$REP"
note "probe took $(( $(date +%s) - T0 )) s"

step "done. Send back runs/local/REPORT.txt (text, no Apple binaries)."
