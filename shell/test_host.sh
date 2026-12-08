#!/bin/sh
# Host tests: the Linux build of krnl11-sh against expected output. Exit status = number of failures.
cd "$(dirname "$0")"; S=./out/krnl11-sh-host; [ -x $S ] || ./build.sh >/dev/null
T=$(mktemp -d); fail=0
t() { exp=$(printf '%b' "$2"); got=$(cd $T && "$OLDPWD/$S" -c "$1" 2>&1); if [ "$got" = "$exp" ]; then echo "ok   $1"; else echo "FAIL $1"; echo "  want: $exp"; echo "  got:  $got"; fail=$((fail+1)); fi; }
t 'echo hi | cat' 'hi'
t 'echo one two | tr a-z A-Z | wc -w' '2'
t 'false; echo $?' '1'
t 'ls /nonexistent 2>/dev/null; echo $?' '2'
t 'nosuchcmd; echo $?' 'krnl11-sh: nosuchcmd: command not found\n127'
t 'true && echo A || echo B; false && echo C || echo D' 'A\nD'
t 'X=1; echo b$X; X=2 && echo "$X"; unset X; echo [$X]' 'b1\n2\n[]'
t "echo 'a \$b' \"c d\" e\\\\ f" 'a $b c d e\\ f'
t 'echo a > f; echo b >> f; cat < f' 'a\nb'
t 'ls /nonexistent 2>e; wc -l < e' '1'
t 'echo x >&2' 'x'
t 'sh -c "exit 7"; echo $?' '7'
t 'sh -c "kill -9 \$\$"; echo $?' '137'
t 'type cd ls' 'cd is a shell builtin\nls is /usr/bin/ls (external binary)'
t 'cd /; pwd' '/'
t 'export K=v; env | grep ^K=' 'K=v'
t '| x' 'krnl11-sh: syntax error'
t 'PATH=/x; type echo; echo hi; cat f2 2>/dev/null; echo $?' 'echo is a krnl11-sh fallback builtin (no binary on PATH)\nhi\n1'
got=$(printf 'echo piped\nexit 3\n' | $S); rc=$?
[ "$got" = piped ] && [ $rc = 3 ] && echo "ok   stdin script, exit 3" || { echo "FAIL stdin script ($got, $rc)"; fail=$((fail+1)); }
rm -rf $T; echo "$fail failure(s)"; exit $fail
