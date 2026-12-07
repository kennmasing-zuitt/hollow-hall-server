#!/usr/bin/env bash
# Runs the built image against the CI MongoDB replica set and checks it (EBS-106).
# Usage: scripts/ci/docker-smoke.sh [image]   (default hollow-hall-server:ci)
# Test-only settings: the session secret is made now, the SMTP values are placeholders.
set -euo pipefail

IMAGE="${1:-hollow-hall-server:ci}"
NAME=hh-server

fail() {
    echo "FAIL: $1" >&2
    docker logs "$NAME" >&2 || true
    exit 1
}
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT

# --network host: the replica set advertises localhost:27017
docker run -d --network host --name "$NAME" \
    -e PORT=3000 \
    -e MONGO_URI='mongodb://localhost:27017/hollow-hall-image-smoke?replicaSet=rs0' \
    -e CORS_ORIGINS=https://hollowhall.masings.com \
    -e SESSION_SECRET="$(openssl rand -base64 48)" \
    -e SMTP_HOST=localhost -e SMTP_USER=ci -e SMTP_PASS=ci \
    "$IMAGE" >/dev/null

for _ in $(seq 1 60); do
    if code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/health) && [ "$code" = 200 ]; then
        echo "GET /health: HTTP $code"
        break
    fi
    [ "$(docker inspect -f '{{.State.Running}}' "$NAME")" = true ] || fail "container stopped"
    sleep 1
done
[ "${code:-}" = 200 ] || fail "/health did not answer 200 within 60 s"

for _ in $(seq 1 60); do
    status=$(docker inspect -f '{{.State.Health.Status}}' "$NAME")
    [ "$status" = healthy ] && break
    sleep 1
done
echo "health status: $status"
[ "$status" = healthy ] || fail "health status is $status"

logs=$(docker logs "$NAME" 2>&1)
echo "$logs" | grep -E 'MIGRATED UP|Server listening' || true
echo "$logs" | grep -q 'MIGRATED UP: 0009' || fail "migrations did not run to 0009"
echo "$logs" | grep -q 'Server listening' || fail "no 'Server listening' line"

uid=$(docker exec "$NAME" id -u)
echo "process uid: $uid"
[ "$uid" != 0 ] || fail "process runs as root"
echo "docker smoke OK"
