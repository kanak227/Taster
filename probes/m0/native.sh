# Do packages with native code install when only the npm registry is reachable?
. probes/m0/lib.sh
setup
for p in bcrypt@5.1.1 bcrypt@6.0.0 sharp@0.33.5; do
  d=$W/$(echo "$p" | tr '@.' '--'); mkdir "$d"; echo '{"name":"p","version":"1.0.0"}' > "$d/package.json"
  chown -R "$U" "$d"; cd "$d"; n=${p%@*}
  plain npm install "$p" --ignore-scripts --no-audit --no-fund > /dev/null 2>&1; c0=$?
  [ $c0 -eq 0 ] || { echo "RESULT $p download=FAILED"; bad=1; continue; }
  a=$(now_ms); watched "$n" timeout 80 npm rebuild --dangerously-allow-all-scripts > build.out 2>&1; c1=$?; b=$(now_ms)
  plain node -e "require('$n')" > /dev/null 2>&1; c2=$?
  echo "RESULT $p download=$c0 rebuild=$c1 time=$((b-a))ms loads=$c2"
  [ $c1 -eq 0 ] || tail -8 build.out | cut -c1-200 | sed 's/^/  | /'
done
[ -z "$bad" ]
