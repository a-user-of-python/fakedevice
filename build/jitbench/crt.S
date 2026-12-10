    .section .text.start,"ax"
    .globl _start
_start:
    movz x9, #0x8, lsl #32
    add  x9, x9, #0x100, lsl #12
    mov  sp, x9
    bl   run
    hlt  #0
