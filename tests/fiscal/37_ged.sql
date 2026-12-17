-- Tests des Documents (GED) : classement, recherche, fichier non modifiable, factures gardées 10 ans, cloisonnement (base de TEST)
\set ON_ERROR_STOP 1
set client_min_messages = notice;
do $$ begin if coalesce((select nom from caisse_environnement), 'production') <> 'test' then raise exception 'ÉCHEC : base de TEST uniquement.'; end if; end $$;
create or replace function pg_temp.verifier(p_cond boolean, p_motif text) returns void language plpgsql as $$
begin if p_cond is not true then raise exception 'ÉCHEC : %', p_motif; end if; raise notice 'OK  %', p_motif; end $$;
create or replace function pg_temp.doit_echouer(p_sql text, p_motif text) returns void language plpgsql as $$
begin begin execute p_sql; exception when others then raise notice 'OK  % — refusé : %', p_motif, sqlerrm; return; end; raise exception 'ÉCHEC : % — accepté', p_motif; end $$;
insert into auth.users (id) values ('a6000000-0000-0000-0000-000000000001'), ('a6000000-0000-0000-0000-000000000009') on conflict do nothing;
select set_config('test.owner', 'a6000000-0000-0000-0000-000000000001', false), set_config('test.admin', '', false);
set role authenticated;
insert into ged_documents (owner_id, type, fournisseur, date_doc, numero, montant_ht, chemin, empreinte, format, source, brigade_facture_id, mots) values
  ('a6000000-0000-0000-0000-000000000001', 'facture', 'Métro Lyon', '2026-12-10', 'F-2026-118', 412.50, 'a6000000-0000-0000-0000-000000000001/2026/12/a.pdf', repeat('a', 64), 'Factur-X', 'brigade', 'fac1', 'beurre crème lait'),
  ('a6000000-0000-0000-0000-000000000001', 'facture', 'Brasserie de Lyon', '2026-11-02', 'B-77', 980, 'a6000000-0000-0000-0000-000000000001/2026/11/b.pdf', repeat('b', 64), 'PDF', 'import', null, 'fût blonde'),
  ('a6000000-0000-0000-0000-000000000001', 'contrat', 'Assureur', '2026-01-15', '', null, 'a6000000-0000-0000-0000-000000000001/2026/01/c.pdf', repeat('c', 64), 'PDF', 'import', null, 'multirisque');
select pg_temp.doit_echouer($$insert into ged_documents (owner_id, chemin, empreinte) values ('a6000000-0000-0000-0000-000000000001', 'x/y.pdf', repeat('a', 64))$$, 'même fichier déposé deux fois ou chemin hors du dossier de l''établissement : refusé');
select pg_temp.verifier(json_array_length(ged_chercher('beurre')) = 1, 'recherche plein texte (un mot de la facture)');
select pg_temp.verifier(json_array_length(ged_chercher('F-2026')) = 1, 'recherche par numéro de facture');
select pg_temp.verifier(json_array_length(ged_chercher('', 'facture', 'Brasserie de Lyon')) = 1, 'classement par fournisseur');
select pg_temp.verifier(json_array_length(ged_chercher('', '', '', 2026)) = 3, 'classement par année');
select pg_temp.verifier((ged_resume()->>'total')::int = 3 and json_array_length(ged_resume()->'fournisseurs') = 3, 'résumé : nombre de documents et fournisseurs');
update ged_documents set fournisseur = 'METRO Lyon Gerland', numero = 'F-2026-0118' where numero = 'F-2026-118';
select pg_temp.verifier(exists (select 1 from ged_documents where fournisseur = 'METRO Lyon Gerland'), 'le classement se corrige');
select pg_temp.doit_echouer($$update ged_documents set empreinte = repeat('d', 64) where fournisseur = 'METRO Lyon Gerland'$$, 'le fichier d''origine ne se modifie pas');
select pg_temp.doit_echouer($$delete from ged_documents where fournisseur = 'Brasserie de Lyon'$$, 'facture de moins de 10 ans : suppression refusée');
delete from ged_documents where type = 'contrat';
select pg_temp.verifier(not exists (select 1 from ged_documents where type = 'contrat'), 'un document non comptable peut être supprimé');
select pg_temp.verifier((select cree_par from ged_documents limit 1) <> '', 'auteur du dépôt noté');
-- Autre établissement
select set_config('test.owner', 'a6000000-0000-0000-0000-000000000009', false);
select pg_temp.verifier((select count(*) from ged_documents) = 0 and json_array_length(ged_chercher('')) = 0, 'un autre établissement ne voit aucun document');
select pg_temp.doit_echouer($$insert into ged_documents (owner_id, chemin, empreinte) values ('a6000000-0000-0000-0000-000000000001', 'a6000000-0000-0000-0000-000000000001/z.pdf', repeat('e', 64))$$, 'déposer chez un autre établissement : refusé');
reset role;
select pg_temp.verifier(not has_table_privilege('anon', 'public.ged_documents', 'select'), 'aucun accès sans compte');
select 'DOCUMENTS (GED) : TOUS LES TESTS OK' as resultat;
