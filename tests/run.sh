#!/bin/sh
# Rulează testele de potrivire: node tests/run.sh
set -e
cd "$(dirname "$0")"
cp ../js/recurrence-match.js ./recurrence-match.mjs
node recurrence-match.test.mjs
rm -f ./recurrence-match.mjs
