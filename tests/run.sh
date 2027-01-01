#!/bin/sh
# Rulează testele: node tests/run.sh
set -e
cd "$(dirname "$0")"
node check-assets.mjs
cp ../js/recurrence-match.js ./recurrence-match.mjs
cp ../js/transaction-order.js ./transaction-order.mjs
cp ../js/duplicate-guard.js ./duplicate-guard.mjs
sed "s#from \"./ledger.js\"#from \"./ledger.mjs\"#" ../js/duplicate-guard.js > ./duplicate-guard.mjs
cp ../js/account-visibility-core.js ./account-visibility-core.mjs
cp ../js/defaults.js ./defaults.mjs
sed 's#from "./defaults.js"#from "./defaults.mjs"#' ../js/ledger.js > ./ledger.mjs
node recurrence-match.test.mjs
node transaction-order.test.mjs
node balance.test.mjs
node rate-guard.test.mjs
node account-balance-form.test.mjs
node audit-ack.test.mjs
node pending-adjustment.test.mjs
node duplicate-guard.test.mjs
node account-visibility.test.mjs
rm -f ./account-visibility-core.mjs ./duplicate-guard.mjs ./recurrence-match.mjs ./transaction-order.mjs ./ledger.mjs ./defaults.mjs
