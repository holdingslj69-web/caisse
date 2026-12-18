-- Tests des applis affichées : seul le gérant choisit, l'équipe lit, chaque établissement a son réglage (base de TEST)
\set ON_ERROR_STOP 1
set client_min_messages = notice;
do $$ begin if coalesce((select nom from caisse_environnement), 'production') <> 'test' then raise exception 'ÉCHEC : base de TEST uniquement.'; end if; end $$;
create or replace function pg_temp.verifier(p_cond boolean, p_motif text) returns void language plpgsql as $$
begin if p_cond is not true then raise exception 'ÉCHEC : %', p_motif; end if; raise notice 'OK  %', p_motif; end $$;
create or replace function pg_temp.doit_echouer(p_sql text, p_motif text) returns void language plpgsql as $$
begin begin execute p_sql; exception when others then raise notice 'OK  % — refusé : %', p_motif, sqlerrm; return; end; raise exception 'ÉCHEC : % — accepté', p_motif; end $$;
insert into auth.users (id) values ('a5000000-0000-0000-0000-000000000001'), ('a5000000-0000-0000-0000-000000000009') on conflict do nothing;
select set_config('test.owner', 'a5000000-0000-0000-0000-000000000001', false), set_config('test.admin', '', false);
select pg_temp.verifier(applis_masquees() = '{}', 'au départ, toutes les applis sont affichées');
select applis_masquer('{verbatim,macom,macom,gestion,"pas bon!"}');
select pg_temp.verifier(applis_masquees() = '{macom,verbatim}', 'applis masquées enregistrées (l''espace gérant ne se masque pas, doublons et noms invalides écartés)');
select set_config('test.admin', 'non', false);
select pg_temp.verifier(applis_masquees() = '{macom,verbatim}', 'un responsable lit le réglage');
select pg_temp.doit_echouer($$select applis_masquer('{}')$$, 'un responsable ne change pas le réglage');
select set_config('test.owner', 'a5000000-0000-0000-0000-000000000009', false), set_config('test.admin', '', false);
select pg_temp.verifier(applis_masquees() = '{}', 'un autre établissement a son propre réglage');
select pg_temp.verifier(not has_function_privilege('anon', 'public.applis_masquees()', 'execute'), 'rien sans compte');
select 'APPLIS AFFICHÉES : TOUS LES TESTS OK' as resultat;
