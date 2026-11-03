set -u
export PATH=/workspace/u1-capture-tools/linux-amd64:$PATH KUBECONFIG=/workspace/u1-private/kubeconfig
p=/run/veyviz-private/capture-proof-$BUILD_ID
c=/run/veyviz-private/capture-$BUILD_ID
chart=/run/veyviz-private/nativechart-$BUILD_ID/veyviz-hub
umask 077
# The surrounding job runs this script only after all strict proof and prechecks pass.
# An explicit inert build substitution is additionally required to be changed by root.
if test "${I1_BACKUP_EFFECT_ENABLED:-ROOT_REQUIRED}" != 'ROOT_REVIEWED_ENABLED'; then printf '78' > "$p/upgrade.status"; exit 0; fi
python3 - <<'PYTIME'
import json,os,pathlib,datetime,re
p=pathlib.Path('/run/veyviz-private/capture-proof-'+os.environ['BUILD_ID']);j=json.loads((p/'current-job.json').read_bytes());stamp=j['startTime'];match=re.fullmatch(r'(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|\+00:00)', stamp);assert match, 'invalid provider start time';start=datetime.datetime.fromisoformat(match.group(1)+(('.'+(match.group(2)+'000000')[:6]) if match.group(2) else '')+match.group(3).replace('Z','+00:00'));now=datetime.datetime.now(datetime.timezone.utc);assert 0 <= (now-start).total_seconds() <= 885, 'insufficient 4515-second reserve';r=json.loads((p/'root-reservation.json').read_bytes());end=datetime.datetime.fromisoformat(r['deadlineUtc'].replace('Z','+00:00'));assert (end-now).total_seconds()>=4515, 'reservation reserve expired'
PYTIME
if test "$?" != 0; then printf '78' > "$p/upgrade.status"; exit 0; fi
job=$(python3 -c 'import json,os,pathlib;print(json.loads((pathlib.Path("/run/veyviz-private/capture-proof-"+os.environ["BUILD_ID"])/"ledger-index-plan.json").read_bytes())["name"])')
case "$job" in ledger-reservation-indexes-????????????????) ;; *) printf '78' > "$p/upgrade.status"; exit 0;; esac
existing=$(kubectl --request-timeout=10s -n veyviz-staging get job "$job" --ignore-not-found -o name) || { printf '78' > "$p/upgrade.status"; exit 0; }
if test -n "$existing"; then printf '78' > "$p/upgrade.status"; exit 0; fi
printf 'started' > "$p/effect-started.marker"
timeout --kill-after=1s 3629 helm upgrade veyviz-staging "$chart" --namespace veyviz-staging --values "$c/live.values.json" --values "$p/image-digests.values.json" --values "$p/disable-proof-job.overlay.json" --no-hooks --rollback-on-failure --wait --wait-for-jobs --timeout 30m --history-max 20 > "$p/upgrade.stdout" 2> "$p/upgrade.stderr"
rc=$?; printf '%s' "$rc" > "$p/upgrade.status"
# Capture even after failure, including Helm's automatic rollback result.
fail=0
timeout --kill-after=1s 49 helm history veyviz-staging -n veyviz-staging -o json > "$p/post-history.json" || fail=1
timeout --kill-after=1s 49 helm get values veyviz-staging -n veyviz-staging --all -o json > "$p/post-values.json" || fail=1
timeout --kill-after=1s 49 helm get manifest veyviz-staging -n veyviz-staging > "$p/post-manifest.yaml" || fail=1
timeout --kill-after=1s 49 helm get hooks veyviz-staging -n veyviz-staging > "$p/post-hooks.yaml" || fail=1
timeout --kill-after=1s 49 kubectl get deployment,statefulset,daemonset,cronjob,pod,replicaset,job,networkpolicy -n veyviz-staging -o json > "$p/post-workloads.json" || fail=1
# Five50s capture slots plus45s diagnostics fit the existing300s reserve.
timeout --kill-after=1s 44 python3 "$p/capture-initlogs.py" || fail=1
printf '%s' "$fail" > "$p/post-capture.status"
exit 0
