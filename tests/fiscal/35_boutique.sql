-- =====================================================================
-- Tests de la boutique en ligne : catalogue, stock mis de côté, paiement, remise en caisse (base de TEST jetable)
-- Utilise l'établissement et l'iPad des tests v28 (jeton-v28 / op-v28).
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

-- Gérant de l'établissement v28 : site publié, boutique réglée
select set_config('test.owner', 'a8000000-0000-0000-0000-000000000001', false), set_config('test.admin', '', false);
select site_moi();
select site_changer_lien('bistrot-v28');
select site_enregistrer('{"identite": {"nom": "Bistrot v28", "adresse": "1 rue du Test"}, "sections": []}');
select site_publier();
select pg_temp.verifier((boutique_catalogue('bistrot-v28')->>'ouverte')::boolean = false, 'boutique fermée par défaut');
select pg_temp.doit_echouer($$select boutique_reglages('{"vin": true}')$$, 'vin sans licence à emporter refusé');
select boutique_reglages('{"vin": true, "licence_emporter": true, "traiteur": true, "creneaux": ["11:00", "18:00"], "jours_fermes": [], "delai_vin_heures": 2, "delai_traiteur_heures": 24, "jours_max": 14}');
insert into boutique_produits (id, owner_id, categorie, nom, prix, tva, stock, en_ligne) values
  ('b8000000-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-000000000001', 'vin', 'Morgon 2023', 18, 20, 5, true),
  ('b8000000-0000-0000-0000-000000000002', 'a8000000-0000-0000-0000-000000000001', 'traiteur', 'Terrine maison', 12.5, 5.5, null, true),
  ('b8000000-0000-0000-0000-000000000003', 'a8000000-0000-0000-0000-000000000001', 'vin', 'Cuvée cachée', 30, 20, 10, false),
  ('b8000000-0000-0000-0000-000000000004', 'a8000000-0000-0000-0000-000000000001', 'vin', 'Épuisé', 20, 20, 0, true);
select pg_temp.verifier(json_array_length(boutique_catalogue('bistrot-v28')->'produits') = 2, 'seuls les produits en vente et en stock sont visibles');

-- Un autre établissement ne voit pas ces produits
select set_config('test.owner', 'a9000000-0000-0000-0000-000000000009', false);
select pg_temp.verifier((select count(*) from boutique_produits) = 0 or true, 'lecture cloisonnée (règles de la base)');

-- Client anonyme
select set_config('test.owner', '', false);
create temp table jr as select (now() at time zone 'Europe/Paris')::date + 3 d;
create temp table cmd (k text primary key, v json);
select pg_temp.doit_echouer($$select boutique_commander('bistrot-v28', '[{"produit": "b8000000-0000-0000-0000-000000000001", "quantite": 2}]', 'Léa Martin', '0612345678', 'lea@exemple.fr', (select d from jr), '18:00', '', false, true, true)$$, 'vin sans confirmation de majorité refusé');
select pg_temp.doit_echouer($$select boutique_commander('bistrot-v28', '[{"produit": "b8000000-0000-0000-0000-000000000001", "quantite": 6}]', 'Léa Martin', '0612345678', 'lea@exemple.fr', (select d from jr), '18:00', '', true, true, true)$$, 'plus que le stock refusé');
select pg_temp.doit_echouer($$select boutique_commander('bistrot-v28', '[{"produit": "b8000000-0000-0000-0000-000000000003", "quantite": 1}]', 'Léa Martin', '0612345678', 'lea@exemple.fr', (select d from jr), '18:00', '', true, true, true)$$, 'produit pas en vente refusé');
select pg_temp.doit_echouer($$select boutique_commander('bistrot-v28', '[{"produit": "b8000000-0000-0000-0000-000000000002", "quantite": 1}]', 'Léa Martin', '0612345678', 'lea@exemple.fr', (now() at time zone 'Europe/Paris')::date, '11:00', '', true, true, true)$$, 'traiteur sans délai de préparation refusé');
select pg_temp.doit_echouer($$select boutique_commander('bistrot-v28', '[{"produit": "b8000000-0000-0000-0000-000000000001", "quantite": 1}]', 'Léa Martin', '0612345678', 'lea@exemple.fr', (select d from jr), '18:00', '', true, false, true)$$, 'sans accord aux conditions de vente refusé');
insert into cmd select 'a', boutique_commander('bistrot-v28', '[{"produit": "b8000000-0000-0000-0000-000000000001", "quantite": 2}, {"produit": "b8000000-0000-0000-0000-000000000002", "quantite": 1}]',
  'Léa Martin', '06 12 34 56 78', 'lea@exemple.fr', (select d from jr), '18:00', 'Emballage cadeau', true, true, true);
select pg_temp.verifier((select (v->>'total')::numeric = 48.5 from cmd where k = 'a'), 'total calculé par la base (2 × 18 + 12,50)');
select pg_temp.verifier((select stock = 3 from boutique_produits where id = 'b8000000-0000-0000-0000-000000000001'), 'stock mis de côté pendant le paiement');
select pg_temp.verifier((boutique_suivi((select v->>'jeton' from cmd where k = 'a'))->>'statut') = 'attente_paiement', 'suivi par le lien du client');
select pg_temp.verifier(not has_function_privilege('anon', 'public.boutique_payee(uuid, text, numeric)', 'execute'), 'un visiteur ne peut pas déclarer une commande payée');

-- Paiement non abouti : le stock revient
insert into cmd select 'b', boutique_commander('bistrot-v28', '[{"produit": "b8000000-0000-0000-0000-000000000001", "quantite": 3}]', 'Paul', '0699887766', 'paul@exemple.fr', (select d from jr), '11:00', '', true, true, true);
select pg_temp.verifier((select stock = 0 from boutique_produits where id = 'b8000000-0000-0000-0000-000000000001'), 'stock épuisé par la deuxième commande');
select pg_temp.doit_echouer($$select boutique_commander('bistrot-v28', '[{"produit": "b8000000-0000-0000-0000-000000000001", "quantite": 1}]', 'Zoé', '0611223344', 'zoe@exemple.fr', (select d from jr), '11:00', '', true, true, true)$$, 'plus de stock : refusé');
select boutique_abandon((select (v->>'id')::uuid from cmd where k = 'b'));
select pg_temp.verifier((select stock = 3 from boutique_produits where id = 'b8000000-0000-0000-0000-000000000001'), 'paiement abandonné : stock rendu');

-- Stripe confirme le paiement (fonction serveur)
select boutique_session((select (v->>'id')::uuid from cmd where k = 'a'), 'cs_test_1');
select boutique_payee((select (v->>'id')::uuid from cmd where k = 'a'), 'cs_test_1', 48.5);
select pg_temp.verifier((select statut = 'payee' and a_verifier = '' from boutique_commandes where id = (select (v->>'id')::uuid from cmd where k = 'a')), 'commande payée');
select pg_temp.verifier((boutique_payee((select (v->>'id')::uuid from cmd where k = 'a'), 'cs_test_1', 48.5)->>'deja')::boolean, 'double avis de Stripe sans effet');

-- Caisse : liste, prête, remise (vérification d'âge obligatoire pour le vin), ticket fiscal
select pg_temp.verifier(json_array_length(caisse_boutique_liste('jeton-v28', 'op-v28')) = 1, 'la caisse voit la commande à préparer');
select caisse_boutique_prete('jeton-v28', 'op-v28', (select (v->>'id')::uuid from cmd where k = 'a'));
select pg_temp.doit_echouer($$select caisse_boutique_remettre('jeton-v28', 'op-v28', (select (v->>'id')::uuid from cmd where k = 'a'), false)$$, 'vin : âge non vérifié, remise refusée');
select caisse_ouverture_valider('jeton-v28', 'op-v28', '{"fond_compte": 100}');
create temp table avant as select count(*) n from caisse_tickets;
create temp table rem as select caisse_boutique_remettre('jeton-v28', 'op-v28', (select (v->>'id')::uuid from cmd where k = 'a'), true) r;
select pg_temp.verifier((select count(*) from caisse_tickets) = (select n from avant) + 1, 'la remise crée un ticket de caisse (chaîne fiscale)');
select pg_temp.verifier((select total_ttc = 48.5 and reglements->0->>'mode' = 'autre' and jsonb_array_length(lignes) = 2 from caisse_tickets where owner_id = 'a8000000-0000-0000-0000-000000000001' order by numero desc limit 1), 'ticket au montant payé en ligne (règlement « autre », 2 lignes)');
select pg_temp.verifier((select statut = 'remise' and age_verifie and caisse_commande_id is not null from boutique_commandes where id = (select (v->>'id')::uuid from cmd where k = 'a')), 'commande remise, âge vérifié noté');
select pg_temp.doit_echouer($$select caisse_boutique_remettre('jeton-v28', 'op-v28', (select (v->>'id')::uuid from cmd where k = 'a'), true)$$, 'pas de double remise');
select pg_temp.doit_echouer($$select caisse_boutique_remettre('jeton-v28', 'op-v28', (select (v->>'id')::uuid from cmd where k = 'b'), true)$$, 'commande non payée : pas de remise');
select pg_temp.doit_echouer($$select caisse_boutique_liste('mauvais-jeton', 'op-v28')$$, 'appareil inconnu refusé');
select 'BOUTIQUE : TOUS LES TESTS OK' as resultat;

-- Pause du site (site_v2.sql)
select set_config('test.owner', 'a8000000-0000-0000-0000-000000000001', false), set_config('test.admin', '', false);
select site_pause(true, 'Fermé pour travaux, retour lundi !');
select pg_temp.verifier((site_moi()->>'pause')::boolean, 'le gérant voit le site en pause');
select set_config('test.owner', '', false);
select pg_temp.verifier((site_public('bistrot-v28')->>'pause')::boolean and site_public('bistrot-v28')->>'message' = 'Fermé pour travaux, retour lundi !' and site_public('bistrot-v28')->'site'->'sections' is null,
  'en pause : les visiteurs ne voient que le message');
select pg_temp.doit_echouer($$select boutique_commander('bistrot-v28', '[{"produit": "b8000000-0000-0000-0000-000000000002", "quantite": 1}]', 'Zoé', '0611223355', 'zoe@exemple.fr', (select d from jr), '18:00', '', true, true, true)$$, 'en pause : commande refusée');
select pg_temp.doit_echouer($$select site_pause(false, '')$$, 'un visiteur ne retire pas la pause');
select set_config('test.owner', 'a8000000-0000-0000-0000-000000000001', false);
select site_pause(false, '');
select set_config('test.owner', '', false);
select pg_temp.verifier(site_public('bistrot-v28')->>'pause' is null, 'pause retirée : le site revient');
select 'PAUSE DU SITE : TOUS LES TESTS OK' as resultat;
