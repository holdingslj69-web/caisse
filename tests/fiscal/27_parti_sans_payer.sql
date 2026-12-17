-- =====================================================================
-- Tests caisse v30 : paiement par téléphone et « Parti sans payer » (base de TEST jetable)
-- =====================================================================
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;   -- tout est annulé à la fin (appli fidélité simulée)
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
create or replace function public.caisse_fidelite_appel(p_owner uuid, p_fonction text, p_corps jsonb) returns jsonb language sql as $$
  select case when p_fonction = 'caisse_crediter' then jsonb_build_object('ok', true, 'points', floor((p_corps->>'p_montant')::numeric)::int, 'solde', 100)
    when p_corps->>'p_qr' = 'cccccccccccccccccccccccccccccccc' then '{"ok": true, "prenom": "Marc", "initiale": "D"}'::jsonb
    else '{"ok": false, "message": "Carte inconnue."}'::jsonb end;
$$;

insert into auth.users (id) values ('b3000000-0000-0000-0000-000000000001') on conflict do nothing;
insert into employees (id, owner_id, first_name, last_name, access_level) values
  ('b3000000-0000-0000-0000-000000000002', 'b3000000-0000-0000-0000-000000000001', 'Léa', 'Roux', 'manager'),
  ('b3000000-0000-0000-0000-000000000004', 'b3000000-0000-0000-0000-000000000001', 'Tom', 'Petit', 'employee') on conflict do nothing;
insert into caisse_parametres (owner_id, enseigne) values ('b3000000-0000-0000-0000-000000000001', 'Bistrot v30') on conflict do nothing;
insert into caisse_appareils (id, owner_id, nom, token_hash) values
  ('b3000000-0000-0000-0000-000000000003', 'b3000000-0000-0000-0000-000000000001', 'iPad v30', caisse_sha('jeton-v30')) on conflict do nothing;
insert into caisse_sessions (appareil_id, employee_id, token_hash, expire_le) values
  ('b3000000-0000-0000-0000-000000000003', 'b3000000-0000-0000-0000-000000000002', caisse_sha('op-v30'), now() + interval '2 hours'),
  ('b3000000-0000-0000-0000-000000000003', 'b3000000-0000-0000-0000-000000000004', caisse_sha('op-v30-serveur'), now() + interval '2 hours');
select caisse_ouverture_valider('jeton-v30', 'op-v30', '{"fond_compte": 100}');
insert into caisse_categories (id, owner_id, nom) values ('b3000000-0000-0000-0000-0000000000c1', 'b3000000-0000-0000-0000-000000000001', 'Vins') on conflict do nothing;
insert into caisse_articles (id, owner_id, categorie_id, nom, prix, tva, destination) values
  ('b3000000-0000-0000-0000-0000000000a1', 'b3000000-0000-0000-0000-000000000001', 'b3000000-0000-0000-0000-0000000000c1', 'Morgon verre', 6.5, 20, 'bar'),
  ('b3000000-0000-0000-0000-0000000000a2', 'b3000000-0000-0000-0000-000000000001', 'b3000000-0000-0000-0000-0000000000c1', 'Croque', 11, 10, 'cuisine') on conflict do nothing;
create temp table v30 (k text primary key, v text);

-- ------------------------------------------------------------------ 1. Parti sans payer
do $$
declare r json; cid uuid; t json; d caisse_comptes_dus;
begin
  cid := ((caisse_client_ouvrir('jeton-v30', 'op-v30', 'cccccccccccccccccccccccccccccccc'))->'commande'->>'id')::uuid;
  insert into v30 values ('cmd1', cid::text);
  perform caisse_ajouter('jeton-v30', 'op-v30', cid, '[{"article": "b3000000-0000-0000-0000-0000000000a1"}, {"article": "b3000000-0000-0000-0000-0000000000a2"}]');
  r := caisse_encaisser_lignes('jeton-v30', 'op-v30', cid, '[{"mode": "compte", "montant": 17.5}]', null);
  t := r->'ticket';
  perform pg_temp.verifier((t->>'total_ttc')::numeric = 17.5 and (t->'reglements'->0->>'mode') = 'compte', 'la vente est enregistrée aujourd''hui (ticket normal, règlement « en compte »)');
  select * into d from caisse_comptes_dus where ticket_id = (t->>'id')::uuid;
  perform pg_temp.verifier(d.montant = 17.5 and d.statut = 'du' and d.mention = 'Parti sans payer' and d.client_nom = 'Marc D.', 'la dette porte la mention « Parti sans payer » au nom du client (alcool compris)');
  perform pg_temp.verifier(exists (select 1 from caisse_journal where code = 'parti_sans_payer' and libelle like 'Parti sans payer%Marc D.%'), 'inscrit au journal : « Parti sans payer »');
  perform pg_temp.verifier((select count(*) from caisse_fidelite_ops where ticket_id = (t->>'id')::uuid) = 0, 'aucun point tant que ce n''est pas payé');
  insert into v30 values ('dette1', d.id::text);
  perform pg_temp.verifier(json_array_length(caisse_comptes_liste('jeton-v30', 'op-v30', cid)) = 1, 'la fiche du client montre ce qu''il doit');
end $$;
create or replace function pg_temp.note_avec_croque(p_nom text) returns uuid language plpgsql as $$
declare cid uuid := (caisse_commande_ouvrir('jeton-v30', 'op-v30', null, p_nom, 0)->>'id')::uuid;
begin perform caisse_ajouter('jeton-v30', 'op-v30', cid, '[{"article": "b3000000-0000-0000-0000-0000000000a2"}]'); return cid; end $$;
select pg_temp.doit_echouer($$select caisse_encaisser_lignes('jeton-v30', 'op-v30', pg_temp.note_avec_croque('Sans carte'), '[{"mode": "compte", "montant": 11}]', null)$$,
  'mise en compte sans carte du client');

-- Règlement au comptoir en espèces : pas de nouvelle vente, attendu dans le tiroir
do $$
declare n_avant int := (select count(*) from caisse_tickets); r json; f json;
begin
  r := caisse_compte_regler('jeton-v30', 'op-v30', array[(select v::uuid from v30 where k = 'dette1')], 'especes');
  perform pg_temp.verifier((r->>'total')::numeric = 17.5, 'le client règle son compte au comptoir');
  perform pg_temp.verifier((select count(*) from caisse_tickets) = n_avant, 'aucune nouvelle vente au règlement (pas de double chiffre d''affaires)');
  perform pg_temp.verifier((select statut from caisse_comptes_dus where id = (select v::uuid from v30 where k = 'dette1')) = 'regle', 'la dette est soldée');
  f := caisse_fermeture_preparer('jeton-v30', 'op-v30');
  perform pg_temp.verifier((f->'comptes_regles'->>'especes')::numeric = 17.5, 'fermeture : les espèces du règlement sont attendues dans le tiroir');
  perform pg_temp.verifier(exists (select 1 from caisse_fidelite_ops where type = 'credit' and points = 17), 'les points arrivent au règlement');
end $$;
select pg_temp.doit_echouer($$select caisse_compte_regler('jeton-v30', 'op-v30', array[(select v::uuid from v30 where k = 'dette1')], 'cb')$$, 'pas de double règlement');

-- ------------------------------------------------------------------ 2. Paiement de la note sur le téléphone
do $$
declare cid uuid; lien text; v json; p json; tr json; e caisse_paiements_en_ligne;
begin
  cid := ((caisse_client_ouvrir('jeton-v30', 'op-v30', 'cccccccccccccccccccccccccccccccc'))->'commande'->>'id')::uuid;
  perform caisse_ajouter('jeton-v30', 'op-v30', cid, '[{"article": "b3000000-0000-0000-0000-0000000000a2"}]');
  lien := caisse_note_lien('jeton-v30', 'op-v30', cid);
  perform pg_temp.verifier(lien ~ '^[0-9a-f]{36}$' and caisse_note_lien('jeton-v30', 'op-v30', cid) = lien, 'lien du client tiré au hasard, toujours le même pour la note');
  v := note_client_voir(lien);
  perform pg_temp.verifier((v->>'total')::numeric = 11 and v->>'client' = 'Marc' and json_array_length(v->'lignes') = 1, 'le client voit sa note (prénom seulement)');
  p := note_paiement_preparer(lien, 'note');
  perform pg_temp.verifier((p->>'montant')::numeric = 11, 'montant calculé par la base');
  perform note_paiement_recu((p->>'id')::uuid, 'cs_test_1', 11);
  perform note_paiement_recu((p->>'id')::uuid, 'cs_test_1', 11);
  perform pg_temp.verifier((note_client_voir(lien)->>'paiement_en_cours')::boolean, 'le client voit « paiement reçu »');
  tr := caisse_en_ligne_traiter('jeton-v30', 'op-v30-serveur');
  perform pg_temp.verifier((tr->>'enregistres')::int = 1, 'la caisse enregistre le paiement reçu (une seule fois malgré deux avis de Stripe)');
  select * into e from caisse_paiements_en_ligne where id = (p->>'id')::uuid;
  perform pg_temp.verifier(e.statut = 'enregistre' and (select reglements->0->>'mode' from caisse_tickets where id = e.ticket_id) = 'en_ligne', 'ticket au règlement « payé par téléphone »');
  perform pg_temp.verifier((select statut from caisse_commandes where id = cid) = 'payee', 'la note est soldée');
  perform pg_temp.verifier(json_array_length(caisse_en_ligne_liste('jeton-v30', 'op-v30')) = 1, 'le paiement attend la vérification d''un responsable');
  insert into v30 values ('paiement', e.id::text);
end $$;
select pg_temp.doit_echouer($$select caisse_en_ligne_verifier('jeton-v30', 'op-v30-serveur', (select v::uuid from v30 where k = 'paiement'))$$, 'un serveur ne vérifie pas');
select caisse_en_ligne_verifier('jeton-v30', 'op-v30', (select v::uuid from v30 where k = 'paiement'));
select pg_temp.verifier(json_array_length(caisse_en_ligne_liste('jeton-v30', 'op-v30')) = 0, 'vérifié par le responsable ✓');
select pg_temp.doit_echouer($$select caisse_encaisser_lignes('jeton-v30', 'op-v30', pg_temp.note_avec_croque('Main'), '[{"mode": "en_ligne", "montant": 11}]', null)$$,
  '« payé par téléphone » saisi à la main');

-- ------------------------------------------------------------------ 3. Compte réglé de chez lui, montant faux, avoir
do $$
declare cid uuid; lien text; p json; r json; t uuid;
begin
  cid := ((caisse_client_ouvrir('jeton-v30', 'op-v30', 'cccccccccccccccccccccccccccccccc'))->'commande'->>'id')::uuid;
  perform caisse_ajouter('jeton-v30', 'op-v30', cid, '[{"article": "b3000000-0000-0000-0000-0000000000a1"}]');
  lien := caisse_note_lien('jeton-v30', 'op-v30', cid);
  perform caisse_encaisser_lignes('jeton-v30', 'op-v30', cid, '[{"mode": "compte", "montant": 6.5}]', null);
  perform pg_temp.verifier(json_array_length(note_client_voir(lien)->'dettes') = 1 and note_client_voir(lien)->'dettes'->0->>'mention' = 'Parti sans payer', 'chez lui, le client voit ce qu''il doit avec la mention');
  p := note_paiement_preparer(lien, 'compte');
  perform note_paiement_recu((p->>'id')::uuid, 'cs_test_2', 6.5);
  perform caisse_en_ligne_traiter('jeton-v30', 'op-v30');
  perform pg_temp.verifier((select regle_mode from caisse_comptes_dus where commande_id = cid) = 'en_ligne', 'compte soldé par téléphone, sans nouvelle vente');
  -- Montant différent : à vérifier, rien d'enregistré
  cid := ((caisse_client_ouvrir('jeton-v30', 'op-v30', 'cccccccccccccccccccccccccccccccc'))->'commande'->>'id')::uuid;
  perform caisse_ajouter('jeton-v30', 'op-v30', cid, '[{"article": "b3000000-0000-0000-0000-0000000000a2"}]');
  lien := caisse_note_lien('jeton-v30', 'op-v30', cid);
  p := note_paiement_preparer(lien, 'note');
  perform note_paiement_recu((p->>'id')::uuid, 'cs_test_3', 5);
  perform pg_temp.verifier((select statut from caisse_paiements_en_ligne where id = (p->>'id')::uuid) = 'erreur', 'montant reçu différent : signalé, rien d''enregistré');
  -- Avoir sur un ticket mis en compte : la dette disparaît
  r := caisse_encaisser_lignes('jeton-v30', 'op-v30', cid, '[{"mode": "compte", "montant": 11}]', null);
  t := ((r->'ticket')->>'id')::uuid;
  perform caisse_avoir('jeton-v30', 'op-v30', t, 'Erreur de saisie', 'compte');
  perform pg_temp.verifier((select statut from caisse_comptes_dus where ticket_id = t) = 'annule', 'avoir : la dette du ticket annulé disparaît');
end $$;
select 'Tests v30 (paiement par téléphone, Parti sans payer) : OK' as resultat;
rollback;
