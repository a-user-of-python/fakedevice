
"use strict";
/*
 * Stage-2 boot loader for FakeDevice: parses the kernelcache Mach-O,
 * loads its segments at their real physical addresses, builds the
 * boot_args structure XNU expects in X0 (layout from Apple's
 * pexpert/pexpert/arm64/boot.h, revision 2), attaches a minimal
 * Apple Device Tree (ADT), and starts the CPU at the true entry point
 * taken from LC_UNIXTHREAD.
 *
 * Address plan (t8030 / iPhone 11):
 *   DRAM base        0x800000000
 *   kernel phys base 0x800004000   (virt base 0xFFFFFFF007004000)
 *   boot_args        right after the kernel image
 *   ADT              one page after boot_args
 *
 * TRANSLATOR PACK: every machine-specific constant above lives in a data
 * pack, not in code (the user's design, 2026-11-26: the apps import the
 * kernelcache and a translator pack as two separate files). The canonical
 * pack for this machine is translator-pack-iphone11.json (see PACK.md);
 * BUILTIN_PACK below is a byte-identical copy for contexts that cannot
 * read files (the single-file web page), and packcheck.mjs proves the two
 * never drift. Every function takes an optional pack argument; the native
 * cores load the JSON directly and never see these defaults.
 */
const BUILTIN_PACK = {"aic":{"aicVersion":1,"compatible":"aic,1","deviceType":"aic","interruptCells":1,"interruptControllerValue":"master","name":"aic","phandle":4,"regOffset":"0x3B100000","regSize":"0x8000"},"armIo":{"addressCells":2,"compatible":"arm-io,t8030","deviceType":"arm-io","name":"arm-io","phandle":2,"ranges":[{"childAddress":"0x0","parentAddress":"0x200000000","size":"0x100000000"},{"childAddress":"0x600000000","parentAddress":"0x600000000","size":"0x200000000"}],"regAddress":"0x200000000","regSize":"0x100000000","sizeCells":2,"extraProps":[{"name":"usbphy-frequency","hex":"00000000"},{"name":"soc-generation","hex":"48313200"},{"name":"chip-revision","hex":"00000000"},{"name":"iommu-present","hex":""}],"regList":[["0x210f00000","0x2000"],["0x211f00000","0x2000"],["0x210050000","0x2000"],["0x210150000","0x2000"],["0x210250000","0x2000"],["0x210350000","0x2000"],["0x211050000","0x2000"],["0x211150000","0x2000"]]},"bootArgs":{"bootFlags":"0x0","commandLine":"-v debug=0xa serial=3","layout":{"bootFlags":1136,"commandLine":108,"deviceTreeLength":104,"deviceTreeP":96,"machineType":88,"memSize":24,"memSizeActual":1144,"physBase":16,"revision":0,"topOfKernelData":32,"version":2,"video":40,"virtBase":8},"machineType":0,"revision":2,"structSize":1152,"version":2},"bootLayout":{"adtOffsetFromBootArgs":"0x4000","bootArgsOffsetFromKernelTop":"0x0"},"cpus":{"addressCells":1,"deviceType":"cpu","list":[{"accImplReg":["0x21010F000","0x50000"],"clusterId":0,"clusterName":"E","compatible":"apple,thunder\u0000ARM,v8","coresightReg":["0x211000000","0x40000"],"cpuId":0,"cpmImplReg":["0x21004E400","0x10000"],"implReg":["0x210050000","0x10000"],"interrupts":[576,60,577],"l2CacheId":0,"l2CacheSize":4194304,"name":"cpu0","noAicIpiRequired":true,"reg":0,"regPrivate":"0x210010000","state":"running","uttdbgReg":["0x210040000","0x10000"],"interruptParent":4},{"accImplReg":["0x21010F000","0x50000"],"clusterId":0,"clusterName":"E","compatible":"apple,thunder\u0000ARM,v8","coresightReg":["0x211100000","0x40000"],"cpuId":1,"cpmImplReg":["0x21004E400","0x10000"],"implReg":["0x210150000","0x10000"],"interrupts":[578,63,579],"l2CacheId":0,"l2CacheSize":4194304,"name":"cpu1","noAicIpiRequired":true,"reg":1,"regPrivate":"0x210011000","state":"waiting","uttdbgReg":["0x210140000","0x10000"],"interruptParent":4},{"accImplReg":["0x21010F000","0x50000"],"clusterId":0,"clusterName":"E","compatible":"apple,thunder\u0000ARM,v8","coresightReg":["0x211200000","0x40000"],"cpuId":2,"cpmImplReg":["0x21004E400","0x10000"],"implReg":["0x210250000","0x10000"],"interrupts":[580,66,581],"l2CacheId":0,"l2CacheSize":4194304,"name":"cpu2","noAicIpiRequired":true,"reg":2,"regPrivate":"0x210021000","state":"waiting","uttdbgReg":["0x210240000","0x10000"],"interruptParent":4},{"accImplReg":["0x21010F000","0x50000"],"clusterId":0,"clusterName":"E","compatible":"apple,thunder\u0000ARM,v8","coresightReg":["0x211300000","0x40000"],"cpuId":3,"cpmImplReg":["0x21004E400","0x10000"],"implReg":["0x210350000","0x10000"],"interrupts":[582,69,583],"l2CacheId":0,"l2CacheSize":4194304,"name":"cpu3","noAicIpiRequired":true,"reg":3,"regPrivate":"0x210031000","state":"waiting","uttdbgReg":["0x210340000","0x10000"],"interruptParent":4},{"accImplReg":["0x21110F000","0x50000"],"clusterId":1,"clusterName":"P","compatible":"apple,lightning\u0000ARM,v8","coresightReg":["0x211010000","0x40000"],"cpuId":4,"cpmImplReg":["0x21104E400","0x10000"],"implReg":["0x211050000","0x10000"],"interrupts":[584,94,585],"l2CacheId":0,"l2CacheSize":8388608,"name":"cpu4","reg":256,"regPrivate":"0x211010000","state":"waiting","uttdbgReg":["0x211040000","0x10000"],"interruptParent":4},{"accImplReg":["0x21110F000","0x50000"],"clusterId":1,"clusterName":"P","compatible":"apple,lightning\u0000ARM,v8","coresightReg":["0x211110000","0x40000"],"cpuId":5,"cpmImplReg":["0x21104E400","0x10000"],"implReg":["0x211150000","0x10000"],"interrupts":[586,97,587],"l2CacheId":0,"l2CacheSize":8388608,"name":"cpu5","reg":257,"regPrivate":"0x211110000","state":"waiting","uttdbgReg":["0x211140000","0x10000"],"interruptParent":4}],"name":"cpus","sizeCells":0},"defaults":{"name":"defaults"},"options":{"name":"options"},"description":"FakeDevice translator pack: the complete machine definition for the iPhone 11 (t8030) as DATA. The emulator core (web JS today, native Swift in the apps) contains no machine constants; everything t8030-specific lives here. 64-bit addresses and sizes are hex strings; small enumerations are plain numbers. See PACK.md for the meaning of every field.","deviceTree":{"chosenNodeName":"chosen","memoryNodeName":"memory","model":"iPhone12,1","randomSeedHex":"0b30557a9fc4e90e33587da2c7ec11365b80a5caef14395e83a8cdf2173c6186abd0f51a3f6489aed3f81d42678cb1d6fb20456a8fb4d9fe23486d92b7dc0126","rootAddressCells":2,"rootCompatible":"N104AP\u0000iPhone12,1\u0000AppleARM","rootName":"/","rootSizeCells":2,"bootManifestHashHex":"5022f49f5ccfe470e9cc581e0b5c31aece4a542572a39edc9b477f49774109ca9e139c513606f54fa605ce0cbe6e246c","amfiOnlyPlatformCode":0},"chosenEnv":[{"name":"certificate-production-status","value":1},{"name":"certificate-security-mode","value":1},{"name":"effective-production-status-ap","value":1},{"name":"effective-security-mode-ap","value":1},{"name":"mix-n-match-prevention-status","value":1}],"machine":"iPhone12,1","machineName":"iPhone 11","memory":{"dramBase":"0x800000000","kernelPhysBase":"0x801004000","kernelVirtBase":"0xFFFFFFF007004000","memSize":"0x100000000","pageSize":"0x4000"},"packVersion":1,"soc":"t8030","socName":"Apple A13 Bionic","timer":{"compatible":"timer,arm","deviceType":"timer","name":"timer","phandle":5,"regOffset":"0x3B200000","regSize":"0x8000"},"uart":{"base":"0x235200000","compatible":"uart-1,samsung","interrupts":[435],"interruptParent":4,"name":"uart0","phandle":3,"registers":{"urxh":"0x24","utrstat":"0x10","utxh":"0x20"},"size":"0x1000"},"lockRegs":{"name":"lock-regs","amcc":{"name":"amcc","apertureCount":1,"apertureSize":"0x4000","planeCount":1,"planeStride":0,"aperturePhysAddr":["0x200000000"],"cacheStatus":0,"regs":[{"name":"cache-status","offset":0,"mask":0,"value":0}]},"ctrrA":{"name":"amcc-ctrr-a","pageSizeShift":14,"lowerLimit":"0x800000000","upperLimit":"0x900000000","lock":0,"enable":0,"writeDisable":0,"regs":[{"name":"lower-limit","offset":0,"mask":0},{"name":"upper-limit","offset":0,"mask":0},{"name":"lock","offset":0,"mask":0,"value":0},{"name":"enable","offset":0,"mask":0,"value":0},{"name":"write-disable","offset":0,"mask":0,"value":0}]}},"armIoMirror":[{"name":"ans","props":[{"name":"nvme-interrupt-idx","hex":"04000000"},{"name":"iop-version","hex":"01000000"},{"name":"clock-gates","hex":"80000000"},{"name":"nvme-coastguard","hex":""},{"name":"function-spi0_sclk_config","hex":"230000004f4950475900000001000100"},{"name":"power-budget-platform-modes","hex":"0001f109150016031a047e0400000000010000000000000000000000000000000100000000000000000000000000000001000000000000000000000000000000"},{"name":"AAPL,phandle","hex":"5a000000"},{"name":"iommu-parent","hex":"5c000000"},{"name":"namespaces","hex":"010000000100000000000000020000000200000000080000030000000300000020000000040000000400000002000000050000000500000002000000060000000600000001000000070000000800000000010000"},{"name":"nand-debug","hex":"0100000000000000"},{"name":"interrupt-parent","hex":"04000000","remappedFrom":26},{"name":"name","hex":"616e7300"},{"name":"s4e-bfh-params","hex":"01001c00d9804000db804000dd804000e6804200eb804600ec805080ff80000302000600a808011000000000"},{"name":"compatible","hex":"696f702c617363777261702d763200"},{"name":"interrupts","hex":"a1010000a0010000a3010000a2010000a6010000"},{"name":"clock-ids","hex":"780100007701000076010000"},{"name":"bdr-af-table","hex":"01100e00000000000000000000000000"},{"name":"auto-boot","hex":""},{"name":"role","hex":"414e533200"},{"name":"low-latency-profile","hex":"640064000100000000000000"},{"name":"device_type","hex":"616e7300"},{"name":"function-spi0_mosi_config","hex":"230000004f4950475a00000001000100"},{"name":"power-gates","hex":"80000000"},{"name":"reg","hex":"000040770000000000c0000000000000000005770000000000400000000000004400d27a0000000004000000000000000000cc7a000000000000060000000000000000790000000000800100000000000000b97a000000000080000000000000007cd47a0000000000040000000000000000d67a0000000000800000000000000000d77a000000000080000000000000"}],"children":[{"name":"iop-ans-nub","props":[{"name":"AAPL,phandle","hex":"5b000000"},{"name":"compatible","hex":"696f702d6e75622c727462756464792d763200"},{"name":"no-shutdown","hex":""},{"name":"region-base","hex":"0000000000000000"},{"name":"region-size","hex":"0000000000000000"},{"name":"name","hex":"696f702d616e732d6e756200"},{"name":"power-managed","hex":"01000000"}],"children":[]}]},{"name":"sart-ans","props":[{"name":"sart-version","hex":"01000000"},{"name":"compatible","hex":"736172742c743830333000"},{"name":"AAPL,phandle","hex":"5c000000"},{"name":"device_type","hex":"7361727400"},{"name":"name","hex":"736172742d616e7300"},{"name":"reg","hex":"0000c57a000000000080000000000000"}],"children":[]}],"iopRegions":[{"nub":"iop-ans-nub","base":"0x800000000","size":"0x1000000"}]};
const KC_VIRT_BASE = BigInt(BUILTIN_PACK.memory.kernelVirtBase);
const KC_PHYS_BASE = BigInt(BUILTIN_PACK.memory.kernelPhysBase);   // this kernelcache's expected load base: its early
                                     // page tables map VA->PA for exactly this placement
                                     // (proven 2026-11-26: the L2 descriptor output is the
                                     // same constant no matter where the image is loaded;
                                     // at 0x800004000 the post-MMU jump lands 16 MB off)
const MEM_SIZE = BigInt(BUILTIN_PACK.memory.memSize);              // 4 GiB, like the iPhone 11

function parseMachO(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = dv.getUint32(0, true);
  if (magic !== 0xFEEDFACF) throw new Error("not a 64-bit Mach-O (magic 0x" + magic.toString(16) + ")");
  const ncmds = dv.getUint32(16, true);
  const segments = [];
  let entry = null;
  let off = 32;
  for (let i = 0; i < ncmds; i++) {
    const cmd = dv.getUint32(off, true), cmdsize = dv.getUint32(off + 4, true);
    if (cmd === 0x19) {                    // LC_SEGMENT_64
      let name = "";
      for (let j = 0; j < 16; j++) {
        const c = dv.getUint8(off + 8 + j);
        if (!c) break;
        name += String.fromCharCode(c);
      }
      segments.push({
        name,
        vmaddr: dv.getBigUint64(off + 24, true),
        vmsize: dv.getBigUint64(off + 32, true),
        fileoff: dv.getBigUint64(off + 40, true),
        filesize: dv.getBigUint64(off + 48, true),
      });
    } else if (cmd === 0x5) {              // LC_UNIXTHREAD
      // ARM_THREAD_STATE64: x0..x28, fp, lr, sp, pc, cpsr — pc is register index 32
      entry = dv.getBigUint64(off + 16 + 32 * 8, true);
    }
    off += cmdsize;
  }
  return { segments, entry };
}

// ---- minimal Apple Device Tree ----
function adtProp(name, value) {
  const out = [];
  const nb = new Uint8Array(32);
  for (let i = 0; i < name.length && i < 32; i++) nb[i] = name.charCodeAt(i);
  out.push(nb);
  const sz = new Uint8Array(4);
  new DataView(sz.buffer).setUint32(0, value.length, true);
  out.push(sz);
  out.push(value);
  const pad = (4 - (value.length % 4)) % 4;
  if (pad) out.push(new Uint8Array(pad));
  return out;
}
// ADT integer property values are stored LITTLE-ENDIAN, in the machine's
// native format — this is NOT the FDT/OpenFirmware big-endian cell format.
// Proven from the kernel's own consumers (stage-5 frontier 3): XNU's
// ml_readprop() raw-loads a uint32_t/uint64_t from the property bytes,
// ml_read_reg_range() raw-loads a uint64_t pair, and
// pe_arm_get_soc_base_phys() reads the arm-io "ranges" property as a
// uintptr_t array whose element [1] is the SoC base. Encoding these
// big-endian (as this file did through stage 5 round 1) silently feeds
// the kernel byte-swapped garbage.
function adtU32(v) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v, true); return b; }
function adtU64(v) { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, v, true); return b; }
function adtStr(s) { const b = new Uint8Array(s.length + 1); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; }
function adtReg(addr, size) {
  // A "reg" property is exactly two little-endian uint64s: (address, size)
  // — ml_read_reg_range() panics on any other size.
  const b = new Uint8Array(16), dv = new DataView(b.buffer);
  dv.setBigUint64(0, addr, true);
  dv.setBigUint64(8, size, true);
  return b;
}
function adtRanges(list) {
  // A "ranges" property is an array of little-endian uint64 triplets
  // (childAddress, parentAddress, size) — pe_arm_get_soc_base_phys()
  // reads element [1] of the first triplet as the SoC physical base that
  // every child device's reg offset is added to.
  const out = [];
  for (const r of list) {
    const b = new Uint8Array(24), dv = new DataView(b.buffer);
    dv.setBigUint64(0, BigInt(r.childAddress), true);
    dv.setBigUint64(8, BigInt(r.parentAddress), true);
    dv.setBigUint64(16, BigInt(r.size), true);
    out.push(b);
  }
  return concatBytes(out);
}
function adtNode(name, props, children) {
  const allProps = [adtProp("name", adtStr(name)), ...props];
  const head = new Uint8Array(8), dv = new DataView(head.buffer);
  dv.setUint32(0, allProps.length, true);
  dv.setUint32(4, children.length, true);
  return concatBytes([head, ...allProps.flat(), ...children]);
}
function concatBytes(list) {
  let n = 0;
  for (const b of list) n += b.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const b of list) { out.set(b, o); o += b.length; }
  return out;
}
function buildADT(pack = BUILTIN_PACK) {
  // A child device's ADT "reg" address is an OFFSET within its parent
  // bus: the kernel's early consumers (pe_init's console mapping,
  // pe_arm_map_interrupt_controller) compute the physical address as
  // socBase + reg[0], where socBase is ranges[1] of the arm-io node.
  // pack.uart.base is the full physical address (the emulator core's
  // MMIO window), so the tree stores base - armIoBase.
  const uartRegOffset = BigInt(pack.uart.base) - BigInt(pack.armIo.regAddress);
  const uart0 = adtNode(pack.uart.name, [
    adtProp("compatible", adtStr(pack.uart.compatible)),
    adtProp("reg", adtReg(uartRegOffset, BigInt(pack.uart.size))),
    adtProp("interrupts", concatBytes(pack.uart.interrupts.map(adtU32))),
    adtProp("interrupt-parent", adtU32(pack.uart.interruptParent)),
    adtProp("AAPL,phandle", adtU32(pack.uart.phandle)),
  ], []);
  // The interrupt controller (stage-5 frontier 21): a real t8030 tree has
  // an AIC under arm-io. Without it, PE's pe_arm_map_interrupt_controller
  // fails (it looks up a node whose "interrupt-controller" property reads
  // "master"), the AppleInterruptController driver (IONameMatch "aic,1")
  // can never start, and IOKit's DT interrupt resolution can never
  // succeed — the startup thread churned in PE_init_iokit indefinitely.
  // "reg" is an offset within arm-io, like every child device here.
  const aic = adtNode(pack.aic.name, [
    adtProp("compatible", adtStr(pack.aic.compatible)),
    adtProp("device_type", adtStr(pack.aic.deviceType)),
    adtProp("reg", adtReg(BigInt(pack.aic.regOffset), BigInt(pack.aic.regSize))),
    adtProp("interrupt-controller", adtStr(pack.aic.interruptControllerValue)),
    adtProp("#interrupt-cells", adtU32(pack.aic.interruptCells)),
    adtProp("aic-version", adtU32(pack.aic.aicVersion)),
    adtProp("AAPL,phandle", adtU32(pack.aic.phandle)),
  ], []);
  // PE also maps a "timer" device (device_type "timer") in the same
  // lookup; a real tree carries one under arm-io.
  const timer = adtNode(pack.timer.name, [
    adtProp("compatible", adtStr(pack.timer.compatible)),
    adtProp("device_type", adtStr(pack.timer.deviceType)),
    adtProp("reg", adtReg(BigInt(pack.timer.regOffset), BigInt(pack.timer.regSize))),
    adtProp("AAPL,phandle", adtU32(pack.timer.phandle)),
  ], []);
  const armIoProps = [
    adtProp("compatible", adtStr(pack.armIo.compatible)),
    adtProp("device_type", adtStr(pack.armIo.deviceType)),
    adtProp("#address-cells", adtU32(pack.armIo.addressCells)),
    adtProp("#size-cells", adtU32(pack.armIo.sizeCells)),
    // H-ARMIOREG: the real arm-io "reg" is a list of small register windows (AppleT803xIO maps
    // index 0); the old single 4 GiB window made that one mapping take ~262k PPL calls.
    adtProp("reg", pack.armIo.regList ? concatBytes(pack.armIo.regList.map(([a, z]) => adtReg(BigInt(a), BigInt(z)))) : adtReg(BigInt(pack.armIo.regAddress), BigInt(pack.armIo.regSize))),
    adtProp("ranges", adtRanges(pack.armIo.ranges)),
    adtProp("AAPL,phandle", adtU32(pack.armIo.phandle)),
    // NO "interrupt-parent" here: the real N104AP tree carries none on
    // arm-io — every device node carries its own, pointing at the AIC.
    // interrupt-parent is INHERITED by children that lack one, so an
    // arm-io value naming the AIC made the AIC its own interrupt parent
    // and IOKit's resolution walk looped on it forever (stage-5
    // frontier 40).
  ];
  // Frontier 49: real N104AP subtrees mirrored verbatim from the pack (armIoMirror): the ANS2
  // storage IOP (/arm-io/ans + iop-ans-nub) and its SART. Only phandle references into nodes the
  // pack rebuilds are remapped (recorded per property as remappedFrom). iopRegions is the fake
  // iBoot's job: on silicon iBoot fills each RTBuddy nub's region-base/size with the firmware
  // carveout it hands the IOP; here that carveout is DRAM below kernelPhysBase (outside the
  // kernel's managed range) and the emulator itself plays the IOP behind the mailbox.
  const regionFill = new Map((pack.iopRegions || []).map(r => [r.nub, r]));
  const hexBytes = h => { const b = new Uint8Array(h.length / 2); for (let i = 0; i < b.length; i++) b[i] = parseInt(h.substr(i * 2, 2), 16); return b; };
  const u64le = v => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(v), true); return b; };
  const mirror = n => {
    const fill = regionFill.get(n.name);
    const props = n.props.filter(p => p.name !== "name").map(p => {
      if (fill && p.name === "region-base") return adtProp(p.name, u64le(fill.base));
      if (fill && p.name === "region-size") return adtProp(p.name, u64le(fill.size));
      return adtProp(p.name, hexBytes(p.hex));
    });
    return adtNode(n.name, props, n.children.map(mirror));
  };
  // Real N104AP arm-io properties carried verbatim (H-ARMIO): drivers read them unconditionally
  // (usbphy-frequency is cast to OSData without a NULL check; a missing one crashed the boot).
  for (const p of (pack.armIo.extraProps || [])) armIoProps.push(adtProp(p.name, Uint8Array.from(p.hex.match(/../g) || [], h => parseInt(h, 16))));
  const armIo = adtNode(pack.armIo.name, armIoProps, [uart0, aic, timer, ...(pack.armIoMirror || []).map(mirror)]);
  // /chosen/random-seed: real iBoot fills this from the hardware RNG. The
  // pack carries a fixed byte string on purpose — the emulator stays
  // deterministic run to run.
  const seedHex = pack.deviceTree.randomSeedHex;
  const seed = new Uint8Array(seedHex.length / 2);
  for (let i = 0; i < seed.length; i++) seed[i] = parseInt(seedHex.substr(i * 2, 2), 16);
  // /chosen/boot-manifest-hash: real iBoot writes the SHA-384 hash of
  // the boot manifest it loaded the kernel with; the AppleImage4
  // kext's runtime init fetches it ("previous stage manifest hash")
  // and panics if the property is absent (stage-5 frontier 35). The
  // pack carries the SHA-384 of this machine's kernelcache IM4P —
  // the fake iBoot's manifest identity for the kernel it boots.
  const bmhHex = pack.deviceTree.bootManifestHashHex;
  const bmh = new Uint8Array(bmhHex.length / 2);
  for (let i = 0; i < bmh.length; i++) bmh[i] = parseInt(bmhHex.substr(i * 2, 2), 16);
  // /chosen/lock-regs: real iBoot describes the hardware lock apertures
  // here; the kernel's lock-regs init panics if the node, its "amcc"
  // child, or the amcc property set is missing (stage-5 frontier 14).
  // The pack defines this fake machine's single aperture: one 16K page
  // at the arm-io base (reads there behave as an idle lock page).
  const lr = pack.lockRegs;
  // The kernel's lock-regs reader fetches each named register as a
  // <name>-reg-offset / -reg-mask / -reg-value u32 triplet. This fake
  // machine's registers are inert (mask 0 = no bits affected).
  const regProps = (regs) => (regs || []).flatMap(r => {
    const ps = [adtProp(r.name + "-reg-offset", adtU32(r.offset)), adtProp(r.name + "-reg-mask", adtU32(r.mask))];
    if (r.value !== undefined) ps.push(adtProp(r.name + "-reg-value", adtU32(r.value)));
    return ps;
  });
  const ctrrA = adtNode(lr.ctrrA.name, [
    adtProp("page-size-shift", adtU32(lr.ctrrA.pageSizeShift)),
    adtProp("lower-limit", adtU64(BigInt(lr.ctrrA.lowerLimit))),
    adtProp("upper-limit", adtU64(BigInt(lr.ctrrA.upperLimit))),
    adtProp("lock", adtU32(lr.ctrrA.lock)),
    adtProp("enable", adtU32(lr.ctrrA.enable)),
    adtProp("write-disable", adtU32(lr.ctrrA.writeDisable)),
    ...regProps(lr.ctrrA.regs),
  ], []);
  const amcc = adtNode(lr.amcc.name, [
    adtProp("aperture-count", adtU32(lr.amcc.apertureCount)),
    adtProp("aperture-size", adtU32(Number(BigInt(lr.amcc.apertureSize)))),
    adtProp("plane-count", adtU32(lr.amcc.planeCount)),
    adtProp("plane-stride", adtU32(lr.amcc.planeStride)),
    adtProp("aperture-phys-addr", concatBytes(lr.amcc.aperturePhysAddr.map(a => adtU64(BigInt(a))))),
    adtProp("cache-status", adtU32(lr.amcc.cacheStatus)),
    ...regProps(lr.amcc.regs),
  ], [ctrrA]);
  const lockRegs = adtNode(lr.name, [], [amcc]);
  const chosen = adtNode(pack.deviceTree.chosenNodeName, [
    adtProp("random-seed", seed),
    // arm_init() reads gDramBase/gDramSize from these two /chosen
    // properties (raw uint64 loads) and panics if either is missing —
    // real iBoot always supplies them (stage-5 frontier 4).
    adtProp("dram-base", adtU64(BigInt(pack.memory.dramBase))),
    adtProp("dram-size", adtU64(BigInt(pack.memory.memSize))),
    adtProp("boot-manifest-hash", bmh),
    // AMFI init requires /chosen/amfi-only-platform-code as an
    // exactly-4-byte property and panics without it (stage-5
    // frontier 38). Real iBoot always writes it; 0 = this boot is
    // not restricted to platform code only (the production state
    // — App Store code must be allowed to run).
    adtProp("amfi-only-platform-code", adtU32(pack.deviceTree.amfiOnlyPlatformCode)),
    // The AppleImage4 runtime init reads its boolean environment
    // flags as u32 /chosen properties (certificate / effective
    // production + security status, mix-n-match prevention) and
    // panics if mix-n-match-prevention-status is absent (stage-5
    // frontier 36). Real production iBoot writes exactly these
    // five, all 1 on a production unit (prevention ENFORCED; the
    // getter inverts it into "mix-n-match allowed"). The internal/
    // research/engineering flags stay absent, as on production
    // units. Values come from the pack's chosenEnv list.
    ...(pack.chosenEnv || []).map(p => adtProp(p.name, adtU32(p.value))),
  ], [lockRegs]);
  const memory = adtNode(pack.deviceTree.memoryNodeName, [
    adtProp("reg", adtReg(BigInt(pack.memory.dramBase), BigInt(pack.memory.memSize))),
  ], []);
  // A13 (t8030): 4 Thunder efficiency cores (cluster 'E', MPIDR 0x00-0x03) and
  // 2 Lightning performance cores (cluster 'P', MPIDR 0x100-0x101). The cpu
  // nodes replicate the real N104AP device tree (18H17 IPSW, DeviceTree
  // .n104ap.im4p): ml_parse_cpu_topology fetches cpu-impl-reg / coresight-reg
  // / cpu-uttdbg-reg (16-byte (address, size) pairs) plus acc-impl-reg /
  // cpm-impl-reg per cluster, and io-maps them; without them the topology
  // entries keep NULL region pointers and machine_lockdown faults touching
  // [cpu-impl-reg + 0x5000] (stage-5 frontier 39). The raw tree has every
  // state "waiting"; iBoot flips the boot CPU to "running" before handoff,
  // which is the state modeled here. All values come from the pack.
  const cpuNode = c => adtNode(c.name, [
    adtProp("compatible", adtStr(c.compatible)),
    adtProp("device_type", adtStr(pack.cpus.deviceType)),
    adtProp("reg", adtU32(c.reg)),
    adtProp("cpu-id", adtU32(c.cpuId)),
    adtProp("state", adtStr(c.state)),
    adtProp("cluster-id", adtU32(c.clusterId)),
    adtProp("cluster-type", adtStr(c.clusterName)),
    adtProp("l2-cache-id", adtU32(c.l2CacheId)),
    adtProp("l2-cache-size", adtU32(c.l2CacheSize)),
    adtProp("cpu-impl-reg", adtReg(BigInt(c.implReg[0]), BigInt(c.implReg[1]))),
    adtProp("coresight-reg", adtReg(BigInt(c.coresightReg[0]), BigInt(c.coresightReg[1]))),
    adtProp("cpu-uttdbg-reg", adtReg(BigInt(c.uttdbgReg[0]), BigInt(c.uttdbgReg[1]))),
    adtProp("acc-impl-reg", adtReg(BigInt(c.accImplReg[0]), BigInt(c.accImplReg[1]))),
    adtProp("cpm-impl-reg", adtReg(BigInt(c.cpmImplReg[0]), BigInt(c.cpmImplReg[1]))),
    adtProp("reg-private", adtU64(BigInt(c.regPrivate))),
    adtProp("interrupts", concatBytes(c.interrupts.map(adtU32))),
    adtProp("interrupt-parent", adtU32(c.interruptParent)),
    ...(c.noAicIpiRequired ? [adtProp("no-aic-ipi-required", new Uint8Array(0))] : []),
  ], []);
  const cpus = adtNode(pack.cpus.name, [
    adtProp("#address-cells", adtU32(pack.cpus.addressCells)),
    adtProp("#size-cells", adtU32(pack.cpus.sizeCells)),
  ], pack.cpus.list.map(cpuNode));
  // /defaults: real iBoot trees carry a "defaults" node; this kernel
  // version does not consume it, but it belongs in a faithful tree.
  // Its "serial-device" property carries the console UART's
  // AAPL,phandle. The serial console itself is enabled by the
  // debug=0xa boot-arg (DB_PRT|DB_KPRT) and by the uart0 node's name
  // + "uart-1,samsung" compatible, which the kernel's PE serial init
  // matches by string (stage-5 frontier 22).
  const defaults = adtNode(pack.defaults.name, [
    adtProp("serial-device", adtU32(pack.uart.phandle)),
  ], []);
  // /options: the NVRAM options node. The AppleImage4 runtime's
  // NVRAM getter looks this node up by name and returns a hard
  // error (0x13) when it is missing entirely, which __img4_rt
  // init turns into the "failed to read nonce blob" panic
  // (stage-5 frontier 37). An absent "nonce-seeds" property
  // inside an existing node is explicitly tolerated (error 2 is
  // branched around), so the node ships empty — the state of a
  // unit whose NVRAM carries no seed blob.
  const options = adtNode(pack.options.name, [], []);
  const root = adtNode(pack.deviceTree.rootName, [
    adtProp("compatible", adtStr(pack.deviceTree.rootCompatible)),
    adtProp("model", adtStr(pack.deviceTree.model)),
    adtProp("#address-cells", adtU32(pack.deviceTree.rootAddressCells)),
    adtProp("#size-cells", adtU32(pack.deviceTree.rootSizeCells)),
  ], [chosen, memory, cpus, armIo, defaults, options]);
  return root;
}

// ---- boot_args (arm64, revision 2) ----
function buildBootArgs(m, bootArgsAddr, adtAddr, adtLen, topOfKernelData, pack = BUILTIN_PACK) {
  const L = pack.bootArgs.layout;            // field offsets (boot.h rev 2), from the pack
  const virtBase = BigInt(pack.memory.kernelVirtBase), physBase = BigInt(pack.memory.kernelPhysBase);
  const w64 = (off, v) => {                  // little-endian via machine writes
    for (let i = 0; i < 8; i++) m.writeMem(bootArgsAddr + BigInt(off + i), (v >> BigInt(8 * i)) & 0xFFn, 1);
  };
  const w32 = (off, v) => {
    for (let i = 0; i < 4; i++) m.writeMem(bootArgsAddr + BigInt(off + i), BigInt((v >>> (8 * i)) & 0xFF), 1);
  };
  const w16 = (off, v) => {
    m.writeMem(bootArgsAddr + BigInt(off), BigInt(v & 0xFF), 1);
    m.writeMem(bootArgsAddr + BigInt(off + 1), BigInt((v >> 8) & 0xFF), 1);
  };
  for (let i = 0; i < pack.bootArgs.structSize; i += 8) m.writeMem(bootArgsAddr + BigInt(i), 0n, 8);
  w16(L.revision, pack.bootArgs.revision);   // Revision
  w16(L.version, pack.bootArgs.version);     // Version
  w64(L.virtBase, virtBase);                 // virtBase
  w64(L.physBase, physBase);                 // physBase
  w64(L.memSize, BigInt(pack.memory.memSize));  // memSize
  w64(L.topOfKernelData, topOfKernelData);   // topOfKernelData
  // Video (at L.video, 48 bytes): all zero = no framebuffer, serial console only
  w32(L.machineType, pack.bootArgs.machineType);  // machineType
  // deviceTreeP is a void* in boot_args (boot.h): the kernel stores it raw
  // into PE_state.deviceTreeHead / DTRootNode and dereferences it as a VA,
  // and SecureDTIsLockedDown() kvtophys()es it. Real iBoot therefore passes
  // the tree's kernel VIRTUAL address (phystokv of its physical address),
  // not the PA — passing the PA made the lockdown check read the DT as
  // sitting below the kernel, taking the CTRR EXTRADATA path with a raw PA
  // as segLOWEST and corrupting the physmap size (stage-5 frontier 2).
  w64(L.deviceTreeP, adtAddr - physBase + virtBase);  // deviceTreeP (virtual)
  w32(L.deviceTreeLength, adtLen);           // deviceTreeLength
  const cmdline = pack.bootArgs.commandLine;
  for (let i = 0; i < cmdline.length; i++) m.writeMem(bootArgsAddr + BigInt(L.commandLine + i), BigInt(cmdline.charCodeAt(i)), 1);
  w64(L.bootFlags, BigInt(pack.bootArgs.bootFlags));  // bootFlags
  w64(L.memSizeActual, BigInt(pack.memory.memSize));  // memSizeActual (mirrors memSize)
}

// ---- stage 4: the fake boot chain. On a real iPhone the chain is
// BootROM (mask ROM in the SoC) -> LLB -> iBoot -> kernel. Each stage below
// does the part of that layer's job the emulator actually depends on; the
// kernel itself is the genuine kernelcache, loaded unmodified by "iBoot".
function stageBootROM(m, bytes, log) {
  // BootROM's real job: verify the next stage's image and jump to it. Here it
  // validates the kernelcache container the chain will hand down.
  if (bytes.length < 4) throw new Error("BootROM: image too small");
  const magic = (bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] << 24)) >>> 0;
  if (magic !== 0xFEEDFACF) throw new Error("BootROM: bad Mach-O magic 0x" + magic.toString(16));
  const parsed = parseMachO(bytes);
  if (parsed.entry === null) throw new Error("BootROM: no LC_UNIXTHREAD entry point in this Mach-O");
  log("BootROM: image verified (Mach-O arm64, " + bytes.length.toString() + " bytes) — handing off to LLB");
  return parsed;
}
function stageLLB(m, log, pack = BUILTIN_PACK) {
  // LLB's real job: bring up DRAM and load iBoot. In the emulator DRAM is the
  // sparse page space (sized by the pack), created on demand.
  log("LLB: DRAM up — " + (BigInt(pack.memory.memSize) / 0x40000000n).toString() + " GiB at 0x" + BigInt(pack.memory.dramBase).toString(16) + " — iBoot loaded, jumping");
}
function stageIBoot(m, bytes, parsed, log, pack = BUILTIN_PACK) {
  const physBase = BigInt(pack.memory.kernelPhysBase), virtBase = BigInt(pack.memory.kernelVirtBase);
  const { segments, entry } = parsed;
  let kernelTop = physBase;
  for (const s of segments) {
    if (s.filesize === 0n) continue;
    const phys = physBase + (s.vmaddr - virtBase);
    m.loadBytes(phys, bytes.subarray(Number(s.fileoff), Number(s.fileoff + s.filesize)));
    const end = phys + s.vmsize;
    if (end > kernelTop) kernelTop = end;
    log("iBoot: loaded " + s.name + " at phys 0x" + phys.toString(16) + " (" + s.filesize.toString() + " bytes)");
  }
  const pageMask = BigInt(pack.memory.pageSize) - 1n;
  const align = a => (a + pageMask) & ~pageMask;
  const bootArgsAddr = align(kernelTop) + BigInt(pack.bootLayout.bootArgsOffsetFromKernelTop);
  const adtAddr = bootArgsAddr + BigInt(pack.bootLayout.adtOffsetFromBootArgs);
  const adt = buildADT(pack);
  m.loadBytes(adtAddr, adt);
  const topOfKernelData = align(adtAddr + BigInt(adt.length));
  buildBootArgs(m, bootArgsAddr, adtAddr, adt.length, topOfKernelData, pack);
  const entryPhys = physBase + (entry - virtBase);
  m.regs[0] = bootArgsAddr;                  // X0 = boot_args, as iBoot leaves it
  m.pc = entryPhys;
  m.sp = 0n;                                 // kernel sets its own stack
  log("iBoot: kernel top phys 0x" + kernelTop.toString(16) +
      ", boot_args at 0x" + bootArgsAddr.toString(16) +
      ", ADT " + adt.length + " bytes at 0x" + adtAddr.toString(16));
  log("iBoot: jumping to kernel — entry virt 0x" + entry.toString(16) + " -> phys 0x" + entryPhys.toString(16) + ", X0 = boot_args");
  return { entryPhys, bootArgsAddr, adtAddr };
}
function bootKernel(m, bytes, log, pack = BUILTIN_PACK) {
  const parsed = stageBootROM(m, bytes, log);
  stageLLB(m, log, pack);
  return stageIBoot(m, bytes, parsed, log, pack);
}

if (typeof module !== "undefined") module.exports = { parseMachO, buildADT, buildBootArgs, bootKernel, stageBootROM, stageLLB, stageIBoot, KC_PHYS_BASE, KC_VIRT_BASE, BUILTIN_PACK };

