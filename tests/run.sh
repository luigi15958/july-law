#!/usr/bin/env bash
# Runs the schema + seed + scenario tests on a fresh local database. Needs a running local Postgres.
set -euo pipefail
H=${PGHOST:-/tmp/pgtest}; P=${PGPORT:-5499}; U=${PGUSER:-postgres}
cd "$(dirname "$0")/.."
psql -h "$H" -p "$P" -U "$U" -d postgres -qc "drop database if exists july_test" -c "create database july_test"
run(){ psql -h "$H" -p "$P" -U "$U" -d july_test -v ON_ERROR_STOP=1 -q -f "$1"; }
run tests/supabase_stubs.sql
run supabase/001_schema.sql
run supabase/002_seed_demo.sql
psql -h "$H" -p "$P" -U "$U" -d july_test -v ON_ERROR_STOP=1 -f tests/test.sql
