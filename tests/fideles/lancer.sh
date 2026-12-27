#!/usr/bin/env bash
# Tests des Fidèles sur la base commune : Schedule + caisse + Les Fidèles, dans une base PostgreSQL LOCALE et jetable.
# Usage : SCHEDULE=../schedule bash tests/fideles/lancer.sh   (GARDER=1 pour garder la base)
set -euo pipefail
ICI="$(cd "$(dirname "$0")" && pwd)"; R="$ICI/../.."; S="${SCHEDULE:-$R/../schedule}"; BASE="${BASE_TEST:-fideles_tests}"
case "$BASE" in *prod*) echo "Refus : nom de base de production." >&2; exit 1;; esac
dropdb --if-exists "$BASE" >/dev/null 2>&1; createdb "$BASE"
export PGOPTIONS=-cclient_min_messages=warning
P="psql -X -q -v ON_ERROR_STOP=1 -d $BASE"
$P -f "$S/tests/00_socle.sql" >/dev/null
for f in schema $(ls "$S/supabase" | grep -E '^v[0-9]+\.sql$' | sed 's/\.sql//' | sort -V); do
  sed -E 's/^create extension if not exists pg_(net|cron);//' "$S/supabase/$f.sql" | $P >/dev/null; done
$P -f "$ICI/00_socle.sql" >/dev/null
for f in 1 2 3 4 5 6 8 9 10 11 12 15 16 17 18 19 20 21 22 23 24 25 26 27 28 29 30 31 32; do $P -f "$R/supabase/caisse_v$f.sql" >/dev/null; done
$P -f "$R/supabase/acces_v1.sql" >/dev/null
$P -f "$R/supabase/fideles_v1.sql" >/dev/null; $P -f "$R/supabase/fideles_v1.sql" >/dev/null     # ré-exécutable
echo "Scripts installés (deux fois pour Les Fidèles)."
unset PGOPTIONS
for t in "$ICI"/[1-9]*.sql; do
  psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$t" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR/p'
  test "${PIPESTATUS[0]}" -eq 0
done
echo "=== TESTS FIDÈLES PASSÉS ==="
[ -n "${GARDER:-}" ] || dropdb "$BASE"
