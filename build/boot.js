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
 * read files (the single-file web page). Neither has Apple's data: see ipsw_fill.js. And packcheck.mjs proves the two
 * never drift. Every function takes an optional pack argument; the native
 * cores load the JSON directly and never see these defaults.
 */
const BUILTIN_PACK = {"aic":{"aicVersion":1,"compatible":"aic,1","deviceType":"aic","interruptCells":1,"interruptControllerValue":"master","name":"aic","phandle":4,"regOffset":"0x3B100000","regSize":"0x8000","numIrqs":576},"armIo":{"addressCells":2,"compatible":"arm-io,t8030","deviceType":"arm-io","name":"arm-io","phandle":2,"ranges":[{"childAddress":"0x0","parentAddress":"0x200000000","size":"0x100000000"},{"childAddress":"0x600000000","parentAddress":"0x600000000","size":"0x200000000"}],"regAddress":"0x200000000","regSize":"0x100000000","sizeCells":2,"regList":[["0x210f00000","0x2000"],["0x211f00000","0x2000"],["0x210050000","0x2000"],["0x210150000","0x2000"],["0x210250000","0x2000"],["0x210350000","0x2000"],["0x211050000","0x2000"],["0x211150000","0x2000"]]},"bootArgs":{"bootFlags":"0x0","commandLine":"-v debug=0xa serial=3 agm-genuine=0 agm-trusted=0","layout":{"bootFlags":1136,"commandLine":108,"deviceTreeLength":104,"deviceTreeP":96,"machineType":88,"memSize":24,"memSizeActual":1144,"physBase":16,"revision":0,"topOfKernelData":32,"version":2,"video":40,"virtBase":8},"machineType":0,"revision":2,"structSize":1152,"version":2},"bootLayout":{"adtOffsetFromBootArgs":"0x4000","bootArgsOffsetFromKernelTop":"0x0"},"cpus":{"addressCells":1,"deviceType":"cpu","list":[{"accImplReg":["0x21010F000","0x50000"],"clusterId":0,"clusterName":"E","compatible":"apple,thunder\u0000ARM,v8","coresightReg":["0x211000000","0x40000"],"cpuId":0,"cpmImplReg":["0x21004E400","0x10000"],"implReg":["0x210050000","0x10000"],"interrupts":[576,60,577],"l2CacheId":0,"l2CacheSize":4194304,"name":"cpu0","noAicIpiRequired":true,"reg":0,"regPrivate":"0x210010000","state":"running","uttdbgReg":["0x210040000","0x10000"],"interruptParent":4}],"name":"cpus","sizeCells":0},"defaults":{"name":"defaults","extraProps":[{"name":"kern.maxvnodes","hex":"44160000"},{"name":"kern.maxkfsevents","hex":"00040000"},{"name":"pmap-io-ranges","addHex":"004000120900000000400000000000000740000054415547000000130900000000400000000000000740000054415547004000130900000000400000000000000740000054415547"}],"note":"pmap-io-ranges is the template's list plus three CHOSEN (iBoot-filled) entries at the end: 'GUAT' 0x910100000 (r97, the firmware TTBR1 L1)/0x912008000/0x91200c000, 0x4000 each, flags 0x4007 (as the template's DART entries; the PPL UAT init needs flag bit 14 and signature 'GUAT'): the sgx UAT pages (see sgx note). r98 (supersedes the addresses above): gfx-shared-region-base 0x912004000 is also the GPU firmware's TTBR1 L1, because gfxCoproc bootTags PTPB = 0x912004000 (its 0x100000 page-table pool, ending 0x912104000); ttbat-phys-addr-base 0x248441 = PA 0x912104000; gfx-handoff-base 0x912108000. GUAT pmap-io-ranges entries match. All CHOSEN. The AP mapper adds L1 entries to the table the firmware walks. r99: the firmware's page tables grow past PTPS (r98 found its L3 entries over 0x912108000), so ttbat moves to 0x913000000 (page 0x24c000) and handoff to 0x913004000, 16 MB clear of the pool."},"options":{"name":"options"},"description":"FakeDevice translator pack: the complete machine definition for the iPhone 11 (t8030) as DATA. The emulator core (web JS today, native Swift in the apps) contains no machine constants; everything t8030-specific lives here. 64-bit addresses and sizes are hex strings; small enumerations are plain numbers. See PACK.md for the meaning of every field.","fromIpsw":{"note":"Apple's data, not in this repository: ipsw_fill.js reads it from the user's IPSW before a boot. Lists of device-tree nodes to take, with this machine's own changes (omit, set, add).","files":{"deviceTree":"Firmware/all_flash/DeviceTree.n104ap.im4p","trustCache":"Firmware/018-61920-016.dmg.trustcache"},"remapToAic":["interrupt-parent","msi-parent-controller"],"aicProps":["#interrupt-cells","#main-cpus","compatible","interrupt-controller","aic-version","#shared-timestamps","reg","device_type","#address-cells","ipid-mask","target-destinations"],"armIoProps":["usbphy-frequency","soc-generation","chip-revision","iommu-present","clock-frequencies","function-clock_gate","function-power_gate","acc-impl","cpm-impl"],"armIo":[{"name":"spmi0","omitChildren":["dotara"]},{"name":"ans"},{"name":"sart-ans"},{"name":"pmgr"},{"name":"gpio"},{"name":"aes"},{"name":"sio"},{"name":"dart-sio"},{"name":"smc"},{"name":"pmp"},{"name":"dart-pmp"},{"name":"sep"},{"name":"dart-sep"},{"name":"disp0"},{"name":"dart-disp0"},{"name":"dapf-disp0"},{"name":"mipi-dsim"},{"name":"sgx","add":[{"name":"gfx-shared-region-base","hex":"0040001209000000"},{"name":"ttbat-phys-addr-base","hex":"004c2400"},{"name":"gfx-handoff-base","hex":"0040001309000000"}],"note":"CHOSEN (iBoot-filled; absent from the ADT template, values are ours, not Apple data): gfx-shared-region-base (u64 PA of the UAT TTBR1 L1 table) 0x910100000, the GPU firmware's own TTBR1 L1 (gfxCoproc bootTags PTPB; r97: the AP mapper adds L1 entries here and the firmware walks the same table; before r97 it was 0x912004000 and the firmware never saw AP mappings), ttbat-phys-addr-base (u32 16K page number of the TTB array) 0x248002 = PA 0x912008000, gfx-handoff-base (u64 PA) 0x91200c000. Three 16K DRAM pages after /pram (0x912000000), above memSize, never handed to the kernel, left zero (fresh DRAM): IOUAT::mapHardwareResources (0x...8164714) and the PPL UAT init (0x...9979470) read none of their contents; the PPL writes the handoff page itself. Each page also has a 'GUAT' entry in /defaults pmap-io-ranges, which the PPL requires (0x...997223c). r98 (supersedes the addresses above): gfx-shared-region-base 0x912004000 is also the GPU firmware's TTBR1 L1, because gfxCoproc bootTags PTPB = 0x912004000 (its 0x100000 page-table pool, ending 0x912104000); ttbat-phys-addr-base 0x248441 = PA 0x912104000; gfx-handoff-base 0x912108000. GUAT pmap-io-ranges entries match. All CHOSEN. The AP mapper adds L1 entries to the table the firmware walks. r99: the firmware's page tables grow past PTPS (r98 found its L3 entries over 0x912108000), so ttbat moves to 0x913000000 (page 0x24c000) and handoff to 0x913004000, 16 MB clear of the pool."},{"name":"gfx-asc","children":[{"name":"iop-gfx-nub","add":[{"name":"pre-loaded","hex":"01000000","why":"CHOSEN (iBoot-added when it preloads the GFX firmware; absent from the template ADT, cf. the iop-smc-nub placeholder). RTBuddy reads its presence (0x…83a6644 -> state+0x2168); without it AGX start passes a NULL firmware-image buffer that nothing in the kernel ever fills (STAGE5-LOG r92)."},{"name":"region-base","hex":"0000001009000000","why":"CHOSEN (iBoot-added with the preload, as on the preloaded smc/pmp/aop nubs; = gfxCoproc carveout that coproc.js loads the firmware into). RTBuddy _attemptFirmwareLoad (pre-loaded path) requires region-base/size or segment-ranges (0x…83ab548 / 0x…83ab18c, STAGE5-LOG r92)."},{"name":"region-size","hex":"0000000200000000","why":"CHOSEN (iBoot-added with the preload, as on the preloaded smc/pmp/aop nubs; = gfxCoproc carveout that coproc.js loads the firmware into). RTBuddy _attemptFirmwareLoad (pre-loaded path) requires region-base/size or segment-ranges (0x…83ab548 / 0x…83ab18c, STAGE5-LOG r92)."}]}]},{"name":"mapper-gfx-asc"},{"name":"mcc"},{"name":"spmi1","omitChildren":["gps","stockholm-spmi"]},{"name":"apcie","omitChildren":["pci-bridge2"]},{"name":"dart-apcie3"},{"name":"aop-gpio"},{"name":"spi1","children":[{"name":"multi-touch","omit":["pressure-coex-trf","shake-uniformload-calibration","shake-nonlinear-force-cal","shake-offset-calibration","multi-touch-calibration","phosphorb-force-calibration","phosphorb-trim-cal","phosphorb-temperature-table","shake-linear-force-calibration","function-power_ana"],"set":{"hid-merge-personality":"43314643322c3300"}}]}],"root":[{"name":"product"},{"name":"pram","set":{"reg":"00000012090000000040000000000000"},"note":"CHOSEN reg (iBoot-filled; the template has 16 zero bytes): 0x912000000/0x4000, a DRAM page above memSize and after the gfxCoproc carveout (0x910000000+0x2000000). AppleT8030MemCacheController::start reads this node (expects a 16-byte reg) for its panic-save memory; PMGR start waits on the MCC function (function-mcc_ctrl) before initPMP."},{"name":"baseband","set":{"region-sku":"00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000"}},{"name":"sacm"}]},"deviceTree":{"chosenNodeName":"chosen","memoryNodeName":"memory","model":"iPhone12,1","randomSeedHex":"0b30557a9fc4e90e33587da2c7ec11365b80a5caef14395e83a8cdf2173c6186abd0f51a3f6489aed3f81d42678cb1d6fb20456a8fb4d9fe23486d92b7dc0126","rootAddressCells":2,"rootCompatible":"N104AP\u0000iPhone12,1\u0000AppleARM","rootName":"/","rootSizeCells":2,"bootManifestHashHex":"5022f49f5ccfe470e9cc581e0b5c31aece4a542572a39edc9b477f49774109ca9e139c513606f54fa605ce0cbe6e246c","amfiOnlyPlatformCode":0,"platformUuid":"4AFFF97C-6754-558B-BD88-FA70E68811BE","platformUuidNote":"r29: IOPlatformUUID the kernel derives (v5) from /chosen unique-chip-id + chip-id (printed by init_data_protection in r28). Restore-time authoring (tools/author_volumes.py) names the xART gigalocker after it; change it together with unique-chip-id."},"chosenEnv":[{"name":"certificate-production-status","value":1},{"name":"certificate-security-mode","value":1},{"name":"effective-production-status-ap","value":1},{"name":"effective-security-mode-ap","value":1},{"name":"mix-n-match-prevention-status","value":1},{"name":"boot-uuid","string":"13DA1632-A062-41AC-899D-0004762289A1"},{"name":"chip-id","value":32816},{"name":"crypto-hash-method","string":"sha2-384"},{"name":"unique-chip-id","hex":"706f5e4d3c2b1a00","note":"r28: the ECID real iBoot writes to /chosen (u64 LE). Model-fixed value; IOPlatformExpert derives IOPlatformUUID from it + chip-id (gethostuuid waits forever without it)."}],"machine":"iPhone12,1","machineName":"iPhone 11","memory":{"dramBase":"0x800000000","kernelPhysBase":"0x801004000","kernelVirtBase":"0xFFFFFFF007004000","memSize":"0x100000000","pageSize":"0x4000","anchorGap":"0x804000"},"packVersion":1,"soc":"t8030","socName":"Apple A13 Bionic","timer":{"compatible":"timer,arm","deviceType":"timer","name":"timer","phandle":5,"regOffset":"0x3B200000","regSize":"0x8000"},"uart":{"base":"0x235200000","compatible":"uart-1,samsung","interrupts":[435],"interruptParent":4,"name":"uart0","phandle":3,"registers":{"urxh":"0x24","utrstat":"0x10","utxh":"0x20"},"size":"0x1000"},"lockRegs":{"name":"lock-regs","amcc":{"name":"amcc","apertureCount":1,"apertureSize":"0x4000","planeCount":1,"planeStride":0,"aperturePhysAddr":["0x200000000"],"cacheStatus":0,"regs":[{"name":"cache-status","offset":0,"mask":0,"value":0}]},"ctrrA":{"name":"amcc-ctrr-a","pageSizeShift":14,"lowerLimit":"0x800000000","upperLimit":"0x900000000","lock":0,"enable":0,"writeDisable":0,"regs":[{"name":"lower-limit","offset":0,"mask":0},{"name":"upper-limit","offset":0,"mask":0},{"name":"lock","offset":0,"mask":0,"value":0},{"name":"enable","offset":0,"mask":0,"value":0},{"name":"write-disable","offset":0,"mask":0,"value":0}]}},"iopRegions":[{"nub":"iop-ans-nub","base":"0x800000000","size":"0x800000"},{"nub":"iop-sio-nub","base":"0x8F0000000","size":"0x800000"},{"nub":"iop-sep-nub","base":"0x8F8000000","size":"0x800000"}],"pmgrModel":{"note":"Reset values of PMGR/ACC registers the AP reads before writing (iBoot-left state). Keys are physical addresses. 0x2X0e70040 = cluster PLL (bit21 enable, M bits 12:4, P bits 3:0; f = 24 MHz*M/(P+1)); 1296 MHz is an ifane-max row. DVFM slots 2..15 (0x..e70040 + 0x20*state): unused slots repeat the state-0 value, which the driver treats as end-of-table.","resetValues":{"0x23b0f0010":"0x5000","0x210e70040":"0x200190","0x210e70060":"0x200280","0x210e70080":"0x200370","0x210e700a0":"0x200410","0x210e700c0":"0x200470","0x210e700e0":"0x200480","0x211e70040":"0x2004c0","0x211e70060":"0x2006c0","0x211e70080":"0x200b60","0x211e700a0":"0x200c80","0x211e700c0":"0x200d80","0x211e700e0":"0x200de0","0x210e70100":"0x200190","0x210e70120":"0x200190","0x210e70140":"0x200190","0x210e70160":"0x200190","0x210e70180":"0x200190","0x210e701a0":"0x200190","0x210e701c0":"0x200190","0x210e701e0":"0x200190","0x211e70100":"0x2004c0","0x211e70120":"0x2004c0","0x211e70140":"0x2004c0","0x211e70160":"0x2004c0","0x211e70180":"0x2004c0","0x211e701a0":"0x2004c0","0x211e701c0":"0x2004c0","0x211e701e0":"0x2004c0"}},"iBootAddedProps":{"note":"Properties iBoot adds to mirrored nodes at boot. bridge-settings-N are per-bridge fabric tunables (register/value pairs); none are programmed here (empty lists). voltage-states<perf-domain id> are iBoot's DVFM tables (u32 frequency kHz, u32 mV); synthesized plausible values (the emulator has no voltage or clock domain), recorded as such. iop-ans-nub segment-ranges/segment-names: iBoot's description of the IOP firmware it loaded into the region carveout ({u64 phys, u64 iova, u64 remap, u32 size, u32 flags}); here the firmware is the emulator's own IOP model. iop-ans-nub pre-loaded/running: iBoot's marks for an IOP whose firmware it loaded and started. disp0 display-target: iBoot names the panel's tunables target (IOMFB::UPPipe_H11P::setup_tunables_base_target matches it against 12 names). N104's real value is not recoverable offline (iBoot is encrypted); DisplayTarget5 is CHOSEN, not known, and only selects which tunable values are written.","pmgr":[{"name":"bridge-settings-0","hex":""},{"name":"bridge-settings-1","hex":""},{"name":"bridge-settings-2","hex":""},{"name":"bridge-settings-3","hex":""},{"name":"bridge-settings-4","hex":""},{"name":"bridge-settings-5","hex":""},{"name":"bridge-settings-6","hex":""},{"name":"bridge-settings-7","hex":""},{"name":"bridge-settings-8","hex":""},{"name":"bridge-settings-9","hex":""},{"name":"bridge-settings-10","hex":""},{"name":"bridge-settings-11","hex":""},{"name":"bridge-settings-12","hex":""},{"name":"bridge-settings-13","hex":""},{"name":"bridge-settings-14","hex":""},{"name":"bridge-settings-15","hex":""},{"name":"bridge-settings-16","hex":""},{"name":"bridge-settings-17","hex":""},{"name":"voltage-states0","hex":"801a06008a020000c0270900bc02000000350c00ee02000040420f0020030000"},{"name":"voltage-states1","hex":"c02709005802000000a60e00760200004024140094020000c0cd1700b202000040001a00d0020000005e1a00ee020000"},{"name":"voltage-states2","hex":"801a06008a02000000350c00bc020000804f1200ee020000006a180020030000"},{"name":"voltage-states5","hex":"80ea0d005802000080c613008002000040532100a8020000009f2400d0020000008d2700f802000040a6280020030000"},{"name":"voltage-states8","hex":"801a06008a020000c0270900bc02000000350c00ee02000040420f0020030000"},{"name":"voltage-states10","hex":"801a06008a020000c0270900bc02000000350c00ee02000040420f0020030000"},{"name":"voltage-states11","hex":"801a06008a020000c0270900bc02000000350c00ee02000040420f0020030000"},{"name":"voltage-states0-sram","hex":"801a06008a020000c0270900bc02000000350c00ee02000040420f0020030000"},{"name":"voltage-states1-sram","hex":"c02709005802000000a60e00760200004024140094020000c0cd1700b202000040001a00d0020000005e1a00ee020000"},{"name":"voltage-states2-sram","hex":"801a06008a02000000350c00bc020000804f1200ee020000006a180020030000"},{"name":"voltage-states5-sram","hex":"80ea0d005802000080c613008002000040532100a8020000009f2400d0020000008d2700f802000040a6280020030000"},{"name":"voltage-states8-sram","hex":"801a06008a020000c0270900bc02000000350c00ee02000040420f0020030000"},{"name":"voltage-states10-sram","hex":"801a06008a020000c0270900bc02000000350c00ee02000040420f0020030000"},{"name":"voltage-states11-sram","hex":"801a06008a020000c0270900bc02000000350c00ee02000040420f0020030000"}],"iop-ans-nub":[{"name":"segment-ranges","hex":"00000000080000000000000000000000000000000000000000004000000000000000400008000000000040000000000000000000000000000000400000000000"},{"name":"segment-names","hex":"5f5f544558543b5f5f4441544100"},{"name":"pre-loaded","hex":"01000000"},{"name":"running","hex":"01000000"}],"iop-sio-nub":[{"name":"segment-ranges","hex":"000000f008000000000000000000000000000000000000000000400000000000000040f008000000000040000000000000000000000000000000400000000000"},{"name":"segment-names","hex":"5f5f544558543b5f5f4441544100"},{"name":"pre-loaded","hex":"01000000"},{"name":"running","hex":"01000000"}],"iop-pmp-nub":[{"name":"segment-ranges","hex":"0000503b020000000000000000000000000000000000000000003000000000000000803b02000000000030000000000000000000000000000000300000000000"},{"name":"segment-names","hex":"5f5f544558543b5f5f4441544100"},{"name":"pre-loaded","hex":"01000000"},{"name":"running","hex":"01000000"}],"iop-smc-nub":[{"name":"segment-ranges","hex":"0000e03f020000000000000000000000000000000000000000000400000000000000e43f02000000000004000000000000000000000000000000040000000000"},{"name":"segment-names","hex":"5f5f544558543b5f5f4441544100"},{"name":"pre-loaded","hex":"01000000"},{"name":"running","hex":"01000000"}],"iop-sep-nub":[{"name":"region-base","hex":"000000f808000000"},{"name":"region-size","hex":"0000800000000000"},{"name":"segment-ranges","hex":"000000f808000000000000000000000000000000000000000000400000000000000040f808000000000040000000000000000000000000000000400000000000"},{"name":"segment-names","hex":"5f5f544558543b5f5f4441544100"},{"name":"pre-loaded","hex":"01000000"},{"name":"running","hex":"01000000"}],"disp0":[{"name":"display-target","hex":"446973706c61795461726765743500"}]},"omitNodes":{"note":"Mirrored nodes deliberately left out of the ADT: hardware this fake machine does not provide. clpc: the CPU performance controller; its power map needs real silicon DVFM characterisation (the iBoot DVFM tables here are synthesized).","paths":["pmgr/clpc"]},"iopModel":{"note":"The ANS2 IOP is played by the emulator (no firmware). mailboxIrq = outbox (IOP->AP) not-empty = ans interrupts[2] = AIC 419, the line AppleA7IOP unmasks. windowResets['sgx#1'] = AP-side sgx ID block (0x204d00000): ID_VERSION +0x4000 = 0x03001000 (G12P B0: the only {gen,rev} in AGXAcceleratorG12P's support table 0x…720f270, decoded by 0x…9347e78), ID_COUNTS_1 +0x4010 = 4 cores / 4 frags (frags = cores CHOSEN), ID_CLUSTERS +0x401c [19:12] = 1 cluster; see STAGE5-LOG r91.","node":"ans","mailboxIrq":419,"appEps":[32,33],"a2iCtrl":33032,"i2aCtrl":33036,"regNames":"from RTBuddy's own debug dump: IDLE_STATUS 0x8000, MAILBOX_SET 0x8100, MAILBOX_CLR 0x8104, INBOX_CTRL 0x8108 (AP->IOP), OUTBOX_CTRL 0x810c (IOP->AP)","windowResets":{"dart-sio#0":{"0":"0xe000000","128":"0x3020100","132":"0x7060504","136":"0xb0a0908","140":"0xf0e0d0c"},"aes#0":{"12":"0xffffffff"},"dart-pmp#0":{"0":"0xe000000","128":"0x3020100","132":"0x7060504","136":"0xb0a0908","140":"0xf0e0d0c"},"dart-sep#0":{"0":"0xe000000","128":"0x3020100","132":"0x7060504","136":"0xb0a0908","140":"0xf0e0d0c"},"disp0#0":{"286752":"0x70045"},"dart-disp0#0":{"0":"0xe000000","128":"0x3020100","132":"0x7060504","136":"0xb0a0908","140":"0xf0e0d0c"},"dart-disp0#1":{"0":"0xe000000","128":"0x3020100","132":"0x7060504","136":"0xb0a0908","140":"0xf0e0d0c"},"sgx#1":{"16384":"0x3001000","16400":"0x404","16412":"0x1000"}},"windowSelfClear":{"note":"Per logged window: {offset: mask} of self-clearing bits (soft-reset and go bits). disp0#0 +0x2b0130 bit 0: UPBlock_PCC_v1 soft reset (written 1, polled for 0).","disp0#0":{"2818352":"0x1"}}},"nvmeModel":{"note":"ANS2 NVMe controller behind the RTKit endpoint (model build/nvme-model/nvme.js, host test 74/74). Window = ans reg[3]. irq = ans interrupts[4] (the ans node's nvme-interrupt-idx property = 4). Image = the prepared rootfs, opened read-only, never written. cow: true — writes land in the sparse RAM copy-on-write overlay (nvme-model/nvme.js opts.cow); the image is never opened writable. Mission write path, stage-5 2026-12-04. resets: +0x1300 = ANS BOOT_STATUS, BOOT_STATUS_OK 0xde71ce55 (H-ANSBOOT; restored r8 — the field was dropped from this pack copy).","node":"ans","window":3,"irq":422,"namespaces":[1,2,3,4,5,6,7],"image":"rootfs/rootfs-18H17.img","cow":true,"resets":{"4864":"0xde71ce55"},"gpt":{"note":"r11: on device ns1 (disk0) carries a GUID partition table; partition 1 (disk0s1) is the APFS container. The image is the bare container, so the model synthesizes protective MBR + GPT (LBA 0-5) + backup GPT at the end; partition 1 starts at firstLba. Type GUID = APFS; disk/partition GUIDs are invented but stable.","firstLba":6,"typeGuid":"7C3457EF-0000-11AA-AA11-00306543ECAC","diskGuid":"F4E3D2C1-B0A9-4887-9665-544332211000","partGuid":"F4E3D2C1-B0A9-4887-9665-544332211001","name":"Container"}},"omitProps":{"note":"Properties left off mirrored nodes: they reference hardware this machine does not provide (the GPIO controller behind ans' SPI pin functions); resolving them would wait for that device forever.","ans":["function-spi0_sclk_config","function-spi0_mosi_config"],"iop-smc-nub":["pre-loaded"]},"timing":{"note":"Virtual timer ticks (24 MHz CNTFRQ) charged per executed instruction. 41 (the historical value) made 60 s of kernel time ~35M instructions; sleeping waits are covered by WFI idle-skip. r100: CHOSEN 1 tick per 16 instructions (384M insn per guest second, still below a 6-core A13). At 4 ticks/insn the AGX firmware mapper's 20 s waitForAccelerator deadline expired before root mounted; at 1/16 the boot reaches krnl11# with the GPU firmware running. r147: 1 per 64 (1.5G insn per guest second, still below one A13 performance core); at 16 mediaserverd's startup outlasted its launch deadline and it restarted forever.","ticksPerInsn":1,"tickDiv":64},"chosenBlobs":{"note":"iBoot-provided /chosen NVRAM handoff: nvram-total-size and nvram-proxy-data (a 64 KiB CHRP image holding one free 0x7F partition: an empty NVRAM).","nvram-total-size":"00000100","nvram-proxy-data":{"chrpEmpty":65536}},"sioModel":{"note":"The SIO IOP is played by the emulator (no firmware), same ascwrap-v2 mailbox as ANS. mailboxIrq = sio interrupts[2] = AIC 487, the ANS pattern. asio: the SmartIO application conversation is answered by the model (GetParameter OP 2 -> OP 0x67 with protocol version 9 in DATA; send_command OP 3 -> OP 0x65; TAG echoed) per AppleSmartIO2-105.100.2, stage-5 f341-f368.","node":"sio","mailboxIrq":487,"appEps":[32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47],"a2iCtrl":33032,"i2aCtrl":33036,"asio":true},"pmpModel":{"note":"The PMP (power-management processor) IOP is played by the emulator (no firmware), same ascwrap-v2 mailbox. mailboxIrq = pmp interrupts[2] = AIC 361, the ANS pattern. PMGR drives power-gate completions through this IOP (pmgr function-pmp_control); the management handshake completes here and application traffic is logged for the conversation spec.","node":"pmp","mailboxIrq":361,"appEps":[32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47],"a2iCtrl":33032,"i2aCtrl":33036,"pmpApp":{"ep":32,"readyWord":0,"readyDelay":2000000,"note":"ApplePMP bring-up words played by the model: READY (type 0 sub 0, config word 0) on endpoint 32 once the AP sets its power state; INIT_MEMORY (sub 1) is answered with INIT_MEMORY_ACK (sub 2). Endpoint and config word are chosen (no firmware to copy); see pmpApp in devices.js.","tables":{"groups":[{"name":"pmp0","subs":["bw0"]}],"entries":["pmp-ep0"],"note":"CHOSEN model labels (not Apple data). ApplePMP counts non-empty names in the shared-buffer tables at +0x4000 (4x44-byte groups, then 32x24-byte entries at +0xb0) and bounds command indexes by those counts (0x9094b40, 0x90959e4). One of each lets index-0 commands (e.g. IOMFB bw_req BIRQ -> cmd 10) go out."}}},"smcModel":{"note":"The SMC IOP is played by the emulator (no firmware), same ascwrap-v2 mailbox. mailboxIrq = smc interrupts[2] = AIC 273, the ANS pattern. ApplePPM waits for the SMC interface to arrive; the management handshake completes here and application traffic is logged. smcApp: the SMC application endpoint answers the INIT key command (0x17); further key commands are logged (f375 frontier). sram: RAM window at the nub region (key-payload SRAM); the INIT response reports its base as the payload address.","node":"smc","mailboxIrq":273,"appEps":[32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47],"a2iCtrl":33032,"i2aCtrl":33036,"smcApp":true,"sram":{"base":9661579264,"size":524288},"sramAddr":9661579264},"aesModel":{"note":"AES engine (AppleS8000AESAccelerator): the register window is stored-value RAM except the completion contract - a command-FIFO write (+0x200) completes the command at once (IntStatus +0x18 bit0 set, IRQ asserted, level); IntStatus is write-1-to-clear. irq = the aes node's interrupts property. Stage-5 f397/f398.","irq":455},"chosenAuthBlob":"020000000000000001000000200000005ffe867cb7f75cae8d24689e9c012cb428e5d5cbf51c2fae3e9885db596cab0f00000000000000000000000000000000000000000000000000000000000000007a7497280e7df53ba4f08df89f3194c27ea26a1d6ea06862d48ef86398c958570000000000000000000000000000000000000000000000000000000000000000c3b4e074baf3aa7d454c0021dfcc457775c297364eda534f89431f048d4c0bc90000000000000000000000000000000000000000000000000000000000000000","sepModel":{"note":"The SEP is played by the emulator at the A7IOP mailbox (user direction, 2026-12-07: behavioral model now; a dedicated ROM/sepOS core can replace it later). mailboxIrq = sep interrupts[2] = AIC 183. f574 probe: appEps announces the full base-1 user range so the AP reveals its endpoint addressing; app traffic is logged unanswered.","node":"sep","mailboxIrq":183,"a2iCtrl":33032,"i2aCtrl":33036,"appEps":[32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59,60,61,62,63],"os":{"note":"r24: sepOS behavioural model (devices.js sepOS). On a cold boot iBoot has already started sepOS; when AppleSEPManager enables the mailbox the model advertises its endpoints over discovery (EP 0xFD). AppleSEPKeyStore matches nub 'sep-endpoint,sks'. Ids and OOL page counts are experiment values until the real sepOS table is decoded; each AP request is logged. r26: + xars/xarm (AppleSEPXARTService) and arts/artr (ART storage/requests): init_data_protection (= seputil, gigalocker-init over /private/xarts/<uuid>.gl) is the blocked boot task. r27: OOL max pages 64 (r26 panic: AppleSEPXARTService::start REQUIRE kXART_buffer_size <= sepPageSize * sendOolMaxPages with max 1).","endpoints":[{"name":"sks","id":8,"ools":[1,64,1,64]},{"name":"xars","id":9,"ools":[1,64,1,64]},{"name":"scrd","id":10,"ools":[1,64,1,64]},{"name":"xarm","id":13,"ools":[1,64,1,64]},{"name":"arts","id":11,"ools":[1,64,1,64]},{"name":"artr","id":12,"ools":[1,64,1,64]}]}},"sepFirmware":{"note":"r19: real iBoot preloads the SEP firmware (sep-firmware.n104.RELEASE.im4p) and publishes /chosen/memory-map/SEPFW + /chosen/sepfw-load-at-boot=1; the kernel's AppleSEPFirmware::fromPreload maps it to the SEP and AppleSEPBooter boots it through the SEPROM. The bytes are Apple's and are supplied at boot by the host (never in the pack); they sit in the EXTRADATA anchor gap gapOffset bytes above the trust cache. anchorGap widened 0x200000 -> 0x804000 (r22): the kernel hands DRAM 0x800000000-0x800800000 to IOP buffers (RTBuddy visible memory), so TC+SEPFW must start at 0x800800000; SEPFW follows the TC at gapOffset and ends below kernelPhysBase to hold them.","gapOffset":"0x10000","placement":"afterADT","placementNote":"r33: SEPFW follows the ADT inside [boot_args, top_of_kernel_data), the boot-data region the final kernel page tables keep mapped (r32: the gap below the kernel loses everything but the TrustCache range at the TTBR1 switch)."},"idleLoop":{"note":"r25: the 18H17 kernel's idle thread polls its run queue in a loop (head 0x...7acc6f8, idle-thread stack only) instead of executing WFI, because no platform CPU-idle handler is present. The emulator treats arrival at this PC with a timer armed and no interrupt pending as WFI: emulated time advances to the timer deadline (idleSkip). Guest state untouched; kernel-build specific.","pc":"0xfffffff007acc6f8"},"iBootFilledProps":{"arm-io":[{"name":"clock-frequencies","hex":"0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000006caec3036caec303000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000e270700000000000000000000000000000000000000000000000000000000","why":"CHOSEN (iBoot fills this table at boot; the real ADT has a 384-byte zero placeholder, too short for the clock ids the ADT itself uses, up to 0x178). 121 entries for ids 0x100..0x178; all 0 (what drivers read today) except disp0's clock-ids 0x160/0x161 = 63155820 Hz, the driver's own videoClock formula (refresh x h_total x v_total / 2) for display target 9 (1118 x 1883) at 60 Hz. spi1's clock-ids 0x171 = 120 MHz, the SPI clock of the A14/M1 generation (Linux t8103.dtsi clk_120m)."},{"name":"clock-frequencies-nclk","hex":"00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000","why":"CHOSEN (iBoot-added): one clock kind per clock-frequencies entry (AppleARMIO requires equal length and kind <= 3); kind 0 for all. Kinds: 0 none, 1 pclk, 2 nclk, 3 sclk; spi1's clock 0x171 is an nclk (its driver asks for that name)."}]},"gfxModel":{"note":"The GFX (GPU firmware) IOP is played by the emulator (no firmware), same ascwrap-v2 mailbox as ANS/PMP. mailboxIrq = gfx-asc interrupts[2] = AIC 411 (the ANS/PMP pattern). Only the RTKit management handshake is modelled; the GPU firmware's application protocol (endpoint 0x20) is logged, not answered.","node":"gfx-asc","mailboxIrq":411,"appEps":[32],"a2iCtrl":33032,"i2aCtrl":33036},"gfxCoproc":{"note":"r79: the GFX ASC firmware (Apple's, local only: runs/agx, git-ignored) on a second emulated ARM64 core (build/coproc.js). iop-gfx-nub has no-firmware-service: iBoot preloads the firmware; here the host does. CHOSEN: carveBase 0x910000000 / carveSize 0x2000000 = a DRAM carveout above the kernel's memSize (0x900000000) and above the N104 framebuffer carveout (0x900000000 + 0x5a9000), never handed to the kernel; segments are placed at carveBase + (vmaddr - first vmaddr) (__TEXT then __DATA, contiguous as linked). CHOSEN: bootArg 0 (x0 at entry; the real value comes from the AGX driver / iBoot and is unknown). CHOSEN: ratio 1 (GPU-core instructions per AP instruction while it runs). The core starts at EL1, MMU off, DAIF masked, at the LC_UNIXTHREAD pc translated to its load address, when the AP writes RUN (bit 4) to gfx-asc CPU_CONTROL (+0x44); its MMIO goes to its own (empty, logged) address space. r98: bootTags PTPB = 0x912004000 (= sgx gfx-shared-region-base) so the firmware's L1 is the table the AP's UAT code edits.","firmware":"runs/agx/armfw_g12p.bin","carveBase":"0x910000000","carveSize":"0x2000000","bootArg":"0x0","ratio":1,"bootTags":{"PTPB":"0x912004000","PTPS":"0x100000","GptB":"0x913000000","PplB":"0x913004000"},"midr":"0x611F0150"},"spmiModel":{"note":"SPMI bus 0 (compatible spmi,t8015) with the power chip (pmu,avus) at slave 15. Registers as in the driver AppleT8015SPMIController and Linux drivers/spmi/spmi-apple-controller.c: window 0 +0 queue status (bit 24 response queue empty, bit 8 request queue empty), +4 request, +8 response; interrupt banks: masks +0x20, status +0x60, 9 words. irqs: the interrupt number for a waiting response is spmi0 interrupts[0] = 192 (bank 6 bit 0), the bus's own line is AIC 239 (interrupts[1]). The chip's clock is a 48-bit counter of 1/32768 s at info-rtc.","node":"spmi0","irq":239,"rspInt":192,"slave":15,"rtc":"0x1102"},"mccModel":{"note":"AppleT8030MemCacheController::_mccWaitForWaysPwrOn writes the target way count to mcc reg#1 +0x1c00 and polls +0x1c04 until data ways (bits 14:10) and tag ways (bits 9:5) equal it. The model powers ways on at once. Planes are 0x40000 apart; the target is written once with broadcast on (plane 0) and each plane status (+0x1c04, +0x41c04, ...) is polled.","window":"mcc#1","wayTarget":"0x1c00","wayStatus":"0x1c04","planeStride":"0x40000"},"buttonsModel":{"note":"CHOSEN (no real N104AP 'buttons' node is mirrored). OFF by default: with enabled=false the ADT and device set are byte-identical to before. When enabled, buildADT adds the root node 'buttons' (phandle 0xf2, the target of smc-pmu's function-pmu_button) so AppleM68Buttons matches, and attachDevices models the gpio controller (Asahi/AppleS5L8960XGPIOIC layout: CFG at 4*pin, DATA bit0, MODE bits3:1 (2 hi,3 lo,4 up,5 dn,6 any,7 off), GRP bits18:16, per-group IRQ status at 0x800+0x40*grp+4*word, write-1-to-clear; group irq = gpio node interrupts[grp]). Buttons are active-low. 'hold' (Power) is a GPIO button here; on silicon it arrives through smc-pmu (SMC notification, not modelled). machine.dev.buttons.press(name, down) drives them; latch buttons (ringer switch) flip on each down.","enabled":true,"phandle":"0xf2","pmpReplyDelay":2000,"gpioPhandle":"0x23","gpioIrqs":[131,132,133,134,135,136,137],"buttons":[{"name":"hold","pin":19,"label":"Power"},{"name":"volup","pin":16,"label":"Vol+"},{"name":"voldown","pin":17,"label":"Vol-"},{"name":"ringerab","pin":18,"label":"Mute","latch":true}]},"spmiModel1":{"note":"SPMI bus 1, same controller as bus 0. Only the modem's power chip (baseband-spmi, slave 13) is listed; it is not modelled and never acknowledges, like a modem without power. Bus line: AIC 244.","node":"spmi1","irq":244,"rspInt":192,"slave":-1},"pcieModel":{"note":"PCI Express host of the A13 with only the modem's port 3, as in Apple's device tree. No link comes up. iOS assumes an iPhone 11 has a modem (libTelephonyUtilDynamic's table), and CommCenter restarts for ever unless Apple's modem driver publishes itself, which needs this host.","node":"apcie","darts":["dart-apcie3"],"ports":[3]},"touchModel":{"note":"The touch screen controller on SPI bus 1 (multi-touch). Its interrupt is pin 34 of the AOP GPIO block, reset is pin 197 and chip select pin 95 of the main GPIO block.","node":"spi1","irq":445,"gpioNode":"aop-gpio","gpioIrqs":[196,197,198,199,200,201,202],"irqPin":34,"dmaChannel":22,"resetPin":197,"csPin":95}};
// The pack as it is in the repository, without Apple's data (build_site.mjs and packcheck.mjs compare and write this text).
const PACK_SOURCE = JSON.stringify(BUILTIN_PACK);
// Apple's device tree and trust cache are read from the user's IPSW and put into the pack before a boot (ipsw_fill.js): in the page when the
// IPSW is dropped; in Node here, from the local files tools/place_assets.py makes (git-ignored, never committed).
const ipswFill = () => typeof IpswFill !== "undefined" ? IpswFill : require("./ipsw_fill.js");
if (typeof module !== "undefined") {
  const fs = require("fs"), dt = __dirname + "/devicetree-n104ap.bin", tc = __dirname + "/../rootfs/trustcache-18H17.bin";
  if (fs.existsSync(dt) && fs.existsSync(tc)) ipswFill().fill(BUILTIN_PACK, fs.readFileSync(dt), fs.readFileSync(tc));
}
const KC_VIRT_BASE = BigInt(BUILTIN_PACK.memory.kernelVirtBase);
const KC_PHYS_BASE = BigInt(BUILTIN_PACK.memory.kernelPhysBase);   // this kernelcache's expected load base: its early
                                     // page tables map VA->PA for exactly this placement
                                     // (proven 2026-11-26: the L2 descriptor output is the
                                     // same constant no matter where the image is loaded;
                                     // at 0x800004000 the post-MMU jump lands 16 MB off)
const MANAGED_RAM = 0xC0000000n;                                    // RAM the kernel may use (see writeBootArgs: memSize)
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
// An empty CHRP NVRAM image: one free partition (0x7F, "wwwwwwwwwwww") covering `size` bytes.
function chrpEmptyImage(size) {
  const b = new Uint8Array(size).fill(0xFF);
  b[0] = 0x7F; b[2] = (size / 16) >> 8; b[3] = (size / 16) & 0xFF;
  for (let i = 0; i < 12; i++) b[4 + i] = 0x77;
  let c = b[0]; for (let i = 2; i < 16; i++) { c += b[i]; if (c > 0xFF) c = (c + 1) & 0xFF; }
  b[1] = c; return b;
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
// Hardware buttons (pack.buttonsModel.enabled, on since r155): the root node AppleM68Buttons matches (IONameMatch "buttons").
// Per button: function-button_<name> = <gpio phandle, 'GPIO', pin, flags> (the same encoding as ans' function-spi0_*_config),
// and interrupts = <pin, 0> pairs on the gpio controller, one per button-names entry (index = button index).
function buttonsNode(pack) {
  const bm = pack.buttonsModel; if (!bm || !bm.enabled) return [];
  const u32s = a => { const b = new Uint8Array(4 * a.length), dv = new DataView(b.buffer); a.forEach((v, i) => dv.setUint32(4 * i, v >>> 0, true)); return b; };
  const names = bm.buttons.map(x => x.name), gp = Number(bm.gpioPhandle);
  const props = [
    adtProp("AAPL,phandle", adtU32(Number(bm.phandle))),
    adtProp("interrupt-parent", adtU32(gp)),
    adtProp("interrupts", u32s(bm.buttons.flatMap(x => [x.pin, 0]))),
    adtProp("button-names", adtStr(names.join("\0"))),
  ];
  // From Apple's N104 tree. MobileGestalt's HomeButtonType: 2 = no home button, which is how SpringBoard picks its layout and gestures.
  props.push(adtProp("home-button-type", adtU32(2)), adtProp("opposed-power-vol-buttons", adtU32(1)));
  for (const x of bm.buttons) props.push(adtProp("function-button_" + x.name, u32s([gp, 0x4750494f, x.pin, 0])));
  return [adtNode("buttons", props, [])];
}
function buildADT(pack = BUILTIN_PACK, tcAddr = 0n, tcSize = 0n, sepfw = null) {
  ipswFill().check(pack);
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
  // H-AIC: when the pack carries the real N104AP aic properties, the node is built from them verbatim
  // (device_type "interrupt-controller", aic-version 2, both reg windows, ipid-mask, ...); only the
  // phandle stays the pack's, so every interrupt-parent reference keeps pointing at it.
  const aic = pack.aic.realProps ? adtNode(pack.aic.name, [
    ...pack.aic.realProps.map(e => adtProp(e.name, Uint8Array.from(e.hex.match(/../g) || [], h => parseInt(h, 16)))),
    adtProp("AAPL,phandle", adtU32(pack.aic.phandle)),
  ], []) : adtNode(pack.aic.name, [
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
  // carveout it hands the IOP; the emulator itself plays the IOP behind the mailbox. The carveouts
  // are DRAM below or above the RAM the kernel manages (firmwareRegions, buildBootArgs).
  const regionFill = new Map((pack.iopRegions || []).map(r => [r.nub, r]));
  const hexBytes = h => { const b = new Uint8Array(h.length / 2); for (let i = 0; i < b.length; i++) b[i] = parseInt(h.substr(i * 2, 2), 16); return b; };
  const u64le = v => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(v), true); return b; };
  const omit = new Set(((pack.omitNodes || {}).paths) || []);
  const mirror = (n, path = n.name) => {
    const fill = regionFill.get(n.name);
    const dropProps = new Set(((pack.omitProps || {})[n.name]) || []);
    const props = n.props.filter(p => p.name !== "name" && !dropProps.has(p.name)).map(p => {
      if (fill && p.name === "region-base") return adtProp(p.name, u64le(fill.base));
      if (fill && p.name === "region-size") return adtProp(p.name, u64le(fill.size));
      return adtProp(p.name, hexBytes(p.hex));
    });
    for (const e of ((pack.iBootAddedProps || {})[n.name] || [])) props.push(adtProp(e.name, hexBytes(e.hex)));
    return adtNode(n.name, props, n.children.filter(c => !omit.has(path + "/" + c.name)).map(c => mirror(c, path + "/" + c.name)));
  };
  // Real N104AP arm-io properties carried verbatim (H-ARMIO): drivers read them unconditionally
  // (usbphy-frequency is cast to OSData without a NULL check; a missing one crashed the boot).
  // Values iBoot fills into arm-io placeholders (or adds), each documented as CHOSEN in the pack (PACK.md):
  // an entry replaces the extraProps property of the same name, or is added.
  const filled = new Map((((pack.iBootFilledProps || {})['arm-io']) || []).map(e => [e.name, e]));
  for (const p of (pack.armIo.extraProps || [])) { const q = filled.get(p.name) || p; filled.delete(p.name); armIoProps.push(adtProp(q.name, Uint8Array.from(q.hex.match(/../g) || [], h => parseInt(h, 16)))); }
  for (const q of filled.values()) armIoProps.push(adtProp(q.name, Uint8Array.from(q.hex.match(/../g) || [], h => parseInt(h, 16))));
  const armIo = adtNode(pack.armIo.name, armIoProps, [uart0, aic, timer, ...(pack.armIoMirror || []).filter(n => !omit.has(n.name)).map(n => mirror(n))]);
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
    // r19: real iBoot preloads the SEP firmware and asks the kernel to boot it (real N104AP ADT: chosen/sepfw-load-at-boot = 1).
    ...(sepfw ? [adtProp("sepfw-load-at-boot", adtU32(1))] : []),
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
    ...(pack.chosenEnv || []).map(p => adtProp(p.name, p.string !== undefined ? adtStr(p.string) : p.hex !== undefined ? Uint8Array.from(p.hex.match(/../g), h => parseInt(h, 16)) : adtU32(p.value))),
    // iBoot publishes the panel's scale and rotation here. libMobileGestalt reads IODeviceTree:/chosen display-scale
    // (default 0) and display-rotation for "main-screen-scale"; BackBoard's BKMainDisplayScaleFromMobileGestalt raises
    // NSInternalInconsistencyException ("MainScreenScale is not valid: 0.000000") and aborts backboardd when it is 0.
    // iPhone 11 (N104): 828x1792 pixels at 2x.
    ...(pack.chosenEnv && pack.chosenEnv.some(p => p.name === "display-scale") ? [] : [adtProp("display-scale", adtU32(2)), adtProp("display-rotation", adtU32(0))]),
    // Board number (BuildManifest ApBoardID), the IPSW's iBoot version, and network addresses. The addresses are made up
    // (locally administered): MobileGestalt answers WifiAddress, BluetoothAddress and EthernetMacAddress from them.
    adtProp("board-id", adtU32(4)), adtProp("firmware-version", adtStr("iBoot-6723.140.2".padEnd(255, "\0"))),
    ...[["wifi0", 1], ["bluetooth0", 2], ["ethernet0", 3]].map(([k, v]) => adtProp("mac-address-" + k, Uint8Array.of(0x02, 0xFA, 0xCE, 0xDE, 0x00, v))),
    // /chosen/root-matching: real iBoot writes the root-volume
    // matching dictionary here (an XML plist dict) before handoff.
    // IOFindBSDRoot unserializes it and waits on it directly —
    // {IOProviderClass: IOMedia, IOPropertyMatch: {UUID: <boot
    // volume UUID>}} — and the APFS volume media matches it when
    // it registers. Without the property the kernel falls back to
    // the legacy boot-uuid-media IOResources wait, which nothing
    // publishes on iOS (there is no AppleFileSystemDriver in the
    // iOS kernel collection), so the root-device wait never
    // returns (stage-5 f415-f445). The UUID is the pack's boot-uuid
    // /chosen value, so the two properties can never disagree.
    ...(pack.chosenEnv || []).filter(p => p.name === "boot-uuid" && p.string !== undefined).map(p => adtProp("root-matching", adtStr('<dict><key>IOProviderClass</key><string>IOMedia</string><key>IOPropertyMatch</key><dict><key>UUID</key><string>' + p.string + '</string></dict></dict>'))),
    // H-NVRAM: iBoot's NVRAM handoff (size + proxy image). The image is generated from the pack
    // description: one free CHRP partition (sig 0x7F) spanning the whole NVRAM.
    ...(pack.chosenBlobs ? [adtProp("nvram-total-size", Uint8Array.from(pack.chosenBlobs["nvram-total-size"].match(/../g), h => parseInt(h, 16))), adtProp("nvram-proxy-data", chrpEmptyImage(pack.chosenBlobs["nvram-proxy-data"].chrpEmpty))] : []),
    // iBoot forwards the SSV root hash it verified from the OS image4
    // ('SystemVolume' component, the .root_hash im4p payload) as
    // /chosen/system-volume-auth-blob; nx_kernel_mount's
    // import_iboot_forwarded_roothash fails the whole mount without it
    // (stage-5 f409/f410).
    ...(pack.chosenAuthBlob ? [adtProp("system-volume-auth-blob", Uint8Array.from(pack.chosenAuthBlob.match(/../g), h => parseInt(h, 16)))] : []),
  ], [lockRegs, ...(pack.trustCacheHex ? [adtNode("memory-map", [adtProp("TrustCache", concatBytes([adtU64(tcAddr), adtU64(tcSize)])), ...(sepfw ? [adtProp("SEPFW", concatBytes([adtU64(sepfw.addr), adtU64(sepfw.size)]))] : [])], [])] : [])]);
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
  // /defaults: values the kernel looks up by name (PE_get_default), carried from the n104ap device tree.
  // Its "serial-device" property carries the console UART's
  // AAPL,phandle. The serial console itself is enabled by the
  // debug=0xa boot-arg (DB_PRT|DB_KPRT) and by the uart0 node's name
  // + "uart-1,samsung" compatible, which the kernel's PE serial init
  // matches by string (stage-5 frontier 22).
  const defaults = adtNode(pack.defaults.name, [
    adtProp("serial-device", adtU32(pack.uart.phandle)),
    // kern.maxvnodes (5,700): the kernel reads it here and falls back to 1,024 open files for the whole system, which first boot exhausts (r146).
    // Real /defaults properties carried verbatim (H-IORANGES: pmap-io-ranges is the PPL's list of
    // I/O ranges it protects; IOMMU drivers (SART, DART) panic if their registers are not in it).
    ...(pack.defaults.extraProps || []).map(e => adtProp(e.name, Uint8Array.from(e.hex.match(/../g) || [], h => parseInt(h, 16)))),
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
    // Identity strings iBoot fills in from the device's manufacturing data (32-byte NUL-padded, as on a real ADT). The kernel
    // publishes serial-number as IOPlatformSerialNumber; libMobileGestalt's SerialNumber answer (cloudd asserts on it) and
    // the model/region keys come from these. Values are made up: this machine has no real serial.
    ...[["serial-number", "FAKEDEV00001"], ["mlb-serial-number", "FAKEDEV00001MLB01"], ["region-info", "LL/A"], ["model-number", "MWLT2"], ["regulatory-model-number", "A2111"]]
      .map(([k, v]) => { const b = new Uint8Array(32); for (let i = 0; i < v.length; i++) b[i] = v.charCodeAt(i); return adtProp(k, b); }),
    // iBoot fills in platform-name; MobileGestalt's HardwarePlatform is this string. Without it CoreVideo's pixel format table
    // compares a null string and mediaserverd crashes at every start. The others are in Apple's N104 tree as they stand here.
    adtProp("platform-name", adtStr("t8030".padEnd(31, "\0"))), adtProp("target-type", adtStr("N104")),
    adtProp("manufacturer", adtStr("Apple Inc.")), adtProp("device_type", adtStr("bootrom")), adtProp("secure-root-prefix", adtStr("md")),
    adtProp("#address-cells", adtU32(pack.deviceTree.rootAddressCells)),
    adtProp("#size-cells", adtU32(pack.deviceTree.rootSizeCells)),
  ], [chosen, memory, cpus, armIo, defaults, options, ...(pack.filesystemsMirror ? [mirror(pack.filesystemsMirror)] : []), ...(pack.rootMirror || []).map(n => mirror(n)), ...buttonsNode(pack)]);
  return root;
}

// ---- boot_args (arm64, revision 2) ----
/** Every firmware region the device tree names, as [nub, base, size]: iopRegions, and what iBoot adds to a nub (region-base/size,
 * segment-ranges: 32-byte entries {phys, iova, remap, size:32, flags:32}, the ones RTBuddy maps). */
function firmwareRegions(pack) {
  const out = (pack.iopRegions || []).map(r => [r.nub, BigInt(r.base), BigInt(r.size)]);
  for (const [nub, props] of Object.entries(pack.iBootAddedProps || {})) {
    if (!Array.isArray(props)) continue;
    const words = name => { const p = props.find(q => q.name === name); return p ? (p.hex.match(/.{16}/g) || []).map(h => BigInt("0x" + h.match(/../g).reverse().join(""))) : []; };
    const [base] = words("region-base"), [size] = words("region-size"), seg = words("segment-ranges");
    if (base !== undefined) out.push([nub, base, size || 0n]);
    for (let i = 0; i + 3 < seg.length; i += 4) out.push([nub, seg[i], seg[i + 3] & 0xFFFFFFFFn]);
  }
  return out;
}

function buildBootArgs(m, bootArgsAddr, adtAddr, adtLen, topOfKernelData, pack = BUILTIN_PACK, opts = {}) {
  const L = pack.bootArgs.layout;            // field offsets (boot.h rev 2), from the pack
  // f483: when the static trust cache is handed over, the boot_args
  // linear-map anchor sits at the BASE of the EXTRADATA gap below the
  // kernel image (pack.memory.anchorGap), not at the image base — the
  // way iBoot anchors it when it places EXTRADATA below the kernel.
  // phystokv is invariant under the consistent shift (the delta cancels
  // in every translation, deviceTreeP included), but the kernel's
  // pa_index base becomes physBase, so the trust cache at the gap base
  // is inside the PVH coverage while its VA is below segLOWEST — the
  // two constraints that are mutually exclusive with the anchor at the
  // image base (stage-5 f479-f483). The shift preserves the pair's
  // congruence (physBase = virtBase mod 2 MiB); an incongruent shift
  // kills locore's initial page tables (f482).
  const anchorGap = pack.trustCacheHex && pack.memory.anchorGap ? BigInt(pack.memory.anchorGap) : 0n;
  const virtBase = BigInt(pack.memory.kernelVirtBase) - anchorGap, physBase = BigInt(pack.memory.kernelPhysBase) - anchorGap;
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
  // memSize counts from physBase, so the RAM the kernel manages ends at physBase + memSize. With the anchor shift physBase sits
  // anchorGap below DRAM's base, so memSize must shrink by the same amount: otherwise the kernel's RAM ran 8 MiB past DRAM's end
  // and over the framebuffer at 0x9_0000_0000, and in graphics mode the kernel handed the boot-logo pages out as ordinary memory
  // (screen turned to noise at ~6.5e10; r142).
  // The kernel gets the first 3 GiB of the 4 (r144). iOS fills whatever RAM it manages with cached files, and a WebAssembly core cannot hold all 4 GiB: its
  // address space is 4 GiB for everything, so boots died of "out of memory" at ~1.93e11, before SpringBoard. memSizeActual still says 4 GiB, the real size.
  const managed = BigInt(pack.memory.memSize) < MANAGED_RAM ? BigInt(pack.memory.memSize) : MANAGED_RAM;
  w64(L.memSize, BigInt(pack.memory.dramBase) + managed - physBase);  // memSize
  // The kernel maps every firmware region for good. One inside its own RAM gets handed out as free memory too, and the
  // boot panics ("page is not free") whenever a page table lands there.
  for (const [nub, base, size] of firmwareRegions(pack)) {
    if (base < BigInt(pack.memory.dramBase) + managed && base + size > physBase) throw new Error(nub + ": firmware region 0x" + base.toString(16) + " is inside the kernel's RAM");
  }
  w64(L.topOfKernelData, topOfKernelData);   // topOfKernelData
  // Video (at L.video, 48 bytes; Boot_Video: baseAddr, display, rowBytes, width, height, depth).
  // All zero = no framebuffer (serial only). With a framebuffer, iBoot hands the kernel a
  // linear 32-bpp panel carved out above the RAM the kernel manages (memSize), as iBoot does.
  const fb = opts && opts.framebuffer;
  if (fb) {
    w64(L.video + 0, BigInt(fb.base)); w64(L.video + 8, BigInt(fb.display ?? 0));   // v_display 0: text console (the kernel draws); 1: graphics (iBoot's logo stays)
    w64(L.video + 16, BigInt(fb.width * 4));
    w64(L.video + 24, BigInt(fb.width)); w64(L.video + 32, BigInt(fb.height)); w64(L.video + 40, BigInt(32 | (1 << 16)));
  }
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
function stageIBoot(m, bytes, parsed, log, pack = BUILTIN_PACK, opts = {}) {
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
  let adt;
  if (pack.trustCacheHex) {
    // f469/f483: the static trust cache handoff. Real iBoot loads
    // the OS trust cache into DRAM and records it in
    // /chosen/memory-map; AMFI's boot load consumes it from there
    // (without it there is no trust cache to match launchd's CDHash
    // and exec fails signature validation). The payload rides in the
    // pack (trustCacheHex: the IPSW TrustCache component's IM4P
    // payload). Memory-map images are EXTRADATA: the kernel's parser
    // requires the region's VA below segLOWEST, and the bootstrap
    // page-lockdown walk requires its PA at or above boot_args
    // .physBase (its pa_index base). Both hold at once only with the
    // anchor at the base of an EXTRADATA gap below the image
    // (buildBootArgs shifts the anchor by pack.memory.anchorGap when
    // the handoff is present), so the TC sits at the gap base —
    // kernelPhysBase - anchorGap — and the recorded size is the
    // page-padded payload length.
    const tcHex = pack.trustCacheHex;
    const tcPayload = new Uint8Array(tcHex.length / 2);
    for (let i = 0; i < tcPayload.length; i++) tcPayload[i] = parseInt(tcHex.substr(i * 2, 2), 16);
    // f486: the kernel's Image4 validator consumes the region as a
    // SERIALIZED trust cache — [u32 module count][u32 module
    // offsets][modules] — not the bare v1 payload (handing it the
    // bare payload makes it read the payload's UUID as module
    // offset[0] and panic "trust cache module 0 too short for
    // header"). iBoot serializes the caches it loads into this
    // framing; do the same around the verified IPSW payload: one
    // module at offset 8 (8 + 0x18 + 2369*0x16 = the payload end,
    // exactly). AMFI's later load consumes module 0 via the pointer
    // the validator records.
    // krnl11-sh: opts.extraTrustCache (a v1 module from shell/build_tc.py, carrying only the CDHashes of
    // our own binaries) rides as module 1 of the same serialized frame — the static lookup walks every
    // module. The IPSW module stays module 0, byte for byte; without the option the frame is unchanged.
    const mods = [tcPayload, ...(opts.extraTrustCache ? [opts.extraTrustCache] : [])];
    const hdr = 4 + 4 * mods.length;
    const tcBytes = new Uint8Array(hdr + mods.reduce((n, x) => n + x.length, 0));
    const tcDv = new DataView(tcBytes.buffer);
    tcDv.setUint32(0, mods.length, true);
    for (let i = 0, o = hdr; i < mods.length; o += mods[i].length, i++) { tcDv.setUint32(4 + 4 * i, o, true); tcBytes.set(mods[i], o); }
    if (opts.extraTrustCache) log("iBoot: trust cache module 1: " + new DataView(opts.extraTrustCache.buffer, opts.extraTrustCache.byteOffset).getUint32(20, true) + " extra CDHash(es)");
    const tcAddr = BigInt(pack.memory.kernelPhysBase) - BigInt(pack.memory.anchorGap);
    const tcSize = align(BigInt(tcBytes.length));
    // r19: SEP firmware preload (the opaque IM4P bytes, supplied by the caller — never part of the pack). Placed in
    // the same EXTRADATA gap as the trust cache at pack.sepFirmware.gapOffset, recorded as /chosen/memory-map/SEPFW.
    let sepfw = null;
    if (opts.sepFirmware && pack.sepFirmware && pack.sepFirmware.placement === 'afterADT') {
      // r33: the SEPFW region must stay mapped after arm_vm_init's TTBR1 switch (AppleSEPFirmware copies the
      // userspace-loaded image into it through its static VA). Only the TrustCache range of the gap below the
      // kernel survives that switch; the boot-data region [boot_args, top_of_kernel_data) is always mapped, so
      // the image follows the ADT and top_of_kernel_data covers it. The ADT size does not depend on the address.
      const size = align(BigInt(opts.sepFirmware.length));
      const adtLen = BigInt(buildADT(pack, tcAddr, tcSize, { addr: 0n, size }).length);
      const addr = align(adtAddr + adtLen);
      m.loadBytes(addr, opts.sepFirmware); sepfw = { addr, size };
      log("iBoot: SEP firmware " + opts.sepFirmware.length + " bytes at phys 0x" + addr.toString(16) + " (after the ADT)");
      m.sepfwRegion = sepfw;   // the SEPFW range the SEP's DART maps (the ROM model reads the booted IMG4 there)
    } else if (opts.sepFirmware && pack.sepFirmware) {
      const addr = tcAddr + BigInt(pack.sepFirmware.gapOffset), size = align(BigInt(opts.sepFirmware.length));
      if (addr + size > BigInt(pack.memory.kernelPhysBase)) throw new Error("SEP firmware does not fit the anchor gap");
      m.loadBytes(addr, opts.sepFirmware); sepfw = { addr, size };
      log("iBoot: SEP firmware " + opts.sepFirmware.length + " bytes at phys 0x" + addr.toString(16));
    }
    adt = buildADT(pack, tcAddr, tcSize, sepfw);
    if (sepfw && pack.sepFirmware.placement === 'afterADT') opts._dataEnd = sepfw.addr + sepfw.size;
    m.loadBytes(tcAddr, tcBytes);
    log("iBoot: static trust cache " + tcBytes.length + " bytes at phys 0x" + tcAddr.toString(16) + " (recorded size " + tcSize.toString() + ")");
  } else {
    adt = buildADT(pack);
  }
  let topOfKernelData = align(adtAddr + BigInt(adt.length));
  if (opts._dataEnd && opts._dataEnd > topOfKernelData) topOfKernelData = opts._dataEnd;
  m.loadBytes(adtAddr, adt);
  buildBootArgs(m, bootArgsAddr, adtAddr, adt.length, topOfKernelData, pack, opts);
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
// iPhone 11 (N104) panel: 828x1792, 32 bpp, carved out at 0x9_0000_0000 just above the kernel's memSize.
const FRAMEBUFFER_N104 = { base: 0x900000000, width: 828, height: 1792, display: 1 };   // display 1: graphics, as iBoot hands over with its Apple logo on screen
function bootKernel(m, bytes, log, pack = BUILTIN_PACK, opts = {}) {
  ipswFill().check(pack);
  // H-CLOCK: the generic-timer rate is a pack constant (pack.timing.ticksPerInsn).
  // Set it before any stage runs — the kernel reads CNTVCT from the first instructions.
  if (pack.timing && pack.timing.ticksPerInsn && m.setTicksPerInsn) m.setTicksPerInsn(pack.timing.ticksPerInsn);
  if (pack.timing && pack.timing.tickDiv && m.setTickDiv) m.setTickDiv(pack.timing.tickDiv);
  if (typeof process !== "undefined" && process.env && process.env.TPI && m.setTicksPerInsn) m.setTicksPerInsn(+process.env.TPI);
  if (typeof process !== "undefined" && process.env && process.env.TPD && m.setTickDiv) m.setTickDiv(+process.env.TPD);
  if (pack.idleLoop && pack.idleLoop.pc && m.setIdlePc) m.setIdlePc(BigInt(pack.idleLoop.pc));
  const parsed = stageBootROM(m, bytes, log);
  stageLLB(m, log, pack);
  return stageIBoot(m, bytes, parsed, log, pack, opts);
}

if (typeof module !== "undefined") module.exports = { parseMachO, buildADT, buildBootArgs, bootKernel, stageBootROM, stageLLB, stageIBoot, KC_PHYS_BASE, KC_VIRT_BASE, BUILTIN_PACK, FRAMEBUFFER_N104, PACK_SOURCE };
