# Handoff: claude/happy-cori-8bd9d7 (2026-12-08, session 2)

Master plan: HANDOFF-V5.md. Log: build/STAGE5-LOG.md r41/r41a (read those first).

## Status
- DONE: debug-core APIs (HANDOFF-DEBUG-CORE items 1–6 on the JS engine; mmuStats + lastPcs/caps on the Wasm engine).
  verify_site 42/42 with the kernel; test_jit 55,715/0; lockstep 100M OK; unit suites green. Commit 0279ceb.
- DONE: assets re-derived in this container from Apple's IPSW (gitignored runs/, rootfs/, kernelcache/); hashes match §3/r1.
- DONE: R6(ii) — the repo-lineage frontier reproduced (MKB "tears in rain" at ~1.85G, CORE=wasm).
- DONE: r41a — real sks negotiate (op 1). Commit 4d1c7b4.
- BLOCKED here: Phase 0 R1/R2/R3/R7 need the canonical local tree (~/workspace/xnu-browser), not reachable from this container.
- NEXT: A12 refkey (op 3/4). Notes at the end of r41 in the log.

## Rebuild the assets in a fresh container (about 5 minutes)
curl the 18H17 IPSW into runs/ipsw/test.ipsw; extract kernelcache.release.iphone12b, then IM4P → lzfse → kernelcache.raw;
pull 018-61920-016.dmg out of the zip and run tools/udif_extract.py → rootfs/rootfs-18H17.img;
copy Firmware/all_flash/sep-firmware.n104.RELEASE.im4p to rootfs/sep/;
tools/author_sepimg4.py …im4p rootfs/sep/sep-firmware.img4; tools/author_volumes.py rootfs/rootfs-18H17.img rootfs/volumes.overlay;
rustup target add wasm32-unknown-unknown and build wasm/ in release. The exam: CORE=wasm node tools/sks_capture.cjs.
