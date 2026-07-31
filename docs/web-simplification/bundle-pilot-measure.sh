#!/usr/bin/env bash
# D7 re-measurement harness. Local only. Never pushes any tag.
# usage: bundle-pilot-measure.sh <outfile> <windows-pki-dir> <setup|legal|policy-audit|teardown>
#
# Each cell is started RUNS times as an independent container. Sampling five times inside
# one container measures short-window jitter of a single process, not run-to-run variance,
# and cannot support a claim that one cell consistently differs from another. Per run we
# take the median of 3 stats samples; the per-cell figure is the median of the RUNS values
# and the spread across runs is reported beside it.
set -u
export MSYS_NO_PATHCONV=1
OUT="$1"
PKI_WIN="$2"
MODE="$3"
RUNS="${RUNS:-3}"
SETTLE="${SETTLE:-60}"

log() { echo "$@" | tee -a "$OUT"; }

# median of stdin numbers
median() { sort -g | awk '{v[NR]=$1} END {if(NR%2)printf "%.2f",v[(NR+1)/2]; else printf "%.2f",(v[NR/2]+v[NR/2+1])/2}'; }

sample() {
  local name="$1"; shift
  local image="$1"; shift
  log "### $name ($image)  runs=$RUNS settle=${SETTLE}s"
  local runmeds=()
  for run in $(seq 1 "$RUNS"); do
    docker rm -f d7-run >/dev/null 2>&1
    docker run -d --name d7-run --network d7net "$@" "$image" >/dev/null
    sleep "$SETTLE"
    local mibs=()
    for i in 1 2 3; do
      local raw
      raw=$(docker stats d7-run --no-stream --format '{{.MemUsage}} | {{.MemPerc}} | {{.CPUPerc}}')
      log "run$run sample$i $raw"
      mibs+=("$(echo "$raw" | awk '{print $1}' | sed 's/MiB//')")
    done
    local m
    m=$(printf '%s\n' "${mibs[@]}" | median)
    runmeds+=("$m")
    log "run$run state=$(docker inspect -f '{{.State.Status}} restarts={{.RestartCount}}' d7-run) median=${m}MiB"
    log "run$run log tail: $(docker logs d7-run 2>&1 | tail -1)"
    docker rm -f d7-run >/dev/null 2>&1
  done
  log "CELL $name per_run=[${runmeds[*]}] median=$(printf '%s\n' "${runmeds[@]}" | median)MiB spread=$(printf '%s\n' "${runmeds[@]}" | sort -g | awk 'NR==1{lo=$1} END{printf "%.2f", $1-lo}')MiB"
  log ""
}

case "$MODE" in
setup)
  : >"$OUT"
  log "# d7 raw measurement log"
  log "date_utc=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  log "docker_server=$(docker version --format '{{.Server.Version}}')"
  log "host_mem_bytes=$(docker info --format '{{.MemTotal}}')"
  log "runs_per_cell=$RUNS settle_seconds=$SETTLE samples_per_run=3"
  log ""
  log "## image identity (config digest)"
  for svc in legal policy-audit; do
    for t in baseline bundle-node unbundled-distroless bundle-distroless; do
      log "$(docker image inspect "veyviz-d7/$svc:$t" --format "{{.Id}} veyviz-d7/$svc:$t")"
    done
  done
  log ""
  log "## reported image size"
  docker images veyviz-d7/legal --format '{{.Repository}}:{{.Tag}} {{.Size}}' | tee -a "$OUT"
  docker images veyviz-d7/policy-audit --format '{{.Repository}}:{{.Tag}} {{.Size}}' | tee -a "$OUT"
  log ""
  log "## unbundled-distroless must not carry a bundle (isolates the base-image variable)"
  for svc in legal policy-audit; do
    log "$svc dist-bundle=$(docker run --rm --entrypoint /nodejs/bin/node "veyviz-d7/$svc:unbundled-distroless" -e "console.log(require('fs').existsSync('/app/dist-bundle')?'PRESENT':'ABSENT')")"
  done
  log ""
  docker network create d7net >/dev/null 2>&1
  docker rm -f d7-mongo d7-pg >/dev/null 2>&1
  docker run -d --name d7-mongo --network d7net mongo:7 >/dev/null
  docker run -d --name d7-pg --network d7net -e POSTGRES_PASSWORD=d7 -e POSTGRES_USER=d7 -e POSTGRES_DB=policy_audit postgres:15-alpine >/dev/null
  log "## datastores"
  log "mongo=$(docker inspect -f '{{.Image}}' d7-mongo)"
  log "postgres=$(docker inspect -f '{{.Image}}' d7-pg)"
  sleep 25
  log "mongo_ready=$(docker exec d7-mongo mongosh --quiet --eval 'db.runCommand({ping:1}).ok' 2>&1 | tail -1)"
  log "pg_ready=$(docker exec d7-pg pg_isready -U d7 2>&1 | tail -1)"
  log ""
  ;;
legal)
  log "## legal - mongo attached"
  for t in baseline bundle-node unbundled-distroless bundle-distroless; do
    sample "legal:$t" "veyviz-d7/legal:$t" \
      -e INTERNAL_SERVICE_TOKEN=stub -e LEGAL_MONGO_URI=mongodb://d7-mongo:27017/veyviz_legal
  done
  ;;
policy-audit)
  log "## policy-audit - postgres attached, internal TLS enabled"
  for t in baseline bundle-node unbundled-distroless bundle-distroless; do
    sample "policy-audit:$t" "veyviz-d7/policy-audit:$t" \
      -e POLICY_AUDIT_DB_URL=postgres://d7:d7@d7-pg:5432/policy_audit \
      -v "${PKI_WIN}:/run/internal-http-pki:ro"
  done
  ;;
teardown)
  log "## postgres schema created by the runs"
  docker exec d7-pg psql -U d7 -d policy_audit -c '\dt' 2>&1 | tee -a "$OUT"
  log "## mongo collections created by the runs"
  docker exec d7-mongo mongosh veyviz_legal --quiet --eval 'db.getCollectionNames()' 2>&1 | tail -3 | tee -a "$OUT"
  docker rm -f d7-mongo d7-pg >/dev/null 2>&1
  docker network rm d7net >/dev/null 2>&1
  log "done"
  ;;
esac
