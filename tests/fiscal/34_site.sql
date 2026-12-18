-- =====================================================================
-- Tests du site internet : espace réservé, publication, demandes de réservation, cloisonnement (base de TEST jetable)
-- =====================================================================
\set ON_ERROR_STOP 1
set client_min_messages = notice;
do $$ begin
  if coalesce((select nom from caisse_environnement), 'production') <> 'test' then raise exception 'ÉCHEC : base de TEST uniquement.'; end if;
end $$;
create or replace function pg_temp.verifier(p_cond boolean, p_motif text) returns void language plpgsql as $$
begin if p_cond is not true then raise exception 'ÉCHEC : %', p_motif; end if; raise notice 'OK  %', p_motif; end $$;
create or replace function pg_temp.doit_echouer(p_sql text, p_motif text) returns void language plpgsql as $$
begin
  begin execute p_sql; exception when others then raise notice 'OK  % — refusé : %', p_motif, sqlerrm; return; end;
  raise exception 'ÉCHEC : % — accepté : %', p_motif, p_sql;
end $$;

insert into auth.users (id) values ('a9000000-0000-0000-0000-000000000001'), ('a9000000-0000-0000-0000-000000000009') on conflict do nothing;

-- Personne de l'extérieur : pas d'espace réservé
select set_config('test.owner', '', false);
select pg_temp.doit_echouer($$select site_moi()$$, 'sans compte, pas d''espace réservé');

-- Responsable (manager) : pas d'espace réservé non plus
select set_config('test.owner', 'a9000000-0000-0000-0000-000000000001', false), set_config('test.admin', 'non', false), set_config('test.niveau', 'manager', false);
select pg_temp.doit_echouer($$select site_moi()$$, 'un responsable n''ouvre pas l''espace réservé');

-- Gérant
select set_config('test.admin', '', false), set_config('test.niveau', '', false);
select pg_temp.verifier((site_moi()->>'lien') = 'lespetitspotins', 'premier site : adresse lespetitspotins');
select pg_temp.verifier(site_public('lespetitspotins') is null, 'rien de visible avant publication');
select pg_temp.doit_echouer($$select site_publier()$$, 'on ne publie pas une page vide');
select site_enregistrer('{"identite": {"nom": "Les Petits Potins"}, "sections": [{"id": "a", "type": "accueil", "titre": "Bienvenue"}]}');
select site_publier();
select pg_temp.verifier((site_public('LesPetitsPotins')->'site'->'identite'->>'nom') = 'Les Petits Potins', 'publié : visible par tous');
select site_enregistrer('{"identite": {"nom": "Brouillon"}, "sections": []}');
select pg_temp.verifier((site_public('lespetitspotins')->'site'->'identite'->>'nom') = 'Les Petits Potins', 'un brouillon ne change pas le site tant qu''il n''est pas publié');
select pg_temp.doit_echouer($$select site_enregistrer('[1,2]')$$, 'contenu illisible refusé');
select pg_temp.doit_echouer($$select site_changer_lien('Mon Site!')$$, 'adresse avec espaces ou symboles refusée');

-- Réglages de réservation
select site_reglages_resa('{"active": true, "max_couverts": 6, "delai_heures": 2, "jours_max": 30, "creneaux": ["12:00", "20:00", "25:00"], "jours_fermes": [1]}');
select pg_temp.verifier((site_public('lespetitspotins')->'resa'->'creneaux')::jsonb = '["12:00", "20:00"]'::jsonb, 'créneau impossible (25:00) écarté');

-- Un autre établissement : ne voit ni ne change rien du premier
select set_config('test.owner', 'a9000000-0000-0000-0000-000000000009', false);
select pg_temp.verifier((site_moi()->>'lien') = 'lespetitspotins-1', 'deuxième établissement : autre adresse');
select pg_temp.doit_echouer($$select site_changer_lien('lespetitspotins')$$, 'adresse d''un autre établissement refusée');
select site_enregistrer('{"identite": {"nom": "Intrus"}}');
select pg_temp.verifier((select brouillon->'identite'->>'nom' from site_reglages where owner_id = 'a9000000-0000-0000-0000-000000000001') = 'Brouillon', 'le brouillon du premier n''est pas touché');

-- Visiteur anonyme : demandes de réservation
select set_config('test.owner', '', false);
create temp table j as select ((now() at time zone 'Europe/Paris')::date + 1 + i) d from generate_series(0, 8) i;
create temp table jo as select d from j where extract(dow from d) not in (1) order by d limit 1;
create temp table jf as select d from j where extract(dow from d) = 1 limit 1;
select pg_temp.doit_echouer($$select site_reserver('lespetitspotins', (select d from jo), '20:00', 'Martin', '06 12 34 56 78', '', 2, '', '{}', '', false, false)$$, 'sans accord sur les coordonnées : refusé');
select pg_temp.doit_echouer($$select site_reserver('lespetitspotins', (select d from jo), '20:15', 'Martin', '0612345678', '', 2, '', '{}', '', true, false)$$, 'horaire non proposé refusé');
select pg_temp.doit_echouer($$select site_reserver('lespetitspotins', (select d from jf), '20:00', 'Martin', '0612345678', '', 2, '', '{}', '', true, false)$$, 'jour de fermeture refusé');
select pg_temp.doit_echouer($$select site_reserver('lespetitspotins', (select d from jo), '20:00', 'Martin', '0612345678', '', 9, '', '{}', '', true, false)$$, 'groupe trop grand : appeler');
select pg_temp.doit_echouer($$select site_reserver('lespetitspotins', (now() at time zone 'Europe/Paris')::date + 60, '20:00', 'Martin', '0612345678', '', 2, '', '{}', '', true, false)$$, 'trop loin dans le temps refusé');
select pg_temp.doit_echouer($$select site_reserver('lespetitspotins', (select d from jo), '20:00', 'Martin', '12', '', 2, '', '{}', '', true, false)$$, 'téléphone invalide refusé');
select site_reserver('lespetitspotins', (select d from jo), '20:00', 'Martin', '06 12 34 56 78', 'martin@exemple.fr', 3, 'Anniversaire', '{gluten,poison}', 'cœliaque', true, false);
select pg_temp.verifier((select statut = 'demande' and source = 'internet' and telephone = '0612345678' and allergies = '{}' and allergies_note = '' from caisse_reservations where nom = 'Martin'),
  'demande enregistrée « à confirmer », allergies NON gardées sans accord santé');
select site_reserver('lespetitspotins', (select d from jo), '12:00', 'Durand', '0699999999', '', 2, '', '{gluten,poison}', 'cœliaque', true, true);
select pg_temp.verifier((select allergies = '{gluten}' and allergies_note = 'cœliaque' from caisse_reservations where nom = 'Durand'), 'allergies gardées avec l''accord santé (allergène inconnu écarté)');
select site_reserver('lespetitspotins', (select d from jo), '12:00', 'Robot', '0611111111', '', 2, '', '{}', '', true, false, 'http://spam');
select pg_temp.verifier(not exists (select 1 from caisse_reservations where nom = 'Robot'), 'robot (champ caché rempli) : rien enregistré');
select site_reserver('lespetitspotins', (select d from jo), '12:00', 'Durand', '0699999999', '', 2, '', '{}', '', true, false);
select site_reserver('lespetitspotins', (select d from jo), '12:00', 'Durand', '0699999999', '', 2, '', '{}', '', true, false);
select pg_temp.doit_echouer($$select site_reserver('lespetitspotins', (select d from jo), '12:00', 'Durand', '0699999999', '', 2, '', '{}', '', true, false)$$, 'plus de 3 demandes par jour pour un numéro refusées');
select pg_temp.verifier((select owner_id from caisse_reservations where nom = 'Martin') = 'a9000000-0000-0000-0000-000000000001', 'demande rangée chez le bon établissement');
select pg_temp.verifier(not has_table_privilege('anon', 'public.site_reglages', 'select'), 'les visiteurs ne lisent pas la table du site');
select pg_temp.verifier(not has_function_privilege('anon', 'public.site_enregistrer(jsonb)', 'execute'), 'les visiteurs ne modifient pas le site');

-- Réservations coupées : le site ne prend plus de demandes
select set_config('test.owner', 'a9000000-0000-0000-0000-000000000001', false);
select pg_temp.verifier((site_moi()->>'demandes')::int = 4, 'le gérant voit les demandes à confirmer');
select site_reglages_resa('{"active": false}');
select set_config('test.owner', '', false);
select pg_temp.doit_echouer($$select site_reserver('lespetitspotins', (select d from jo), '20:00', 'Paul', '0612345670', '', 2, '', '{}', '', true, false)$$, 'réservations en ligne fermées');
select 'SITE : TOUS LES TESTS OK' as resultat;
