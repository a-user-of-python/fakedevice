#!/bin/sh
# Only for whole-memory snapshots from before r153; later ones restore on any core build.
# port_core.sh <old.wasm> <out.wasm>: build the current core so that it can restore snapshots made by <old.wasm> (tools/port_snap.cjs). Its static data must sit at
# the same addresses: drop the panic locations from the read-only data and pad it to the old size. Valid only while Machine / CpuCtx and the statics are unchanged.
set -e
D=/tmp/port_core; rm -rf $D/src; mkdir -p $D; cp -r wasm/src $D/src; cp wasm/Cargo.toml wasm/Cargo.lock $D/ 2>/dev/null || true
b() { (cd $D && RUSTC_BOOTSTRAP=1 RUSTFLAGS="-C link-arg=--export-table -C link-arg=--growable-table -Zlocation-detail=none" cargo build -q --release --target wasm32-unknown-unknown 2>/dev/null); }
b; N=$(node tools/port_snap.cjs --pad "$1" $D/target/wasm32-unknown-unknown/release/krnl_core.wasm)
echo "#[used] static PORT_PAD: [u8; $N] = [1; $N];" >> $D/src/lib.rs; b
cp $D/target/wasm32-unknown-unknown/release/krnl_core.wasm "$2"; node tools/port_snap.cjs --check "$1" "$2"
