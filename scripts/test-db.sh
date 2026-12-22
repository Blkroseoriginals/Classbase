#!/usr/bin/env bash
# Run the accounts migration and the row-level security tests on a throwaway local Postgres.
# Needs PostgreSQL 15+ binaries (initdb, pg_ctl, psql). Usage: scripts/test-db.sh
set -euo pipefail
cd "$(dirname "$0")/.."
BIN=${PGBIN:-$(dirname "$(command -v initdb 2>/dev/null || ls /usr/lib/postgresql/*/bin/initdb | tail -1)")}
DIR=$(mktemp -d); PORT=${PGPORT_TEST:-5498}
RUN=""; [ "$(id -u)" = 0 ] && { chown -R postgres "$DIR"; RUN="su postgres -c"; }
q() { if [ -n "$RUN" ]; then $RUN "$*"; else eval "$*"; fi; }
q "$BIN/initdb -D $DIR/data -A trust -U postgres" >/dev/null
q "$BIN/pg_ctl -D $DIR/data -o '-p $PORT -k $DIR' -l $DIR/log -w start" >/dev/null
trap 'q "$BIN/pg_ctl -D $DIR/data -m fast stop" >/dev/null; rm -rf "$DIR"' EXIT
P="psql -h $DIR -p $PORT -U postgres -X -q"
$P -v ON_ERROR_STOP=1 -f supabase/tests/stub-auth.sql
for m in supabase/migrations/*.sql; do
  $P -v ON_ERROR_STOP=1 -f "$m" 2>&1 | grep -v 'already exists' || true
done
echo "Migration applied. Test results (expected values are in brackets):"
$P -f supabase/tests/accounts_test.sql 2>&1 | grep -v '^$'
