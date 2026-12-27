#!/usr/bin/env bash
# Lance les tests fiscaux dans une base PostgreSQL de TEST jetable (jamais la production).
# Usage : tests/fiscal/lancer.sh   (variables PG* standard pour se connecter à un PostgreSQL local ou de CI)
set -euo pipefail
ICI="$(cd "$(dirname "$0")" && pwd)"; RACINE="$ICI/../.."
BASE="${BASE_TEST:-caisse_tests_fiscaux}"
case "$BASE" in *prod*) echo "Refus : nom de base de production." >&2; exit 1;; esac
dropdb --if-exists "$BASE"; createdb "$BASE"
P="env PGOPTIONS=-cclient_min_messages=warning psql -X -q -v ON_ERROR_STOP=1 -d $BASE"
$P -f "$ICI/00_socle_supabase.sql"
for f in caisse_v1 caisse_v2 caisse_v3 caisse_v4 caisse_v5 caisse_v6 caisse_v8 caisse_v9 caisse_v10 caisse_v11 caisse_v12 caisse_photos caisse_v15 caisse_v16 caisse_v17 caisse_v18 caisse_v19 caisse_v20 caisse_v22 caisse_v23 caisse_v24 caisse_v25 caisse_v26 caisse_v27 caisse_v28 caisse_v29 caisse_v30 caisse_v31 caisse_v32 caisse_v32; do
  echo "→ $f.sql"; $P -f "$RACINE/supabase/$f.sql" > /dev/null
done
psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$ICI/10_inalterabilite.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR\|TOUS LES TESTS/p'
test "${PIPESTATUS[0]}" -eq 0
psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$ICI/20_ticket_client.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR/p'
test "${PIPESTATUS[0]}" -eq 0
psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$ICI/21_infos_legales.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR/p'
test "${PIPESTATUS[0]}" -eq 0
psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$ICI/22_registre_journees.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR/p'
test "${PIPESTATUS[0]}" -eq 0
psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$ICI/23_sauvegarde_email.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR/p'
test "${PIPESTATUS[0]}" -eq 0
psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$ICI/24_version_fiscale_16.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR/p'
test "${PIPESTATUS[0]}" -eq 0
psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$ICI/25_caisse_v28.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR/p'
test "${PIPESTATUS[0]}" -eq 0
psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$ICI/26_client_qr.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR/p'
test "${PIPESTATUS[0]}" -eq 0
psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$ICI/27_parti_sans_payer.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR/p'
test "${PIPESTATUS[0]}" -eq 0
psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$ICI/28_cloture_notes.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR/p'
test "${PIPESTATUS[0]}" -eq 0
psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$ICI/29_caisse_v32.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR/p'
test "${PIPESTATUS[0]}" -eq 0
# Hygiène (appli à part, même base) : accès des applis puis registre HACCP
psql -X -q -v ON_ERROR_STOP=1 -d "$BASE" -c "create or replace function public.mon_niveau() returns text language sql stable as \$\$ select coalesce(nullif(current_setting('test.niveau', true), ''), 'proprietaire') \$\$;" > /dev/null
for f in acces_v1 hygiene_v1 hygiene_v2 hygiene_v3 hygiene_v4 hygiene_v5 hygiene_v6 prenoms_v1; do echo "→ $f.sql"; $P -f "$RACINE/supabase/$f.sql" > /dev/null; done
psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$ICI/30_hygiene.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR/p'
test "${PIPESTATUS[0]}" -eq 0
psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$ICI/31_hygiene_sondes.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR/p'
test "${PIPESTATUS[0]}" -eq 0
psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$ICI/33_hygiene_cuisson.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR/p'
test "${PIPESTATUS[0]}" -eq 0
psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$ICI/43_hygiene_etiquettes.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR/p'
test "${PIPESTATUS[0]}" -eq 0
psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$ICI/44_hygiene_plan.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR/p'
test "${PIPESTATUS[0]}" -eq 0
psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$ICI/32_prenoms.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR/p'
test "${PIPESTATUS[0]}" -eq 0
# Site internet (après La Carte)
for f in carte_v1 carte_v2 carte_v3 carte_v4 site_v1 boutique_v1 site_v2 verbatim_v1 brigade_v1 ged_v1 ged_v2 ged_v2 carte_v5 carte_v6 carte_v6 applis_v1; do echo "→ $f.sql"; $P -f "$RACINE/supabase/$f.sql" > /dev/null; done
psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$ICI/34_site.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR\|TOUS LES TESTS/p'
test "${PIPESTATUS[0]}" -eq 0
psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$ICI/35_boutique.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR\|TOUS LES TESTS/p'
test "${PIPESTATUS[0]}" -eq 0
psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$ICI/36_verbatim.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR\|TOUS LES TESTS/p'
test "${PIPESTATUS[0]}" -eq 0
psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$ICI/37_ged.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR\|TOUS LES TESTS/p'
test "${PIPESTATUS[0]}" -eq 0
psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$ICI/38_applis.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR\|TOUS LES TESTS/p'
test "${PIPESTATUS[0]}" -eq 0
(cd "$RACINE" && psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$ICI/39_acces.sql" 2>&1) | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR\|TOUS LES TESTS/p'
(cd "$RACINE" && psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$ICI/40_accueil.sql" 2>&1) | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR\|TOUS LES TESTS/p'
test "${PIPESTATUS[0]}" -eq 0
psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$ICI/41_ged_factures.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR\|TOUS LES TESTS/p'
test "${PIPESTATUS[0]}" -eq 0
psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$ICI/42_carte_fiches.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR\|TOUS LES TESTS/p'
test "${PIPESTATUS[0]}" -eq 0
psql -X -v ON_ERROR_STOP=1 -d "$BASE" -f "$ICI/45_livraison.sql" 2>&1 | sed -n 's/^.*NOTICE:  //p; /ÉCHEC\|ERROR/p'
test "${PIPESTATUS[0]}" -eq 0
[ -n "${GARDER:-}" ] || dropdb "$BASE"
