# Do the output folder and a long summary survive a failing check? This one fails on purpose.
mkdir -p out-report
echo '{ "schema": 1, "verdict": "untested", "notes": ["probe"] }' > out-report/report.json
echo '::sandbox-summary::'
echo '## Taster probe: this check fails on purpose'
i=1
while [ $i -le 900 ]; do
  echo "- line $i of 900 ........................................................................"
  i=$((i+1))
done
echo '::end-sandbox-summary::'
echo '::notice file=README.md,line=1::probe annotation'
exit 1
