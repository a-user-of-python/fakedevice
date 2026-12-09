#!/bin/sh
# Builds kinfo: the iOS arm64 binary (ad-hoc linker-signed), its trust-cache module, and a Linux host
# build of the same source. Mirrors shell/build.sh in the fakedevice repo. Needs clang + ld64.lld.
set -eu
cd "$(dirname "$0")"
mkdir -p out
CLANG=${CLANG:-clang}; LLD=${LLD:-ld64.lld-18}
CF="-O2 -ffreestanding -fno-builtin -nostdlib -fno-stack-protector -Wall -Wno-unused-function"
$CLANG --target=arm64-apple-ios14.0 -DKSH_DARWIN $CF -c kinfo.c -o out/kinfo.o
$LLD -arch arm64 -platform_version ios 14.0 14.0 -e _main -adhoc_codesign -o out/kinfo out/kinfo.o libSystem.tbd
python3 build_tc.py out/kinfo.tc out/kinfo
$CLANG $CF -fno-pic -static -Wl,-z,noexecstack -o out/kinfo-host kinfo.c start.S
rm -f out/kinfo.o
