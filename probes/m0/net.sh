# When a host is blocked, does the trace show its name?
. probes/m0/lib.sh
setup
cd "$W"
cat > net.js <<'J'
const net = require('net'), dns = require('dns').promises;
const tcp = (host) => new Promise((r) => {
  const s = net.connect({ host, port: 443, timeout: 8000 });
  s.on('connect', () => { r('connected'); s.destroy(); });
  s.on('timeout', () => { r('timeout'); s.destroy(); });
  s.on('error', (e) => r(e.code));
});
(async () => {
  for (const h of ['registry.npmjs.org', 'example.com', 'example.invalid']) {
    const d = await dns.lookup(h).then((x) => x.address, (e) => e.code);
    console.log(`RESULT host=${h} dns=${d} tcp=${await tcp(h)}`);
  }
  console.log(`RESULT host=192.0.2.1 tcp=${await tcp('192.0.2.1')}`);
})();
J
chown "$U" net.js
watched net node net.js
echo "--- network calls"; grep -E 'connect\(|sendto\(|sendmsg\(|sendmmsg\(' "$LOGS/net.log" | grep -v AF_UNIX | cut -c1-300 | head -40
for h in example.com example.invalid; do
  n=$(echo "$h" | cut -d. -f1); t=$(echo "$h" | cut -d. -f2)
  echo "RESULT name_in_trace $h=$(grep -cE "$n.{1,6}$t" "$LOGS/net.log")"
done
