#!/usr/bin/env bash
# Production smoke test for an OriginZero deployment.
# Usage: BASE_URL=https://originzero.ai.studio [OZ_API_KEY=oz_live_...] scripts/smoke-production.sh
set -euo pipefail

BASE_URL="${BASE_URL:?Set BASE_URL, e.g. https://originzero.ai.studio}"
BASE_URL="${BASE_URL%/}"
FAILS=0

if [[ -n "${OZ_API_KEY:-}" && ! "$BASE_URL" =~ ^https:// && ! "$BASE_URL" =~ ^http://(localhost|127\.0\.0\.1)(:[0-9]+)?$ ]]; then
  echo "Refusing to send OZ_API_KEY over non-HTTPS BASE_URL ($BASE_URL)"
  exit 1
fi

check() {
  local name="$1" expected="$2" actual="$3"
  if [[ "$actual" == "$expected" ]]; then
    echo "PASS  $name ($actual)"
  else
    echo "FAIL  $name (expected $expected, got $actual)"
    FAILS=$((FAILS + 1))
  fi
}

status() { curl -sS -m 30 -o /dev/null -w '%{http_code}' "$@"; }

health="$(curl -sS -m 30 "$BASE_URL/api/health")"
echo "health: $health"
check "GET /api/health status ok" "true" "$(grep -q '"status":"ok"' <<<"$health" && echo true || echo false)"
check "GET /api/health requireApiKey" "true" "$(grep -q '"requireApiKey":true' <<<"$health" && echo true || echo false)"

check "GET / frontend" "200" "$(status "$BASE_URL/")"
check "POST /api/retrieve unauthenticated" "401" \
  "$(status -X POST -H 'content-type: application/json' -d '{"url":"https://example.com"}' "$BASE_URL/api/retrieve")"
check "POST /api/auth/session preview disabled" "403" \
  "$(status -X POST -H 'content-type: application/json' -d '{}' "$BASE_URL/api/auth/session")"
check "POST /mcp unauthenticated" "401" \
  "$(status -X POST -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' "$BASE_URL/mcp")"
check "OPTIONS /api/retrieve disallowed origin" "403" \
  "$(status -X OPTIONS -H 'Origin: https://evil.example' -H 'Access-Control-Request-Method: POST' "$BASE_URL/api/retrieve")"

headers="$(curl -sS -m 30 -D - -o /dev/null "$BASE_URL/api/health" | tr -d '\r' | tr '[:upper:]' '[:lower:]')"
check "HSTS header" "true" "$(grep -q '^strict-transport-security:' <<<"$headers" && echo true || echo false)"
check "nosniff header" "true" "$(grep -q '^x-content-type-options: nosniff' <<<"$headers" && echo true || echo false)"

if [[ -n "${OZ_API_KEY:-}" ]]; then
  retrieve_body="$(curl -sS -m 60 -w '\n%{http_code}' -X POST -H 'content-type: application/json' \
    -H "Authorization: Bearer $OZ_API_KEY" \
    -d '{"url":"https://example.com","policy":"balanced"}' "$BASE_URL/api/retrieve")"
  check "POST /api/retrieve example.com with API key" "200" "$(tail -n1 <<<"$retrieve_body")"
  check "retrieve result httpStatus 200 with content" "true" \
    "$(grep -q '"httpStatus":200' <<<"$retrieve_body" && grep -q 'Example Domain' <<<"$retrieve_body" && echo true || echo false)"
  check "POST /mcp tools/list with API key" "200" \
    "$(status -X POST -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
      -H "Authorization: Bearer $OZ_API_KEY" \
      -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' "$BASE_URL/mcp")"
else
  echo "SKIP  authenticated retrieve/MCP checks (set OZ_API_KEY to enable)"
fi

if [[ "$FAILS" -gt 0 ]]; then
  echo "$FAILS check(s) failed"
  exit 1
fi
echo "All checks passed"
