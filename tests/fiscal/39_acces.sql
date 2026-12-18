-- Tests de l'étape 1 (rôles et accès) : accès par défaut selon le niveau et le poste, nouvelles cases, conversion des anciens scripts (base de TEST)
\set ON_ERROR_STOP 1
set client_min_messages = notice;
do $$ begin if coalesce((select nom from caisse_environnement), 'production') <> 'test' then raise exception 'ÉCHEC : base de TEST uniquement.'; end if; end $$;
create or replace function pg_temp.verifier(p_cond boolean, p_motif text) returns void language plpgsql as $$
begin if p_cond is not true then raise exception 'ÉCHEC : %', p_motif; end if; raise notice 'OK  %', p_motif; end $$;
insert into auth.users (id) values ('a4000000-0000-0000-0000-000000000001') on conflict do nothing;
insert into employees (id, owner_id, first_name, access_level, role) values
  ('e4000000-0000-0000-0000-000000000001', 'a4000000-0000-0000-0000-000000000001', 'Cuisinier', 'employe', 'cuisine'),
  ('e4000000-0000-0000-0000-000000000002', 'a4000000-0000-0000-0000-000000000001', 'Serveuse', 'employe', 'salle'),
  ('e4000000-0000-0000-0000-000000000003', 'a4000000-0000-0000-0000-000000000001', 'Responsable', 'manager', 'salle'),
  ('e4000000-0000-0000-0000-000000000004', 'a4000000-0000-0000-0000-000000000001', 'Admin', 'admin', 'direction')
on conflict do nothing;
create temp table o as select 'a4000000-0000-0000-0000-000000000001'::uuid v;
create function pg_temp.a(e text, appli text) returns boolean language sql as $$ select public.acces_employe((select v from o), ('e4000000-0000-0000-0000-00000000000' || e)::uuid, appli) $$;
select pg_temp.verifier(not pg_temp.a('1', 'caisse') and pg_temp.a('1', 'hygiene'), 'cuisinier : Hygiène oui, caisse non par défaut');
select pg_temp.verifier(pg_temp.a('2', 'caisse') and pg_temp.a('2', 'hygiene') and not pg_temp.a('2', 'documents') and not pg_temp.a('2', 'brigade'), 'serveuse : caisse et Hygiène, rien de la gestion');
select pg_temp.verifier(pg_temp.a('3', 'documents') and pg_temp.a('3', 'verbatim') and pg_temp.a('3', 'tableau') and pg_temp.a('3', 'brigade') and not pg_temp.a('3', 'site'), 'responsable : Documents, Verbatim, tableau de bord, Brigade ; pas Mon site');
select pg_temp.verifier(pg_temp.a('4', 'site') and pg_temp.a('4', 'documents'), 'administrateur : Mon site et Documents');
-- Case changée à la main : le gérant ouvre Documents à la serveuse, ferme Brigade au responsable
select set_config('test.owner', 'a4000000-0000-0000-0000-000000000001', false), set_config('test.admin', '', false), set_config('test.niveau', '', false);
select acces_modifier('e4000000-0000-0000-0000-000000000002', 'documents', true);
select acces_modifier('e4000000-0000-0000-0000-000000000003', 'brigade', false);
select pg_temp.verifier(pg_temp.a('2', 'documents') and not pg_temp.a('3', 'brigade') and pg_temp.a('3', 'documents'), 'cases par salarié : Documents indépendant de Brigade');
select pg_temp.verifier((select json_array_length(acces_liste()->'salaries')) = 4 and (acces_liste()->'salaries'->0->'acces')::jsonb ? 'tableau', 'l''écran Accès équipe montre les nouvelles cases');
-- Anciens scripts déjà installés : relancer acces_v1.sql les branche sur les nouvelles cases
create or replace function public.ged_ancien() returns boolean language sql as $$ select public.acces_appli('brigade') $$;
create or replace function public.verbatim_ancien() returns boolean language sql as $$ select public.peut_gerer() $$;
create or replace function public.site_ancien() returns boolean language sql as $$ select public.est_admin() $$;
\i supabase/acces_v1.sql
\i supabase/acces_v1.sql
select pg_temp.verifier(pg_get_functiondef('public.ged_ancien()'::regprocedure) ~ 'acces_appli\(''documents''\)', 'Documents : l''ancien contrôle « Brigade » devient « Documents »');
select pg_temp.verifier(pg_get_functiondef('public.verbatim_ancien()'::regprocedure) ~ 'acces_appli\(''verbatim''\)', 'Verbatim : contrôle par sa case');
select pg_temp.verifier(pg_get_functiondef('public.site_ancien()'::regprocedure) ~ 'acces_appli\(''site''\)', 'Mon site : contrôle par sa case');
select pg_temp.verifier(pg_get_functiondef('public.site_public(text)'::regprocedure) !~ 'acces_appli', 'le site public reste ouvert aux visiteurs');
select pg_temp.verifier((select count(*) from pg_policies where policyname = 'ged_documents_equipe' and qual ~ 'documents') = 1, 'règle d''accès de la table Documents sur sa case');
drop function public.ged_ancien(), public.verbatim_ancien(), public.site_ancien();
select 'ACCÈS (ÉTAPE 1) : TOUS LES TESTS OK' as resultat;
