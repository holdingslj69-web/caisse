-- Première ouverture : formulaire de départ et mini-tutos. Base LOCALE de test uniquement (suite de 10_suite.sql).
\set ON_ERROR_STOP 1
set client_min_messages = notice;
create or replace function pg_temp.verifier(c boolean, m text) returns void language plpgsql as $$ begin if c is not true then raise exception 'ÉCHEC : %', m; end if; raise notice 'OK  %', m; end $$;
create or replace function pg_temp.refuse(q text, comme text, m text) returns void language plpgsql as $$
declare e text := ''; begin begin execute q; exception when others then e := sqlerrm; end;
  perform pg_temp.verifier(e ilike comme, m || case when e ilike comme then '' else ' (reçu : ' || coalesce(nullif(e, ''), 'accepté') || ')' end); end $$;
create or replace function pg_temp.moi(u text) returns void language sql as $$ select set_config('test.uid', u, false) $$;
\set D '''d0000000-0000-0000-0000-00000000000d'''
\set S '''d0000000-0000-0000-0000-0000000000d1'''
\set I '''c0000000-0000-0000-0000-00000000000c'''
insert into auth.users (id, email) values (:D, 'd@exemple.fr'), (:S, 'sd@exemple.fr');
set role authenticated; select pg_temp.moi(:D); select public.etablissement_creer('Chez D', 'x', 'x');
insert into employees (first_name, last_name, user_id) values ('Dan', 'D', :S);
reset role; select public.suite_paiement('d1', 'x', :D, array['schedule','hygiene','brigade','carte','macom'], 'sd', current_date + 30);
set role authenticated; select pg_temp.moi(:D);
select pg_temp.verifier(public.suite_accueil()->>'a_faire' = '["commun","schedule","hygiene","brigade","carte","macom"]', 'Départ : une partie commune puis une par module ouvert');
select pg_temp.refuse('select public.suite_demarrage_enregistrer(''commun'', ''{"enseigne":""}'')', 'Indique le nom%', 'Départ : le nom du restaurant est obligatoire');
select pg_temp.refuse('select public.suite_demarrage_enregistrer(''commun'', ''{"enseigne":"X","code_postal":"75"}'')', 'Le code postal%', 'Départ : code postal vérifié');
select pg_temp.refuse('select public.suite_demarrage_enregistrer(''commun'', ''{"enseigne":"X","siret":"12"}'')', 'Le SIRET%', 'Départ : SIRET vérifié');
select public.suite_demarrage_enregistrer('commun', '{"enseigne":"La Table de D","type":"Brasserie","raison_sociale":"SARL D","siret":"123 456 789 01234","adresse":"1 rue A","code_postal":"33000","ville":"Bordeaux","telephone":"0102030405"}');
select pg_temp.verifier((select nom from etablissements) = 'La Table de D' and (select siret || adresse from employeur) = '123456789012341 rue A, 33000 Bordeaux' and public.suite_demarrage_lire()->'identite'->>'code_postal_ville' = '33000 Bordeaux', 'Départ : une seule saisie, reprise dans Schedule et la DPAE');
select public.suite_demarrage_enregistrer('schedule', '{"horaires":{"1":"Fermé","2":"12h–14h30 · 19h–22h30"},"code_ape":"56.10a","sante_travail":"AHI"}');
select pg_temp.verifier((select string_agg(horaires, '|' order by jour_semaine) from horaires_restaurant) = 'Fermé|12h–14h30 · 19h–22h30' and (select code_ape || raison_sociale from employeur) = '56.10ASARL D', 'Schedule : horaires et employeur');
select pg_temp.refuse('select public.suite_demarrage_enregistrer(''hygiene'', ''{"equipements":[{"nom":"F","type":"four"}]}'')', 'Type d%', 'Hygiène : type d''appareil vérifié');
select public.suite_demarrage_enregistrer('hygiene', '{"equipements":[{"nom":"Frigo 1","type":"frigo"},{"nom":"Congélo","type":"congelateur"},{"nom":"","type":"frigo"}],"resp":"Dan","fait":["friture","cru"],"ddpp":"0500000000"}');
select pg_temp.verifier((select string_agg(nom || min_c || '/' || max_c, ',' order by ordre) from hyg_equipements) = 'Frigo 10.0/3.0,Congélo-25.0/-18.0' and (select count(*) from hyg_taches) = 10, 'Hygiène : ses frigos, avec les bonnes limites, et un plan de nettoyage');
select pg_temp.verifier((select contenu->>'resp' = 'Dan' and contenu->'fait' = '["friture","cru"]' and contenu->>'ddpp' = '0500000000' from hyg_pms), 'Hygiène : le plan sanitaire est déjà commencé');
insert into hyg_releves (equipement_id, valeur) select id, 2 from hyg_equipements where nom = 'Frigo 1';
select public.suite_demarrage_enregistrer('hygiene', '{"equipements":[{"nom":"Frigo 1","type":"frigo"},{"nom":"Bar","type":"bar"}]}');
select pg_temp.verifier((select count(*) from hyg_equipements) = 3 and (select contenu->>'resp' from hyg_pms) = 'Dan', 'Hygiène : refaire le formulaire n''efface ni frigo relevé ni réponse');
select pg_temp.refuse('select public.suite_demarrage_enregistrer(''brigade'', ''{"marges":{"cuisine":"12"}}'')', 'La marge visée%', 'Achats & Marges : marge vérifiée');
select public.suite_demarrage_enregistrer('brigade', '{"marges":{"cuisine":"70","bar":"78"},"fournisseurs":[{"nom":"Metro","tel":"01","jours_commande":[1,4],"delai":"30"},{"nom":""}]}');
select public.suite_demarrage_enregistrer('brigade', '{"fournisseurs":[{"nom":"METRO"}]}');
select pg_temp.verifier((select data->>'cuisine' from brigade_docs where id = 'marges') = '70' and (select count(*) from brigade_docs where col = 'fournisseurs') = 1 and (select data->'jours_commande' from brigade_docs where col = 'fournisseurs') = '[1, 4]', 'Achats & Marges : marges visées et fournisseurs, sans doublon');
select public.suite_demarrage_enregistrer('carte', '{"viandes":"Bœuf : France"}');
select pg_temp.verifier((select titre || '|' || sous_titre || '|' || adresse from carte_reglages) = 'La Table de D|Brasserie|1 rue A, 33000 Bordeaux', 'La Carte : son nom et son adresse, jamais ceux du Bistrot');
select pg_temp.refuse('select public.suite_demarrage_enregistrer(''macom'', ''{"instagram":"javascript:x"}'')', 'Le lien Instagram%', 'Ma Com'' : liens vérifiés');
select public.suite_demarrage_enregistrer('macom', '{"instagram":"https://instagram.com/d","rythme":"4"}');
select pg_temp.verifier((select nom_commerce || type_commerce || ville || publications_semaine from macom_reglages) = 'La Table de DBrasserieBordeaux4', 'Ma Com'' : nom, type et ville repris');
select public.suite_demarrage_enregistrer('macom', '{}'); select public.suite_demarrage_enregistrer('carte', '{}');
select pg_temp.verifier((select lien_instagram from macom_reglages) = 'https://instagram.com/d' and (select mention_viandes from carte_reglages) = 'Bœuf : France' and public.suite_demarrage_lire()->'marges'->>'bar' = '78', 'Départ : une réponse vide n''efface rien, les marges se relisent');
select pg_temp.verifier(public.suite_accueil()->>'a_faire' = '[]', 'Départ : tout est rempli, on ne redemande plus');
select public.suite_tuto_vu('hygiene'); select public.suite_tuto_vu('hygiene');
select pg_temp.verifier(public.suite_accueil()->>'tutos' = '["hygiene"]', 'Tuto : vu une fois, retenu');
select pg_temp.refuse('select * from suite_tutos', 'permission denied%', 'Tuto : table fermée');
select pg_temp.moi(:S);
select pg_temp.verifier(public.suite_accueil()->>'a_faire' = '[]' and public.suite_accueil()->>'tutos' = '[]', 'Salarié : pas de formulaire, ses propres tutos');
select pg_temp.refuse('select public.suite_demarrage_enregistrer(''commun'', ''{"enseigne":"X"}'')', 'Réservé%', 'Salarié : ne peut pas remplir le formulaire');
select pg_temp.refuse('select public.suite_demarrage_lire()', 'Réservé%', 'Salarié : ne lit pas les réponses');
-- Module ajouté plus tard : seulement sa partie
select pg_temp.moi('b0000000-0000-0000-0000-00000000000b');
select public.suite_demarrage_enregistrer('commun', '{"enseigne":"Chez B"}');
select pg_temp.verifier(public.suite_accueil()->>'a_faire' = '["brigade"]', 'Module seul : seulement sa partie');
select pg_temp.refuse('select public.suite_demarrage_enregistrer(''hygiene'', ''{}'')', 'ABONNEMENT:%', 'Module non payé : pas de formulaire');
select public.suite_demarrage_passer('brigade');
select pg_temp.verifier(public.suite_accueil()->>'a_faire' = '[]', 'Partie passée : on ne redemande plus');
select pg_temp.moi(:I);
select pg_temp.verifier(public.suite_accueil()->>'a_faire' = '[]', 'Le Bistrot : aucun formulaire');
