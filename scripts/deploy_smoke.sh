#!/usr/bin/env bash
# Automated pre-deploy smoke gate for OriginZero production builds.
# Verifies fail-closed startup guards, /api/health posture, default studio capability flags,
# and unauthenticated rejection on /api/keys.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [[ ! -f "dist-server/server.mjs" ]]; then
  echo "FAIL  dist-server/server.mjs not found (run npm run build first)"
  exit 1
fi

PASS_COUNT=0
FAIL_COUNT=0
TMP_DIR="$(mktemp -d)"
SERVER_PID=""

cleanup() {
  if [[ -n "${SERVER_PID}" ]]; then
    kill "${SERVER_PID}" 2>/dev/null || true
    wait "${SERVER_PID}" 2>/dev/null || true
  fi
  rm -rf "${TMP_DIR}"
}
trap cleanup EXIT

pass() {
  echo "PASS  $1"
  PASS_COUNT=$((PASS_COUNT + 1))
}

fail() {
  echo "FAIL  $1"
  FAIL_COUNT=$((FAIL_COUNT + 1))
}

# Check 1: Fail-closed when ORIGINZERO_REQUIRE_SESSION_SECRET=true and secret is omitted.
# Note: ORIGINZERO_REQUIRE_SESSION_SECRET=true enforces strict refusal in productionGuard.ts.
if NODE_ENV=production ORIGINZERO_REQUIRE_SESSION_SECRET=true PORT=3921 \
  env -u ORIGINZERO_SESSION_SECRET node dist-server/server.mjs >"${TMP_DIR}/check1.log" 2>&1; then
  fail "Guard: production startup without ORIGINZERO_SESSION_SECRET (REQUIRE=true) should fail"
else
  pass "Guard: production startup refused without ORIGINZERO_SESSION_SECRET (ORIGINZERO_REQUIRE_SESSION_SECRET=true)"
fi

# Check 2: Fail-closed when ORIGINZERO_DATABASE_DRIVER=postgres and no DB URL/host is set.
if NODE_ENV=production ORIGINZERO_SESSION_SECRET="smoke-secret-0123456789abcdef0123" \
  ORIGINZERO_DATABASE_DRIVER=postgres PORT=3922 \
  env -u DATABASE_URL -u SQL_HOST node dist-server/server.mjs >"${TMP_DIR}/check2.log" 2>&1; then
  fail "Guard: postgres startup without DB config should fail"
else
  pass "Guard: postgres startup refused without DB configuration"
fi

# Check 3: Healthy production boot with explicit secrets + REQUIRE_API_KEY=true.
PORT=3923
NODE_ENV=production \
  PORT="${PORT}" \
  ORIGINZERO_SESSION_SECRET="smoke-secret-0123456789abcdef0123" \
  ORIGINZERO_ADMIN_KEY="oz_admin_smoke_key_0123456789" \
  ORIGINZERO_REQUIRE_API_KEY=true \
  ORIGINZERO_DATABASE_DRIVER=sqlite \
  LITELLM_ENABLED=false \
  LLAMAFACTORY_ENABLED=false \
  SYNTHETIC_DATA_ENABLED=false \
  COMPARISON_EVAL_ENABLED=false \
  node dist-server/server.mjs >"${TMP_DIR}/check3.log" 2>&1 &
SERVER_PID=$!

HEALTH_JSON=""
for _ in $(seq 1 60); do
  if HEALTH_JSON="$(curl -fsS "http://127.0.0.1:${PORT}/api/health" 2>/dev/null)"; then
    break
  fi
  sleep 0.5
done

if [[ -z "${HEALTH_JSON}" ]]; then
  echo "--- server log ---"
  cat "${TMP_DIR}/check3.log" || true
  fail "GET /api/health did not become ready within 30s"
else
  pass "GET /api/health became ready"
  if node -e '
    const h = JSON.parse(process.argv[1]);
    if (h.environment !== "production") process.exit(1);
    if (h.auth?.requireApiKey !== true) process.exit(1);
    if (h.auth?.adminConfigured !== true) process.exit(1);
    if (typeof h.databaseDriver !== "string" || !h.databaseDriver) process.exit(1);
  ' "${HEALTH_JSON}"; then
    pass "Health posture: environment=production, requireApiKey=true, adminConfigured=true, databaseDriver present"
  else
    fail "Health posture unexpected: ${HEALTH_JSON}"
  fi

  CAPS_JSON="$(curl -fsS "http://127.0.0.1:${PORT}/api/studio/capabilities" 2>/dev/null || true)"
  if node -e '
    const c = JSON.parse(process.argv[1] || "{}");
    const keys = ["litellm", "llamafactory", "syntheticData", "comparisonEval"];
    if (!keys.every((k) => typeof c[k] === "boolean" && c[k] === false)) process.exit(1);
    if (typeof c.finetuning !== "boolean") process.exit(1);
  ' "${CAPS_JSON}"; then
    pass "GET /api/studio/capabilities: boolean flags present; litellm/llamafactory/syntheticData/comparisonEval all false by default"
  else
    fail "GET /api/studio/capabilities unexpected: ${CAPS_JSON}"
  fi

  KEYS_STATUS="$(curl -sS -o /dev/null -w '%{http_code}' "http://127.0.0.1:${PORT}/api/keys")"
  if [[ "${KEYS_STATUS}" == "401" || "${KEYS_STATUS}" == "403" ]]; then
    pass "GET /api/keys without auth rejected (${KEYS_STATUS})"
  else
    fail "GET /api/keys without auth returned ${KEYS_STATUS} (expected 401 or 403)"
  fi
fi

echo ""
echo "Summary: ${PASS_COUNT} passed, ${FAIL_COUNT} failed"
if [[ "${FAIL_COUNT}" -gt 0 ]]; then
  exit 1
fi
