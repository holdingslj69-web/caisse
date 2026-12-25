#!/usr/bin/env bash
# Suite vendue : installe TOUT (Schedule + caisse + modules) dans une base LOCALE jetable, comme chez les clients, puis vérifie la séparation.
# Usage : SCHEDULE=../schedule bash tests/suite/lancer.sh   (jamais la production)
set -euo pipefail
ICI="$(cd "$(dirname "$0")" && pwd)"; R="$ICI/../.."; S="${SCHEDULE:-$R/../schedule}"; B="${BASE_TEST:-suite_tests}"
dropdb --if-exists "$B" 2>/dev/null; createdb "$B"; export PGOPTIONS=-cclient_min_messages=warning
P="psql -X -q -v ON_ERROR_STOP=1 -d $B"
sans() { sed -E 's/^create extension if not exists (pg_net|pg_cron|http)[^;]*;//' "$1"; }
$P -f "$S/tests/00_socle.sql" >/dev/null; sed -n '13,20p' "$R/tests/fiscal/00_socle_supabase.sql" | $P >/dev/null
for f in schema $(ls "$S/supabase" | grep -E '^v[0-9]+\.sql$' | sed 's/\.sql//' | sort -V); do sans "$S/supabase/$f.sql" | $P >/dev/null || { echo "ÉCHEC schedule/$f"; exit 1; }; done
for f in $(cat "$R/vente/ordre-sql.txt"); do sans "$R/supabase/$f.sql" | $P >/dev/null || { echo "ÉCHEC $f"; exit 1; }; done
for f in suite_v1 suite_v2 suite_v1 suite_v2; do sans "$R/supabase/$f.sql" | $P >/dev/null || { echo "ÉCHEC $f"; exit 1; }; done      # deux fois : ré-exécutables
unset PGOPTIONS
psql -X -v ON_ERROR_STOP=1 -d "$B" -f "$ICI/10_suite.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR/p'; test "${PIPESTATUS[0]}" -eq 0
psql -X -v ON_ERROR_STOP=1 -d "$B" -f "$ICI/15_demarrage.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR/p'; test "${PIPESTATUS[0]}" -eq 0
# L'effacement refuse de s'installer à côté du Bistrot, puis s'installe dans une base sans lui
if $P -f "$R/supabase/suite_effacement_v1.sql" >/dev/null 2>&1; then echo "ÉCHEC : effacement installé à côté du Bistrot"; exit 1; else echo "OK  Effacement : refusé dans la base du Bistrot"; fi
$P -c "update etablissements set statut = 'actif' where statut = 'interne'" && $P -f "$R/supabase/suite_effacement_v1.sql" >/dev/null
psql -X -v ON_ERROR_STOP=1 -d "$B" -f "$ICI/20_effacement.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR/p'; test "${PIPESTATUS[0]}" -eq 0
echo "=== SUITE PASSÉE ==="; [ -n "${GARDER:-}" ] || dropdb "$B"
