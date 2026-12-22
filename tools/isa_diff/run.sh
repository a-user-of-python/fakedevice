#!/bin/sh
# Compare the Wasm core with QEMU on every data-processing instruction form in the local iOS shared cache (r148). Run from the repository root.
# Needs: rootfs/dsc/dsc (local), python3 with numpy and capstone, qemu-aarch64 (qemu-user), aarch64-linux-gnu-gcc. Takes about a minute.
#   tools/isa_diff/run.sh [bad|undef]
set -e
D=/tmp/isa_diff; mkdir -p $D
[ -f $D/forms.json ] || python3 -I tools/isa_diff/forms.py
python3 -I tools/isa_diff/words.py
aarch64-linux-gnu-gcc -O1 -static -march=armv8.2-a+fp16 -o $D/ref tools/isa_diff/ref.c
qemu-aarch64 -cpu max $D/ref $D/w.bin $D/out.bin 5
node tools/isa_diff/compare.cjs "$KRNL_WASM" "${1:-bad}"
