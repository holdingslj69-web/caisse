-- =====================================================================
-- Tests caisse v28 : allergies sur les bons, formules, happy hour, pourboires, réservations (base de TEST jetable)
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

-- Établissement, iPad, serveur, journée ouverte, carte
insert into auth.users (id) values ('a8000000-0000-0000-0000-000000000001') on conflict do nothing;
insert into employees (id, owner_id, first_name, last_name, access_level) values
  ('a8000000-0000-0000-0000-000000000002', 'a8000000-0000-0000-0000-000000000001', 'Inès', 'Durand', 'manager') on conflict do nothing;
insert into caisse_parametres (owner_id, enseigne) values ('a8000000-0000-0000-0000-000000000001', 'Bistrot v28') on conflict do nothing;
insert into caisse_appareils (id, owner_id, nom, token_hash) values
  ('a8000000-0000-0000-0000-000000000003', 'a8000000-0000-0000-0000-000000000001', 'iPad v28', caisse_sha('jeton-v28')) on conflict do nothing;
insert into caisse_sessions (appareil_id, employee_id, token_hash, expire_le) values
  ('a8000000-0000-0000-0000-000000000003', 'a8000000-0000-0000-0000-000000000002', caisse_sha('op-v28'), now() + interval '2 hours');
select caisse_ouverture_valider('jeton-v28', 'op-v28', '{"fond_compte": 100}');
insert into caisse_categories (id, owner_id, nom) values
  ('a8000000-0000-0000-0000-0000000000c1', 'a8000000-0000-0000-0000-000000000001', 'Entrées'),
  ('a8000000-0000-0000-0000-0000000000c2', 'a8000000-0000-0000-0000-000000000001', 'Plats'),
  ('a8000000-0000-0000-0000-0000000000c3', 'a8000000-0000-0000-0000-000000000001', 'Bières'),
  ('a8000000-0000-0000-0000-0000000000c4', 'a8000000-0000-0000-0000-000000000001', 'Softs') on conflict do nothing;
insert into caisse_articles (id, owner_id, categorie_id, nom, prix, tva, destination) values
  ('a8000000-0000-0000-0000-0000000000a1', 'a8000000-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-0000000000c1', 'Œufs mayo', 7, 10, 'cuisine'),
  ('a8000000-0000-0000-0000-0000000000a2', 'a8000000-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-0000000000c2', 'Andouillette', 19, 10, 'cuisine'),
  ('a8000000-0000-0000-0000-0000000000a3', 'a8000000-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-0000000000c3', 'Pinte', 8, 20, 'bar'),
  ('a8000000-0000-0000-0000-0000000000a4', 'a8000000-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-0000000000c4', 'Limonade', 4, 10, 'bar') on conflict do nothing;
insert into caisse_tables (id, owner_id, nom) values ('a8000000-0000-0000-0000-0000000000b1', 'a8000000-0000-0000-0000-000000000001', '12') on conflict do nothing;

create temp table v28 (k text primary key, v text);

-- ------------------------------------------------------------------ 1. Allergies sur les bons
do $$
declare c json; cid uuid;
begin
  c := caisse_commande_ouvrir('jeton-v28', 'op-v28', 'a8000000-0000-0000-0000-0000000000b1', '', 2);
  cid := (c->>'id')::uuid; insert into v28 values ('cmd', cid::text);
  c := caisse_commande_allergies('jeton-v28', 'op-v28', cid, array['arachides', 'lait'], 'P2 végétarien');
  perform caisse_ajouter('jeton-v28', 'op-v28', cid, '[{"article": "a8000000-0000-0000-0000-0000000000a2"}]');
  perform caisse_envoyer('jeton-v28', 'op-v28', cid);
  perform pg_temp.verifier((select allergies from caisse_bons_poste where commande_id = cid limit 1) = 'Arachides, Lait · P2 végétarien',
    'les allergies de la table sont en tête du bon cuisine');
  perform caisse_commande_allergies('jeton-v28', 'op-v28', cid, array['arachides', 'lait', 'gluten'], '');
  perform pg_temp.verifier((select allergies from caisse_bons_poste where commande_id = cid limit 1) like '%Gluten%', 'un bon déjà en cuisine est mis à jour');
end $$;
select pg_temp.doit_echouer($$select caisse_commande_allergies('jeton-v28', 'op-v28', (select v::uuid from v28 where k = 'cmd'), array['chocolat'], '')$$, 'allergène inconnu');

-- ------------------------------------------------------------------ 2. Formules
insert into caisse_formules (id, owner_id, nom, prix) values ('a8000000-0000-0000-0000-0000000000f1', 'a8000000-0000-0000-0000-000000000001', 'Formule midi', 22);
insert into caisse_formule_etapes (id, owner_id, formule_id, nom, ordre, categories, obligatoire, suite) values
  ('a8000000-0000-0000-0000-0000000000e1', 'a8000000-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-0000000000f1', 'Entrée', 1, '{a8000000-0000-0000-0000-0000000000c1}', true, 1),
  ('a8000000-0000-0000-0000-0000000000e2', 'a8000000-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-0000000000f1', 'Plat', 2, '{a8000000-0000-0000-0000-0000000000c2}', true, 2),
  ('a8000000-0000-0000-0000-0000000000e3', 'a8000000-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-0000000000f1', 'Boisson', 3, '{a8000000-0000-0000-0000-0000000000c3}', false, 0);
do $$
declare cid uuid := (select v::uuid from v28 where k = 'cmd'); g uuid;
begin
  perform caisse_ajouter_formule('jeton-v28', 'op-v28', cid, 'a8000000-0000-0000-0000-0000000000f1',
    '[{"etape":"a8000000-0000-0000-0000-0000000000e1","article":"a8000000-0000-0000-0000-0000000000a1"},
      {"etape":"a8000000-0000-0000-0000-0000000000e2","article":"a8000000-0000-0000-0000-0000000000a2"},
      {"etape":"a8000000-0000-0000-0000-0000000000e3","article":"a8000000-0000-0000-0000-0000000000a3"}]');
  select formule_groupe into g from caisse_lignes where commande_id = cid and formule_groupe is not null limit 1;
  insert into v28 values ('groupe', g::text);
  perform pg_temp.verifier((select sum(prix) from caisse_lignes where formule_groupe = g) = 22, 'le prix de la formule (22 €) est réparti exactement sur les 3 plats');
  -- 7 + 19 + 8 = 34 à la carte : entrée 22×7/34 = 4,53 ; plat 22×19/34 = 12,29 ; pinte = le reste 5,18 (TVA 20 %)
  perform pg_temp.verifier((select prix from caisse_lignes where formule_groupe = g and article_id = 'a8000000-0000-0000-0000-0000000000a1') = 4.53
    and (select prix from caisse_lignes where formule_groupe = g and article_id = 'a8000000-0000-0000-0000-0000000000a3') = 5.18
    and (select tva from caisse_lignes where formule_groupe = g and article_id = 'a8000000-0000-0000-0000-0000000000a3') = 20,
    'ventilation au prorata des prix à la carte, chaque plat garde sa TVA (pinte à 20 %)');
  perform pg_temp.verifier((select bool_and(libelle like 'Formule midi · %') from caisse_lignes where formule_groupe = g), 'le nom de la formule est sur chaque ligne du ticket');
end $$;
select pg_temp.doit_echouer($$select caisse_ajouter_formule('jeton-v28', 'op-v28', (select v::uuid from v28 where k = 'cmd'), 'a8000000-0000-0000-0000-0000000000f1',
  '[{"etape":"a8000000-0000-0000-0000-0000000000e1","article":"a8000000-0000-0000-0000-0000000000a1"}]')$$, 'formule sans plat (étape obligatoire manquante)');
select pg_temp.doit_echouer($$select caisse_ajouter_formule('jeton-v28', 'op-v28', (select v::uuid from v28 where k = 'cmd'), 'a8000000-0000-0000-0000-0000000000f1',
  '[{"etape":"a8000000-0000-0000-0000-0000000000e1","article":"a8000000-0000-0000-0000-0000000000a2"},{"etape":"a8000000-0000-0000-0000-0000000000e2","article":"a8000000-0000-0000-0000-0000000000a2"}]')$$, 'un plat en guise d''entrée');
select pg_temp.doit_echouer($$update caisse_lignes set quantite = 2 where formule_groupe = (select v::uuid from v28 where k = 'groupe') and article_id = 'a8000000-0000-0000-0000-0000000000a1'$$, 'changer la quantité d''un plat de formule');
update caisse_formules set debut = (now() at time zone 'Europe/Paris')::time + interval '2 hours', fin = (now() at time zone 'Europe/Paris')::time + interval '3 hours'
  where id = 'a8000000-0000-0000-0000-0000000000f1';
select pg_temp.doit_echouer($$select caisse_ajouter_formule('jeton-v28', 'op-v28', (select v::uuid from v28 where k = 'cmd'), 'a8000000-0000-0000-0000-0000000000f1',
  '[{"etape":"a8000000-0000-0000-0000-0000000000e1","article":"a8000000-0000-0000-0000-0000000000a1"},{"etape":"a8000000-0000-0000-0000-0000000000e2","article":"a8000000-0000-0000-0000-0000000000a2"}]')$$, 'formule hors de ses horaires');

-- ------------------------------------------------------------------ 3. Happy hour
select pg_temp.doit_echouer($$insert into caisse_happy_hours (owner_id, debut, fin, type, valeur, alcool_categories)
  values ('a8000000-0000-0000-0000-000000000001', '00:00', '23:59', 'pourcent', 20, '{a8000000-0000-0000-0000-0000000000c3}')$$,
  'happy hour sur l''alcool sans boisson sans alcool en réduction (code de la santé publique)');
insert into caisse_happy_hours (owner_id, nom, debut, fin, type, valeur, alcool_categories, sans_alcool_categories)
  values ('a8000000-0000-0000-0000-000000000001', 'Happy hour', '00:00', '23:59', 'pourcent', 25, '{a8000000-0000-0000-0000-0000000000c3}', '{a8000000-0000-0000-0000-0000000000c4}');
do $$
declare cid uuid := (select v::uuid from v28 where k = 'cmd');
begin
  perform caisse_ajouter('jeton-v28', 'op-v28', cid, '[{"article":"a8000000-0000-0000-0000-0000000000a3"},{"article":"a8000000-0000-0000-0000-0000000000a4"},{"article":"a8000000-0000-0000-0000-0000000000a1"}]');
  perform pg_temp.verifier((select prix from caisse_lignes where commande_id = cid and libelle = 'Pinte (HH)') = 6
    and (select prix from caisse_lignes where commande_id = cid and libelle = 'Limonade (HH)') = 3
    and (select prix from caisse_lignes where commande_id = cid and libelle = 'Œufs mayo' and formule_groupe is null) = 7,
    'happy hour : pinte et limonade à −25 %, les plats au prix normal');
  perform pg_temp.verifier((caisse_happy_hour_actuelle('jeton-v28')->>'nom') = 'Happy hour', 'la caisse sait qu''une happy hour est en cours');
end $$;

-- ------------------------------------------------------------------ 4. Pourboires
update caisse_parametres set pourboires = '{"proposer": true, "taux": [5, 10], "rendre_especes": true}' where owner_id = 'a8000000-0000-0000-0000-000000000001';
do $$
declare cid uuid := (select v::uuid from v28 where k = 'cmd'); total numeric; r jsonb; ca_avant numeric; t caisse_tickets; prep json; f json;
begin
  total := (caisse_commande_json(cid)->>'total')::numeric;
  r := caisse_encaisser_pourboire('jeton-v28', 'op-v28', cid, jsonb_build_array(jsonb_build_object('mode', 'cb', 'montant', total)), null, 3)::jsonb;
  select * into t from caisse_tickets where id = (r->'ticket'->>'id')::uuid;
  perform pg_temp.verifier(t.total_ttc = total and (t.reglements->0->>'montant')::numeric = total, 'le ticket garde le montant de la vente, sans le pourboire');
  perform pg_temp.verifier((select montant from caisse_pourboires where ticket_id = t.id) = 3
    and (select beneficiaire_nom from caisse_pourboires where ticket_id = t.id) = 'Inès D', 'pourboire de 3 € noté pour la serveuse de la table');
  perform pg_temp.verifier(exists (select 1 from caisse_journal where code = 'pourboire' and owner_id = 'a8000000-0000-0000-0000-000000000001'), 'pourboire inscrit au journal');
  prep := caisse_fermeture_preparer('jeton-v28', 'op-v28');
  perform pg_temp.verifier((prep->'pourboires'->>'cb')::numeric = 3 and (prep->'pourboires'->>'rendus_especes')::numeric = 3, 'la fermeture connaît les pourboires du jour');
  perform pg_temp.verifier((prep->'totaux'->>'total_ttc')::numeric = total, 'le pourboire n''entre pas dans le chiffre d''affaires');
  insert into v28 values ('total', total::text);
end $$;
select pg_temp.doit_echouer($$update caisse_pourboires set montant = 1$$, 'modifier un pourboire');
select pg_temp.doit_echouer($$delete from caisse_pourboires$$, 'supprimer un pourboire');
select pg_temp.doit_echouer($$select caisse_encaisser_pourboire('jeton-v28', 'op-v28', (caisse_commande_ouvrir('jeton-v28', 'op-v28', null, 'Bar', 1)->>'id')::uuid,
  '[{"mode":"especes","montant":5}]', null, 2)$$, 'pourboire sans paiement par carte');

-- ------------------------------------------------------------------ 5. Réservations
do $$
declare r json; c json;
begin
  r := caisse_reservation_enregistrer('jeton-v28', 'op-v28', jsonb_build_object('jour', current_date, 'heure', '20:30', 'nom', 'Moreau', 'telephone', '06 12 34 56 78',
    'couverts', 4, 'table_id', 'a8000000-0000-0000-0000-0000000000b1', 'notes', 'Anniversaire', 'allergies', jsonb_build_array('crustaces'),
    'client_jeton', 'abcdef0123456789abcdef0123456789', 'client_prenom', 'Julien'));
  perform pg_temp.verifier((r->>'statut') = 'prevue' and (r->>'fidele')::boolean, 'réservation enregistrée avec la carte des Fidèles');
  perform pg_temp.verifier(json_array_length(caisse_reservations_liste('jeton-v28', 'op-v28', current_date, current_date)) = 1, 'réservation dans le carnet du jour');
  c := caisse_reservation_installer('jeton-v28', 'op-v28', (r->>'id')::uuid, null);
  perform pg_temp.verifier((c->>'couverts')::int = 4 and (c->>'client') = 'Julien' and (c->>'client_lie')::boolean
    and (c->'allergies')::jsonb ? 'crustaces', 'installation : couverts, fiche fidèle et allergies sur la table');
  perform pg_temp.verifier((select statut from caisse_reservations where id = (r->>'id')::uuid) = 'arrivee', 'réservation marquée « arrivée »');
end $$;
select pg_temp.doit_echouer($$select caisse_reservation_enregistrer('jeton-v28', 'op-v28', '{"jour":"2020-01-01","heure":"20:00","nom":"X","couverts":2}')$$, 'réservation dans le passé');
-- RGPD : allergies effacées après le repas, identité effacée après un an
insert into caisse_reservations (owner_id, jour, heure, nom, telephone, couverts, allergies)
  values ('a8000000-0000-0000-0000-000000000001', current_date - 5, '12:00', 'Ancien', '0600000000', 2, '{gluten}'),
         ('a8000000-0000-0000-0000-000000000001', current_date - 400, '12:00', 'Très ancien', '0611111111', 3, '{}');
select caisse_reservations_menage('a8000000-0000-0000-0000-000000000001');
select pg_temp.verifier((select allergies = '{}' and nom = 'Ancien' from caisse_reservations where nom = 'Ancien'), 'allergies effacées 2 jours après le repas');
select pg_temp.verifier(not exists (select 1 from caisse_reservations where nom = 'Très ancien') and exists (select 1 from caisse_reservations where nom = 'Client' and couverts = 3),
  'nom et téléphone effacés au bout d''un an');

-- Fermeture : le terminal de carte contient le pourboire, le tiroir a rendu le pourboire en espèces → aucun écart
do $$
declare f json; total numeric := (select v::numeric from v28 where k = 'total');
begin
  f := caisse_fermeture_valider('jeton-v28', 'op-v28', jsonb_build_object('fin_de_journee', false, 'especes_total', 97, 'compte', jsonb_build_object('cb', total + 3)));
  perform pg_temp.verifier((f->'ecarts'->>'especes')::numeric = 0 and (f->'ecarts'->>'cb')::numeric = 0,
    'fermeture sans écart : carte = vente + pourboire, tiroir = fond − pourboire rendu');
end $$;

-- ------------------------------------------------------------------ Les tickets restent chaînés
select pg_temp.verifier((select count(*) = 1 and bool_and(hash is not null and signature is not null) from caisse_tickets where owner_id = 'a8000000-0000-0000-0000-000000000001'),
  'la vente avec pourboire est un ticket normal, chaîné et signé');
do $$ begin raise notice 'CAISSE V28 : TOUS LES TESTS OK'; end $$;
