#!/bin/sh
# Builds each workload as a flat binary loaded at DRAM_BASE (0x800000000). Needs clang + lld + llvm-objcopy.
set -e
cd "$(dirname "$0")"; mkdir -p out
for w in FIB CRC SORT MATMUL MEM VM MIX; do
  n=$(echo $w | tr A-Z a-z)
  clang --target=aarch64-none-elf -O2 -ffreestanding -fno-builtin -mgeneral-regs-only -fno-pic -D W_$w -c work.c -o out/$n.o
  clang --target=aarch64-none-elf -c crt.S -o out/crt.o
  ld.lld -T link.ld out/crt.o out/$n.o -o out/$n.elf
  llvm-objcopy -O binary out/$n.elf out/$n.bin
done
# NEON variant of matmul (auto-vectorised, uses AdvSIMD)
clang --target=aarch64-none-elf -O3 -ffreestanding -fno-builtin -fno-pic -D W_MATMUL -c work.c -o out/matmul_neon.o
ld.lld -T link.ld out/crt.o out/matmul_neon.o -o out/matmul_neon.elf
llvm-objcopy -O binary out/matmul_neon.elf out/matmul_neon.bin
ls -la out/*.bin
# Code spread over ~150 KB / 40 pages with indirect calls (page-crossing, kernel-like warm code)
clang --target=aarch64-none-elf -O2 -ffreestanding -fno-builtin -mgeneral-regs-only -fno-pic -c spread.c -o out/spread.o
ld.lld -T link.ld out/crt.o out/spread.o -o out/spread.elf
llvm-objcopy -O binary out/spread.elf out/spread.bin
