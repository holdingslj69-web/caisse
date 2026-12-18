-- Tests de l'étape 4 : accueil par rôle et pastilles (base de TEST)
\set ON_ERROR_STOP 1
set client_min_messages = notice;
do $$ begin if coalesce((select nom from caisse_environnement), 'production') <> 'test' then raise exception 'ÉCHEC : base de TEST uniquement.'; end if; end $$;
create or replace function pg_temp.verifier(p_cond boolean, p_motif text) returns void language plpgsql as $$
begin if p_cond is not true then raise exception 'ÉCHEC : %', p_motif; end if; raise notice 'OK  %', p_motif; end $$;
\i supabase/aide_v1.sql
\i supabase/badges_v1.sql
insert into auth.users (id) values ('a5000000-0000-0000-0000-000000000001'), ('a5000000-0000-0000-0000-000000000002') on conflict do nothing;
select set_config('test.owner', 'a5000000-0000-0000-0000-000000000001', false), set_config('test.admin', '', false), set_config('test.niveau', '', false);
-- Un frigo sans relevé, un frigo relevé, une non-conformité, un problème signalé, une demande du site, une commande payée et une prête
insert into hyg_equipements (id, owner_id, nom, min_c, max_c) values
  ('f5000000-0000-0000-0000-000000000001', 'a5000000-0000-0000-0000-000000000001', 'Frigo 1', 0, 4),
  ('f5000000-0000-0000-0000-000000000002', 'a5000000-0000-0000-0000-000000000001', 'Frigo 2', 0, 4),
  ('f5000000-0000-0000-0000-000000000003', 'a5000000-0000-0000-0000-000000000002', 'Frigo voisin', 0, 4);
insert into hyg_releves (owner_id, equipement_id, equipement_nom, min_c, max_c, valeur, conforme, par_nom)
  values ('a5000000-0000-0000-0000-000000000001', 'f5000000-0000-0000-0000-000000000002', 'Frigo 2', 0, 4, 3, true, 'Test');
insert into hyg_non_conformites (owner_id, constat, origine) values ('a5000000-0000-0000-0000-000000000001', 'Porte mal fermée', 'manuel');
insert into aide_signalements (owner_id, question, cree_par) values ('a5000000-0000-0000-0000-000000000001', 'Imprimante', 'a5000000-0000-0000-0000-000000000001');
insert into caisse_reservations (owner_id, jour, heure, nom, couverts, statut, source) values ('a5000000-0000-0000-0000-000000000001', (now() at time zone 'Europe/Paris')::date + 1, '20:00', 'Client', 2, 'demande', 'internet');
insert into boutique_commandes (owner_id, numero, jeton, statut, nom, telephone, retrait_jour, retrait_heure, lignes, total) values
  ('a5000000-0000-0000-0000-000000000001', 1, 'j1', 'payee', 'A', '0600000000', current_date, '18:00', '[]', 10),
  ('a5000000-0000-0000-0000-000000000001', 2, 'j2', 'prete', 'B', '0600000000', current_date, '18:00', '[]', 10);

create temp table r as select accueil_moi()::jsonb j;
select pg_temp.verifier((select j->'badges'->>'hygiene' from r) = '2', 'Hygiène : 1 frigo sans relevé + 1 non-conformité = 2');
select pg_temp.verifier((select j->'badges'->>'site' from r) = '2', 'Mon site : 1 demande de réservation + 1 commande à préparer = 2');
select pg_temp.verifier((select j->'badges'->>'caisse' from r) = '1', 'Caisse : 1 commande de la boutique prête à remettre');
select pg_temp.verifier((select j->'badges'->>'problemes' from r) = '1', 'Problèmes : 1 signalement ouvert');
select pg_temp.verifier((select (j->'acces'->>'site')::boolean from r), 'le gérant a accès à tout');
select pg_temp.verifier((select j::text from r) !~ 'Porte|Imprimante|Client', 'que des nombres : aucun texte de client ou de signalement');
-- Un salarié de salle : pas de pastille de gestion
select set_config('test.niveau', 'employe', false);
drop table r; create temp table r as select accueil_moi()::jsonb j;
select pg_temp.verifier((select not (j->'badges' ? 'site') and not (j->'badges' ? 'problemes') and not (j->'badges' ? 'schedule') from r), 'salarié : pas de pastilles Mon site, Problèmes, demandes');
-- Étanchéité : l'établissement voisin ne voit que son frigo
select set_config('test.owner', 'a5000000-0000-0000-0000-000000000002', false), set_config('test.niveau', '', false);
select pg_temp.verifier((accueil_moi()::jsonb->'badges'->>'hygiene') = '1', 'étanchéité entre établissements');
select pg_temp.verifier(not has_function_privilege('anon', 'public.accueil_moi()', 'execute'), 'fermé aux visiteurs non connectés');
select 'ACCUEIL ET PASTILLES (ÉTAPE 4) : TOUS LES TESTS OK' as resultat;
