# Does npm rebuild run install scripts that nobody approved?
. probes/m0/lib.sh
setup
cd "$W"
mkdir dep app
cat > dep/package.json <<'J'
{ "name": "probe-dep", "version": "1.0.0", "scripts": { "postinstall": "node mark.js" } }
J
echo 'require("fs").writeFileSync("ran.txt", "yes")' > dep/mark.js
echo '{ "name": "app", "version": "1.0.0" }' > app/package.json
chown -R "$U" dep app
(cd dep && plain npm pack --silent) && mv dep/probe-dep-1.0.0.tgz app/
cd app
plain npm install ./probe-dep-1.0.0.tgz --ignore-scripts --no-audit --no-fund || { echo "RESULT install=FAILED"; exit 1; }
R=node_modules/probe-dep/ran.txt
try() { rm -f "$R"; n=$1; shift; plain "$@"; c=$?; [ -f "$R" ] && s=RAN || s=not-run; echo "RESULT $n=$s exit=$c"; }
try rebuild npm rebuild probe-dep
try rebuild_allow_all npm rebuild probe-dep --dangerously-allow-all-scripts
echo "--- lockfile entry"; grep -A5 probe-dep-1.0.0.tgz package-lock.json
rm -rf node_modules
plain npm ci --ignore-scripts --no-audit --no-fund && echo "RESULT ci_local_tarball=ok" || echo "RESULT ci_local_tarball=FAILED"
