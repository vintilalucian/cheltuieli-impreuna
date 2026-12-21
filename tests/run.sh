#!/bin/sh
# Rulează testele de potrivire: node tests/run.sh
set -e
cd "$(dirname "$0")"
cp ../js/recurrence-match.js ./recurrence-match.mjs
cp ../js/transaction-order.js ./transaction-order.mjs
node recurrence-match.test.mjs
node transaction-order.test.mjs
rm -f ./recurrence-match.mjs ./transaction-order.mjs
