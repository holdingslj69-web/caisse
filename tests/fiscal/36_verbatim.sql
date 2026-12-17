-- Tests de Verbatim : chacun ne voit que ses comptes rendus ; personnes prévenues obligatoire ; ménage des entretiens (base de TEST)
\set ON_ERROR_STOP 1
set client_min_messages = notice;
do $$ begin if coalesce((select nom from caisse_environnement), 'production') <> 'test' then raise exception 'ÉCHEC : base de TEST uniquement.'; end if; end $$;
create or replace function pg_temp.verifier(p_cond boolean, p_motif text) returns void language plpgsql as $$
begin if p_cond is not true then raise exception 'ÉCHEC : %', p_motif; end if; raise notice 'OK  %', p_motif; end $$;
create or replace function pg_temp.doit_echouer(p_sql text, p_motif text) returns void language plpgsql as $$
begin begin execute p_sql; exception when others then raise notice 'OK  % — refusé : %', p_motif, sqlerrm; return; end; raise exception 'ÉCHEC : % — accepté', p_motif; end $$;
insert into auth.users (id) values ('a7000000-0000-0000-0000-000000000001'), ('a7000000-0000-0000-0000-000000000002'), ('a7000000-0000-0000-0000-000000000009') on conflict do nothing;
grant usage on schema public to authenticated;
set role authenticated;
-- Le gérant
select set_config('test.owner', 'a7000000-0000-0000-0000-000000000001', false), set_config('test.uid', 'a7000000-0000-0000-0000-000000000001', false);
select pg_temp.verifier((verbatim_moi()->>'reunions')::int = 0, 'ouverture : aucune réunion');
insert into verbatim_reunions (owner_id, titre, modele, personnes_prevenues, transcription) values ('a7000000-0000-0000-0000-000000000001', 'RDV boissons', 'fournisseur', true, 'Le fût de 30 litres passe à 112 euros.');
select pg_temp.doit_echouer($$insert into verbatim_reunions (owner_id, personnes_prevenues, transcription) values ('a7000000-0000-0000-0000-000000000001', false, 'texte')$$, 'sans avoir prévenu les personnes présentes : refusé');
-- Un responsable du même établissement ne voit pas les réunions du gérant
select set_config('test.uid', 'a7000000-0000-0000-0000-000000000002', false);
select pg_temp.verifier((select count(*) from verbatim_reunions) = 0, 'un responsable ne voit pas les comptes rendus du gérant');
update verbatim_reunions set titre = 'piraté';
select pg_temp.doit_echouer($$insert into verbatim_reunions (owner_id, user_id, personnes_prevenues, transcription) values ('a7000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000001', true, 'faux')$$, 'écrire au nom d''un autre : refusé');
-- Un autre établissement non plus
select set_config('test.owner', 'a7000000-0000-0000-0000-000000000009', false), set_config('test.uid', 'a7000000-0000-0000-0000-000000000009', false);
select pg_temp.verifier((select count(*) from verbatim_reunions) = 0, 'un autre établissement ne voit rien');
-- Retour du gérant
select set_config('test.owner', 'a7000000-0000-0000-0000-000000000001', false), set_config('test.uid', 'a7000000-0000-0000-0000-000000000001', false);
select pg_temp.verifier((select titre from verbatim_reunions) = 'RDV boissons', 'le compte rendu du gérant est intact');
reset role;
insert into verbatim_reunions (owner_id, user_id, modele, personnes_prevenues, transcription, cree_le) values ('a7000000-0000-0000-0000-000000000001', 'a7000000-0000-0000-0000-000000000001', 'entretien', true, 'Candidat ancien', now() - interval '25 months');
update verbatim_reunions set cree_le = now() - interval '25 months' where transcription = 'Candidat ancien';
select verbatim_moi();
select pg_temp.verifier(not exists (select 1 from verbatim_reunions where transcription = 'Candidat ancien'), 'entretien d''embauche de plus de 2 ans effacé (RGPD)');
select pg_temp.verifier(not has_table_privilege('anon', 'public.verbatim_reunions', 'select'), 'aucun accès sans compte');
select 'VERBATIM : TOUS LES TESTS OK' as resultat;
