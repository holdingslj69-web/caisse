-- Tests : fiches fournisseurs, échéances, alertes « facture à payer » (base de TEST)
\set ON_ERROR_STOP 1
set client_min_messages = notice;
do $$ begin if coalesce((select nom from caisse_environnement), 'production') <> 'test' then raise exception 'ÉCHEC : base de TEST uniquement.'; end if; end $$;
create or replace function pg_temp.verifier(p_cond boolean, p_motif text) returns void language plpgsql as $$
begin if p_cond is not true then raise exception 'ÉCHEC : %', p_motif; end if; raise notice 'OK  %', p_motif; end $$;
create or replace function pg_temp.doit_echouer(p_sql text, p_motif text) returns void language plpgsql as $$
begin begin execute p_sql; exception when others then raise notice 'OK  % — refusé : %', p_motif, sqlerrm; return; end; raise exception 'ÉCHEC : % — accepté', p_motif; end $$;
create table if not exists public.t_alertes (owner_id uuid, type text, titre text, corps text, vue text, cle text unique);
create or replace function public.alerte_creer(p_owner uuid, p_type text, p_employee uuid, p_titre text, p_corps text, p_vue text, p_cle text) returns int language plpgsql security definer set search_path = public as $$
begin insert into t_alertes values (p_owner, p_type, p_titre, p_corps, p_vue, p_cle) on conflict do nothing; return case when found then 1 else 0 end; end $$;
-- Délais, calculés à la main
select pg_temp.verifier(ged_echeance('2027-01-15', 30, 'facture') = '2027-02-14', '30 jours après la facture');
select pg_temp.verifier(ged_echeance('2027-01-15', 45, 'fin_mois') = '2027-03-17' and ged_echeance('2027-01-15', 45, 'jours_fin_mois') = '2027-03-31', '45 jours fin de mois : les deux calculs');
select pg_temp.verifier(ged_echeance('2027-01-12', 30, 'decade') = '2027-02-19' and ged_echeance('2027-02-28', 30, 'decade') = '2027-03-30', '30 jours fin de décade');
select pg_temp.verifier(ged_echeance_legale('2027-01-12', 'viande') = '2027-02-01' and ged_echeance_legale('2027-01-12', 'alcool') = '2027-03-02', 'repères légaux : viande fraîche, alcools forts');
insert into auth.users (id) values ('a7000000-0000-0000-0000-000000000001'), ('a7000000-0000-0000-0000-000000000009') on conflict do nothing;
select set_config('test.owner', 'a7000000-0000-0000-0000-000000000001', false), set_config('test.admin', '', false);
create or replace function pg_temp.auj() returns date language sql as $$ select (now() at time zone 'Europe/Paris')::date $$;
set role authenticated;
-- fiche de Brigade déjà là, avec un champ que Documents ne connaît pas
insert into brigade_docs (owner_id, col, id, data) values ('a7000000-0000-0000-0000-000000000001', 'fournisseurs', 'metro--lyon', '{"nom":"Metro","ville":"Lyon","type":"Grossiste","special":"x"}');
insert into ged_documents (owner_id, type, fournisseur, fournisseur_id, date_doc, numero, montant_ttc, chemin, empreinte, source, brigade_facture_id, echeance) values
  ('a7000000-0000-0000-0000-000000000001', 'facture', 'Metro', 'metro--lyon', pg_temp.auj() - 10, 'M1', 120.5, 'a7000000-0000-0000-0000-000000000001/a.pdf', repeat('1', 64), 'brigade', 'f1', null),
  ('a7000000-0000-0000-0000-000000000001', 'facture', 'Metro', 'metro--lyon', pg_temp.auj() - 10, 'M1', 120.5, 'a7000000-0000-0000-0000-000000000001/a2.pdf', repeat('2', 64), 'brigade', 'f1', null),
  ('a7000000-0000-0000-0000-000000000001', 'facture', 'Cave Durand', '', pg_temp.auj() - 5, 'C1', 300, 'a7000000-0000-0000-0000-000000000001/b.pdf', repeat('3', 64), 'import', null, pg_temp.auj() + 3),
  ('a7000000-0000-0000-0000-000000000001', 'facture', 'Ancien', '', pg_temp.auj() - 400, 'V1', 50, 'a7000000-0000-0000-0000-000000000001/c.pdf', repeat('4', 64), 'import', null, null);
insert into brigade_docs (owner_id, col, id, data) values ('a7000000-0000-0000-0000-000000000001', 'data/users/a7000000-0000-0000-0000-000000000001/compta/factures', 'f2',
  jsonb_build_object('id', 'f2', 'f', 'metro--lyon', 'fn', 'Metro', 'd', pg_temp.auj() - 1, 'num', 'M2', 'total', 80, 'at', floor(extract(epoch from now()) * 1000)));
create or replace function pg_temp.fac(p text) returns jsonb language sql as $$ select f from jsonb_array_elements(ged_a_payer()->'factures') f where f->>'numero' = p $$;
select pg_temp.verifier(jsonb_array_length(ged_a_payer()->'factures') = 4, 'deux pages d''une facture = une seule ; facture saisie sans fichier comptée');
select pg_temp.verifier((pg_temp.fac('M1')->>'echeance')::date = pg_temp.auj() + 20 and pg_temp.fac('M1')->>'origine' = 'defaut', 'sans réglage : 30 jours');
select pg_temp.verifier((pg_temp.fac('C1')->>'echeance')::date = pg_temp.auj() + 3 and pg_temp.fac('C1')->>'origine' = 'facture', 'échéance lue sur la facture');
select ged_fournisseur_enregistrer('metro--lyon', '{"nom":"Metro Vaise","ville":"Lyon","tel":"0400000000","delai":12,"delai_base":"facture","avant":3,"jours_commande":[1,4,4,9],"famille":"autre"}');
select pg_temp.verifier((select data->>'special' = 'x' and data->>'type' = 'Grossiste' and data->>'contact' = '0400000000' and data->'jours_commande' = '[1, 4]' from brigade_docs where id = 'metro--lyon'), 'la fiche garde ce que Brigade y a mis');
select pg_temp.verifier((pg_temp.fac('M1')->>'echeance')::date = pg_temp.auj() + 2 and pg_temp.fac('M1')->>'fournisseur' = 'Metro Vaise', 'le délai du fournisseur change l''échéance de ses factures');
select pg_temp.verifier((select count(*) from ged_documents where fournisseur = 'Metro Vaise') = 2, 'ses documents prennent le nouveau nom');
select pg_temp.doit_echouer($$select ged_fournisseur_enregistrer('', '{"nom":"metro vaise","ville":"lyon"}')$$, 'deux fiches pour le même fournisseur');
select pg_temp.doit_echouer($$select ged_fournisseur_enregistrer('', '{"nom":"X","delai":"-3"}')$$, 'délai incorrect');
select pg_temp.verifier((select count(*) from jsonb_array_elements(ged_fournisseurs()) f where f->>'id' = '') = 2, 'fournisseurs lus sur les documents, sans fiche');
select ged_fournisseur_enregistrer('', '{"nom":"Cave Durand","paiement":"virement"}');
select pg_temp.verifier((select fournisseur_id <> '' from ged_documents where numero = 'C1'), 'nouvelle fiche reliée à ses documents');
select pg_temp.verifier((select (f->>'du')::numeric = 200.5 from jsonb_array_elements(ged_fournisseurs()) f where f->>'id' = 'metro--lyon'), 'total dû par fournisseur');
select pg_temp.doit_echouer('select ged_factures(''a7000000-0000-0000-0000-000000000001'')', 'fonction interne fermée');
reset role;
-- Alertes : M1 (J-2, prévenir 3 j avant) et C1 (J-3) ; M2 (J+11) trop tôt ; V1 ancienne
select ged_alertes_factures();
select pg_temp.verifier(ged_alertes_factures() = 0, 'chaque alerte une seule fois');
select pg_temp.verifier((select count(*) from t_alertes where owner_id = 'a7000000-0000-0000-0000-000000000001') = 2, 'alertes avant l''échéance, pas pour les anciennes factures');
select pg_temp.verifier(exists (select 1 from t_alertes where titre like 'À payer avant le % : Metro Vaise' and corps = 'facture n° M1, 120,50 € TTC.' and vue = 'factures'), 'texte de l''alerte');
set role authenticated;
select ged_echeance_fixer((pg_temp.fac('M1')->>'ref'), pg_temp.auj() - 1);
reset role;
select pg_temp.verifier(ged_alertes_factures() = 1, 'une alerte de retard');
select pg_temp.verifier(exists (select 1 from t_alertes where titre = 'Facture en retard : Metro Vaise'), 'facture en retard');
set role authenticated;
select pg_temp.verifier(ged_payer(array['f1', 'inconnue'], pg_temp.auj()) = 1 and pg_temp.fac('M1')->>'paye_le' = pg_temp.auj()::text, 'marquée payée');
select pg_temp.doit_echouer('select ged_payer(array[''f2''], current_date + 5)', 'paiement dans le futur');
select ged_fournisseur_enregistrer('metro--lyon', '{"nom":"Metro Vaise","ville":"Lyon","paiement":"comptant"}');
select pg_temp.verifier(pg_temp.fac('M2')->>'paye_le' is not null, 'payé comptant : rien à payer');
select set_config('test.owner', 'a7000000-0000-0000-0000-000000000009', false);
select pg_temp.verifier(jsonb_array_length(ged_a_payer()->'factures') = 0 and jsonb_array_length(ged_fournisseurs()) = 0 and ged_payer(array['f2'], current_date) = 0, 'un autre établissement ne voit et ne change rien');
reset role;
select pg_temp.verifier(not has_function_privilege('anon', 'public.ged_a_payer()', 'execute') and not has_table_privilege('authenticated', 'public.ged_paiements', 'select'), 'aucun accès sans compte');
drop function public.alerte_creer(uuid, text, uuid, text, text, text, text); drop table public.t_alertes;
select 'FACTURES À PAYER : TOUS LES TESTS OK' as resultat;
