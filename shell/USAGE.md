# Using krnl11-sh

krnl11-sh is the shell of the emulated iPhone. When the phone boots, launchd starts it as **root** on the serial
console, and you type commands at the `krnl11# ` prompt. This guide covers getting it onto the image, booting to
the prompt, and what you can type there.

> **Status (2026-12-08):** the shell is built, signed and placed on the disk image, but the boot does not reach it
> yet. launchd stops at MKB_INIT (no system keybag; see the README roadmap, stage 5) before it starts any launchd
> job. Everything below works today on the host build, and works the same on the phone once the keybag lands.

## 1. Build it

You need `clang` and `ld64.lld` (LLVM 18 is what the repo uses) and Python 3.

```bash
shell/build.sh
```

This writes, under `shell/out/`:

| File | What it is |
|---|---|
| `krnl11-sh` | the iPhone binary (arm64, ad-hoc signed) |
| `krnl11.tc` | a trust-cache module holding that binary's CDHash, so iOS will run it |
| `krnl11-sh-host` | the same shell built for Linux, for trying it out and for tests |

The build is reproducible: building twice gives the same CDHash.

## 2. Try it on your computer first

The Linux build behaves the same as the phone build. Only the system-call layer differs.

```bash
shell/out/krnl11-sh-host
```

Run one command line and exit:

```bash
shell/out/krnl11-sh-host -c 'echo hello | tr a-z A-Z'
```

Run the test suite (19 checks):

```bash
shell/test_host.sh
```

## 3. Put it on the phone's disk image

You need the local, never-committed root filesystem image `rootfs/rootfs-18H17.img` (see `kernelcache/PROVENANCE.md`
and the README for how it is obtained).

```bash
python3 tools/author_volumes.py rootfs/rootfs-18H17.img rootfs/volumes-ksh.overlay --krnl11-sh shell/out/krnl11-sh
```

That writes a copy-on-write overlay with:

- the shell at `/private/var/krnl11/bin/sh` (on the Data volume, mode 0755, owner root);
- its launchd job at `/System/Library/LaunchDaemons/com.krnl11.sh.plist`: stdin, stdout and stderr on
  `/dev/console`, started at load, restarted if it exits, run as root.

The pristine image is never modified.

## 4. Boot to the prompt

```bash
CORE=wasm node tools/ksh_boot.cjs
```

The harness boots with that overlay and adds `shell/out/krnl11.tc` to the kernel's trust cache, next to Apple's own
module, which stays unchanged. It waits for `krnl11# `, then types the acceptance commands (`/bin/df`, `/bin/ps`,
`/usr/bin/vm_stat`, `/sbin/mount`, a failing command, a pipeline, a file write). The whole console transcript is
saved to `runs/ksh-transcript.txt`. Until the keybag stage is done it stops with
`no prompt … (boot stopped at MKB_INIT: the keybag frontier)`.

On the website or in the iPad app, the console panel is the phone's serial port: type there once the prompt appears.

## 5. The prompt

```
krnl11# 
[1] krnl11# 
```

The number in brackets is the exit status of the last command when it failed. A successful command shows no
number.

## 6. What you can type

### Running programs

Type a program name and its arguments. The shell looks it up on `PATH`, which defaults to:

```
/usr/bin:/bin:/usr/sbin:/sbin:/usr/libexec:/private/var/krnl11/bin
```

A name containing `/` runs that exact file. These are the real iOS binaries on the image, for example:

```
krnl11# /bin/df
krnl11# ps
krnl11# vm_stat
krnl11# mount
```

### Built-in commands

| Command | What it does |
|---|---|
| `cd [dir]` | change directory (no argument: `$HOME`, which is `/var/root`) |
| `pwd` | print the current directory |
| `export NAME=value` | set a variable and pass it to programs you run |
| `unset NAME` | remove a variable |
| `type name …` | say what `name` runs: an external binary (with its path), a shell built-in, or a fallback |
| `exit [n]` | leave the shell with status `n` (default: the last status). launchd starts a new one |
| `help` | list the built-ins |

`echo`, `cat` and `ls` also have small **fallback** versions inside the shell. They run **only when no real binary
of that name exists on `PATH`**. The iOS image has few command-line tools, so you may meet them. `type` always tells
you which one you get:

```
krnl11# type ls
ls is a krnl11-sh fallback builtin (no binary on PATH)
```

### Combining commands

| Syntax | Meaning |
|---|---|
| `a ; b` | run `a`, then `b` |
| `a && b` | run `b` only if `a` succeeded |
| `a \|\| b` | run `b` only if `a` failed |
| `a \| b \| c` | pipeline: each command's output feeds the next |

### Redirection

| Syntax | Meaning |
|---|---|
| `< file` | read standard input from `file` |
| `> file` | write standard output to `file` (replace it) |
| `>> file` | append standard output to `file` |
| `2> file` | write errors to `file` |
| `2>&1` | send errors where output goes |
| `>&2` or `1>&2` | send output where errors go |

### Quoting and variables

| Syntax | Meaning |
|---|---|
| `'text'` | literal: nothing inside is expanded |
| `"text"` | keeps spaces; `$VAR` and `$?` are expanded inside |
| `\x` | the character `x` literally |
| `$NAME` | the value of a variable (empty if unset) |
| `$?` | the exit status of the previous command |
| `NAME=value` | set a shell variable (on its own on the line or before `;`) |
| `# …` | a comment to the end of the line |

### Exit statuses

`$?` is the real status the program returned. A program killed by signal N reports 128 + N (for example, 137 for
`kill -9`). A name that is not found gives 127; a syntax error gives 2.

## 7. Examples

```
krnl11# ls /nonexistent; echo status=$?
krnl11# ps | cat
krnl11# echo krnl11 > /private/var/krnl11/note.txt; cat /private/var/krnl11/note.txt
krnl11# mount | grep apfs
krnl11# cd /System/Library/LaunchDaemons && pwd
krnl11# export TERM=vt100; echo "$TERM"
```

Files you write under `/private/var` land in the overlay, so they are still there after a reboot on the same
overlay.

## 8. Limits

- No job control (`&`, `fg`, `bg`), no globbing (`*`), no `$(…)`, no `if` / `for` / functions. Real bash and the
  Procursus toolset are the next step after the first prompt (HANDOFF-V5 S6–S7), and the shell hands over to bash
  then.
- Line editing is the kernel terminal's own: Backspace and Ctrl-U work, arrow keys and history do not.
- Ctrl-C interrupts the running program; the shell itself ignores it.
- `NAME=value command` (a variable set for one command only) is not supported: use `export` first.

## 9. Troubleshooting

| You see | Meaning |
|---|---|
| `krnl11-sh: foo: command not found` (status 127) | no `foo` on `PATH`; check with `type foo` or give a full path |
| `krnl11-sh: /path: error 2` | the kernel returned that errno (2 = no such file or directory, 13 = permission denied) |
| `krnl11-sh: syntax error` | an operator with nothing before it, for example a line starting with `\|` |
| no prompt; the boot log ends with `tears in rain` | the keybag frontier, not a shell problem (README roadmap, stage 5) |
| the program is killed right away with no output | most likely code signing: the binary's CDHash is not in a trust cache |
