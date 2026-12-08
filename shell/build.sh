#!/bin/sh
# Builds krnl11-sh: the iOS arm64 binary (ad-hoc linker-signed), its trust-cache module, and a Linux host
# build of the same source for tests. Needs clang + ld64.lld (LLVM 18 here). Outputs land in shell/out/.
set -eu
cd "$(dirname "$0")"
mkdir -p out
CLANG=${CLANG:-clang}; LLD=${LLD:-ld64.lld-18}
CF="-O2 -ffreestanding -fno-builtin -nostdlib -fno-stack-protector -Wall -Wno-unused-function"
$CLANG --target=arm64-apple-ios14.0 -DKSH_DARWIN $CF -c sh.c -o out/sh.o
$LLD -arch arm64 -platform_version ios 14.0 14.0 -e _main -adhoc_codesign -o out/krnl11-sh out/sh.o libSystem.tbd
python3 build_tc.py out/krnl11.tc out/krnl11-sh
$CLANG $CF -fno-pic -static -Wl,-z,noexecstack -o out/krnl11-sh-host sh.c start.S
rm -f out/sh.o
