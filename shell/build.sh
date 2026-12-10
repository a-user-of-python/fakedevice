#!/bin/sh
# Builds krnl11-sh: the iOS arm64 binary (ad-hoc linker-signed), its trust-cache module, and a Linux host
# build of the same source for tests. Needs clang + ld64.lld (LLVM 18 here). Outputs land in shell/out/.
set -eu
cd "$(dirname "$0")"
mkdir -p out
CLANG=${CLANG:-clang}; LLD=${LLD:-ld64.lld-18}
CF="-Oz -fno-unwind-tables -fno-asynchronous-unwind-tables -ffreestanding -fno-builtin -nostdlib -fno-stack-protector -Wall -Wno-unused-function"
$CLANG --target=arm64-apple-ios14.0 -DKSH_DARWIN $CF -c sh.c -o out/sh.o
$LLD -arch arm64 -platform_version ios 14.0 14.0 -e _main -adhoc_codesign -no_data_const -dead_strip -x -S -no_function_starts -no_data_in_code_info -o out/krnl11-sh out/sh.o libSystem.tbd
python3 sign_ents.py out/krnl11-sh out/krnl11-sh.signed entitlements.plist && mv out/krnl11-sh.signed out/krnl11-sh && chmod +x out/krnl11-sh   # embed the iokit-user-client-class entitlement (GPU access)
# Keep the binary within 50320 bytes: tools/ksh_into_overlay.py rewrites it in place in a saved overlay.
# The trust cache also carries the launchd job cache cdhash (tools/author_launchd_cache.cjs) when it exists.
LC=../runs/launchd-cache.cdhash; if [ -f "$LC" ]; then python3 build_tc.py out/krnl11.tc out/krnl11-sh --cdhash=$LC; else python3 build_tc.py out/krnl11.tc out/krnl11-sh; fi
$CLANG $CF -fno-pic -static -Wl,-z,noexecstack -o out/krnl11-sh-host sh.c start.S
rm -f out/sh.o
