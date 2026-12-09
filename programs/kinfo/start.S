// Entry: the kernel starts us with sp -> argc, argv[], NULL, envp[], NULL (no dyld, LC_UNIXTHREAD).
#if defined(__aarch64__)
    .globl _start
_start:
    ldr x0, [sp]            // argc
    add x1, sp, #8          // argv
    add x2, x1, x0, lsl #3
    add x2, x2, #8          // envp
    and sp, x1, #~15        // 16-byte align
    bl _kmain
    mov x16, #1             // exit(status)
    svc #0x80
    brk #1
#else
    .globl _start
_start:
    mov (%rsp), %rdi
    lea 8(%rsp), %rsi
    lea 8(%rsi,%rdi,8), %rdx
    and $-16, %rsp
    call kmain
    mov %eax, %edi
    mov $60, %eax
    syscall
#endif
