#!/usr/bin/env bash
# D7 re-measurement harness. Local only. Never pushes any tag.
# usage: d7-measure.sh <outfile> <windows-pki-dir> <setup|legal|policy-audit|teardown>
set -u
export MSYS_NO_PATHCONV=1
OUT="$1"
PKI_WIN="$2"
MODE="$3"

log() { echo "$@" | tee -a "$OUT"; }

sample() {
  local name="$1"; shift
  local image="$1"; shift
  docker rm -f d7-run >/dev/null 2>&1
  docker run -d --name d7-run --network d7net "$@" "$image" >/dev/null
  sleep 60
  log "### $name ($image)"
  log "state=$(docker inspect -f '{{.State.Status}} restarts={{.RestartCount}}' d7-run)"
  for i in 1 2 3 4 5; do
    log "sample$i $(docker stats d7-run --no-stream --format '{{.MemUsage}} | {{.MemPerc}} | {{.CPUPerc}}')"
    sleep 2
  done
  log "--- container log tail ---"
  docker logs d7-run 2>&1 | tail -5 | tee -a "$OUT"
  log "--- end ---"
  log ""
  docker rm -f d7-run >/dev/null 2>&1
}

case "$MODE" in
setup)
  : >"$OUT"
  log "# d7 raw measurement log"
  log "date_utc=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  log "docker_server=$(docker version --format '{{.Server.Version}}')"
  log "host_mem_bytes=$(docker info --format '{{.MemTotal}}')"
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
  log "## legal - mongo attached, sampled T+60s"
  for t in baseline bundle-node unbundled-distroless bundle-distroless; do
    sample "legal:$t" "veyviz-d7/legal:$t" \
      -e INTERNAL_SERVICE_TOKEN=stub -e LEGAL_MONGO_URI=mongodb://d7-mongo:27017/veyviz_legal
  done
  ;;
policy-audit)
  log "## policy-audit - postgres attached, internal TLS enabled, sampled T+60s"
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
