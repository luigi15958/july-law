#!/usr/bin/env bash
# Runs the scenario tests and the edge-case tests, each on a fresh local database. Needs a running local Postgres.
# Optional: LOAD=1 also runs the 150-user load test (needs node + the "pg" package).
set -euo pipefail
H=${PGHOST:-/tmp/pgtest}; P=${PGPORT:-5499}; U=${PGUSER:-postgres}
cd "$(dirname "$0")/.."
fresh(){ psql -h "$H" -p "$P" -U "$U" -d postgres -qc "drop database if exists $1" -c "create database $1" 2>&1 | grep -v NOTICE || true
  psql -h "$H" -p "$P" -U "$U" -d "$1" -q -f tests/supabase_stubs.sql >/dev/null 2>&1
  psql -h "$H" -p "$P" -U "$U" -d "$1" -v ON_ERROR_STOP=1 -q -f supabase/setup_all.sql >/dev/null; }
fresh july_test
psql -h "$H" -p "$P" -U "$U" -d july_test -v ON_ERROR_STOP=1 -f tests/test.sql
fresh july_edge
psql -h "$H" -p "$P" -U "$U" -d july_edge -q -f supabase/003_clear_demo.sql >/dev/null
psql -h "$H" -p "$P" -U "$U" -d july_edge -v ON_ERROR_STOP=1 -f tests/edge.sql
if [ "${LOAD:-}" = 1 ]; then
  fresh july_load
  psql -h "$H" -p "$P" -U "$U" -d july_load -q -f supabase/003_clear_demo.sql >/dev/null
  PGDATABASE=july_load node tests/load.js
fi
