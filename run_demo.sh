#!/usr/bin/env bash
set -euo pipefail

BASE_URL=${BASE_URL:-http://localhost:8080}

echo "[1/5] register skill"
curl -sS -X POST "$BASE_URL/skills" -H 'Content-Type: application/json' -d '{"slug":"premium-research","version":"0.1.0","title":"Premium Research Skill","price_usdc":1.5}' | cat

echo "\n[2/5] create order"
ORDER_JSON=$(curl -sS -X POST "$BASE_URL/orders" -H 'Content-Type: application/json' -d '{"skill_slug":"premium-research","buyer_id":"agent-alpha"}')
echo "$ORDER_JSON" | cat
ORDER_ID=$(printf "%s" "$ORDER_JSON" | tr -d '\n' | sed -n 's/.*"id":"\([^"]*\)".*/\1/p')

echo "\n[3/5] verify payment"
VERIFY_JSON=$(curl -sS -X POST "$BASE_URL/payments/verify" -H 'Content-Type: application/json' -d "{\"order_id\":\"$ORDER_ID\",\"tx_hash\":\"0xpaid-demo-001\"}")
echo "$VERIFY_JSON" | cat
TOKEN=$(printf "%s" "$VERIFY_JSON" | tr -d '\n' | sed -n 's/.*"access_token":"\([^"]*\)".*/\1/p')

echo "\n[4/5] execute skill"
EXEC_JSON=$(curl -sS -X POST "$BASE_URL/execute" -H 'Content-Type: application/json' -H "Authorization: Bearer $TOKEN" -d '{"skill_slug":"premium-research","payload":{"topic":"agent internet","depth":"medium"}}')
echo "$EXEC_JSON" | cat
EXEC_ID=$(printf "%s" "$EXEC_JSON" | tr -d '\n' | sed -n 's/.*"id":"\([^"]*\)".*/\1/p')

echo "\n[5/7] rating"
curl -sS -X POST "$BASE_URL/ratings" -H 'Content-Type: application/json' -d "{\"execution_id\":\"$EXEC_ID\",\"score\":5,\"comment\":\"solid output\"}" | cat

echo "\n[6/7] moltbook tick"
curl -sS -X POST "$BASE_URL/moltbook/tick" | cat

echo "\n[7/7] events"
curl -sS "$BASE_URL/events" | cat
