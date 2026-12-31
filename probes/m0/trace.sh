# Can strace follow npm as a limited user, how slow is it, and does it see renamed bait?
. probes/m0/lib.sh
setup
mkdir -p "$H/.aws"; echo "fake-$(node -p 'Math.random()')" > "$H/.aws/credentials"
chown -R "$U" "$H/.aws"
cd "$W"

watched whoami id && echo "RESULT strace_u=ok" || echo "RESULT strace_u=FAILED"

watched bait node -e '
  const fs = require("fs"), b = process.env.HOME + "/.aws/credentials";
  fs.closeSync(fs.openSync(b));
  fs.symlinkSync(b, "alias"); fs.closeSync(fs.openSync("alias"));
  fs.renameSync(b, "moved"); fs.closeSync(fs.openSync("moved"));'
echo "--- bait trace"; grep -E 'credentials|alias|moved' "$LOGS/bait.log" | tail -20
echo "RESULT bait_seen=$(grep -c '.aws/credentials' "$LOGS/bait.log")"

plain sh -c 'echo "{\"name\":\"p\",\"version\":\"1.0.0\"}" > package.json'
plain npm install esbuild@0.25.0 core-js@3.40.0 typescript@5.7.3 --ignore-scripts --no-audit --no-fund \
  || { echo "RESULT download=FAILED"; exit 1; }

i=1
while [ $i -le 3 ]; do
  a=$(now_ms); plain npm rebuild --dangerously-allow-all-scripts > /dev/null 2>&1; c0=$?
  b=$(now_ms); STRACE_EXTRA= watched rebuild npm rebuild --dangerously-allow-all-scripts > /dev/null 2>&1; c1=$?
  c=$(now_ms); STRACE_EXTRA=--seccomp-bpf watched fast npm rebuild --dangerously-allow-all-scripts > /dev/null 2>&1; c2=$?
  d=$(now_ms)
  echo "RESULT rebuild round=$i plain=$((b-a))ms/$c0 strace=$((c-b))ms/$c1 seccomp=$((d-c))ms/$c2"
  i=$((i+1))
done
echo "RESULT lines strace=$(wc -l < "$LOGS/rebuild.log") seccomp=$(wc -l < "$LOGS/fast.log")"
echo "--- scripts started"; grep execve "$LOGS/rebuild.log" | grep -E 'install.js|postinstall' | head -5
