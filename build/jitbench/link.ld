ENTRY(_start)
SECTIONS {
  . = 0x800000000;
  .text : { *(.text.start) *(.text*) }
  . = ALIGN(0x10000);
  .rodata : { *(.rodata*) }
  .data : { *(.data*) }
  .bss : { *(.bss*) *(COMMON) }
}
