-- =====================================================================
-- Tests : QR « points de ce repas » (caisse_v23.sql). Base de TEST uniquement.
-- L'appli fidélité est imitée (fonction extensions.http remplacée le temps du test).
-- On vérifie surtout que rien n'écrit dans les tickets (règles fiscales inchangées) et que tout reste facultatif.
-- =====================================================================
\set ON_ERROR_STOP 1
set client_min_messages = notice;

do $$ begin
  if coalesce((select nom from caisse_environnement), 'production') <> 'test' then
    raise exception 'ÉCHEC : ces tests ne tournent que dans une base de TEST (caisse_environnement = test).';
  end if;
end $$;

create or replace function pg_temp.verifier(p_cond boolean, p_motif text) returns void language plpgsql as $$
begin
  if p_cond is not true then raise exception 'ÉCHEC : %', p_motif; end if;
  raise notice 'OK  %', p_motif;
end $$;

-- Données : un établissement, un iPad autorisé, une session de serveur, deux ventes
insert into auth.users (id) values ('33333333-3333-3333-3333-333333333333') on conflict do nothing;
insert into employees (id, owner_id, first_name, last_name, access_level) values
  ('77777777-7777-7777-7777-777777777777', '33333333-3333-3333-3333-333333333333', 'Sam', 'Petit', 'manager') on conflict do nothing;
insert into caisse_parametres (owner_id, enseigne) values ('33333333-3333-3333-3333-333333333333', 'Bistrot QR') on conflict do nothing;
insert into caisse_appareils (id, owner_id, nom, token_hash) values
  ('66666666-6666-6666-6666-666666666666', '33333333-3333-3333-3333-333333333333', 'iPad QR', caisse_sha('jeton-ipad')) on conflict do nothing;
insert into caisse_sessions (appareil_id, employee_id, token_hash, expire_le) values
  ('66666666-6666-6666-6666-666666666666', '77777777-7777-7777-7777-777777777777', caisse_sha('jeton-op'), now() + interval '1 hour') on conflict do nothing;

create temp table q_ids (nom text primary key, id uuid);
insert into q_ids select 'v1', (caisse_creer_ticket('33333333-3333-3333-3333-333333333333', 'vente',
  '[{"libelle":"Plat du jour","prix":17,"tva":10,"quantite":2,"montant":34}]', '[{"mode":"cb","montant":34}]', 0,
  '77777777-7777-7777-7777-777777777777', 'Sam P', 'iPad QR', null, '4', 2)).id;
insert into q_ids select 'v2', (caisse_creer_ticket('33333333-3333-3333-3333-333333333333', 'vente',
  '[{"libelle":"Café","prix":2,"tva":10,"quantite":1,"montant":2}]', '[{"mode":"especes","montant":2}]', 0,
  '77777777-7777-7777-7777-777777777777', 'Sam P', 'iPad QR', null, '', 0)).id;
create temp table q_empreintes as select id, hash, signature from caisse_tickets where owner_id = '33333333-3333-3333-3333-333333333333';

-- 1. Réglages par défaut : QR désactivé, ticket habituel
select pg_temp.verifier((caisse_ticket_client('jeton-ipad')->>'qr_actif')::boolean = false
  and (caisse_ticket_client('jeton-ipad')->>'afficher_serveur')::boolean, 'réglages par défaut : QR désactivé, serveur affiché');
select pg_temp.verifier(caisse_ticket_client('jeton-inconnu') is null, 'appareil non autorisé : aucun réglage renvoyé');
select pg_temp.verifier(caisse_bon_fidelite('jeton-ipad', 'jeton-op', (select id from q_ids where nom = 'v1')) is null, 'QR désactivé : pas de QR sur la note');

-- 2. QR activé mais pas de liaison fidélité : la note sort sans QR, sans erreur
update caisse_parametres set ticket_client = ticket_client || '{"qr_actif": true, "qr_jours": 7}' where owner_id = '33333333-3333-3333-3333-333333333333';
select pg_temp.verifier((caisse_ticket_client('jeton-ipad')->>'fidelite_liee')::boolean = false, 'liaison fidélité signalée absente');
select pg_temp.verifier(caisse_bon_fidelite('jeton-ipad', 'jeton-op', (select id from q_ids where nom = 'v1')) is null, 'sans liaison fidélité : pas de QR, pas d''erreur');

-- 3. Liaison configurée mais appli fidélité injoignable (imitation par défaut : erreur 503) : pas de QR, pas d'erreur
insert into caisse_fidelite (owner_id, url, cle_api, code) values ('33333333-3333-3333-3333-333333333333', 'https://test.supabase.co', 'cle', 'code')
  on conflict (owner_id) do update set url = excluded.url, cle_api = excluded.cle_api, code = excluded.code, actif = true;
select pg_temp.verifier(caisse_bon_fidelite('jeton-ipad', 'jeton-op', (select id from q_ids where nom = 'v1')) is null
  and not exists (select 1 from caisse_ticket_bons), 'appli fidélité injoignable : la note sort sans QR');

-- 4. Appli fidélité qui répond : un QR propre au ticket, le même pour un duplicata
create temp table q_appels (fonction text, corps jsonb);
create or replace function extensions.http(r extensions.http_request) returns extensions.http_response language plpgsql as $$
begin
  insert into q_appels values (regexp_replace(r.uri, '^.*/rpc/', ''), r.content::jsonb);
  return row(200, 'application/json', null, '{"ok": true, "points": -12}')::extensions.http_response;
end $$;
create temp table q_bons as select 'v1'::text nom, caisse_bon_fidelite('jeton-ipad', 'jeton-op', (select id from q_ids where nom = 'v1'))::jsonb b;
select pg_temp.verifier((select b->>'code' ~ '^[0-9a-f]{20}$' from q_bons), 'QR créé : code de 20 caractères tiré au hasard');
select pg_temp.verifier((select fonction = 'caisse_bon_creer' and corps->>'p_hash' = encode(digest(b->>'code', 'sha256'), 'hex') and (corps->>'p_montant')::numeric = 34
  and corps->>'p_ref' = 'ticket n°' || (select numero from caisse_tickets where id = (select id from q_ids where nom = 'v1')) and corps->>'p_code' = 'code'
  from q_appels, q_bons), 'l''appli fidélité reçoit seulement l''empreinte du code, le montant et le numéro du ticket');
select pg_temp.verifier((select corps::text not like '%' || (b->>'code') || '%' from q_appels, q_bons), 'le code lui-même n''est jamais envoyé à l''appli fidélité');
select pg_temp.verifier(caisse_bon_fidelite('jeton-ipad', 'jeton-op', (select id from q_ids where nom = 'v1'))::jsonb->>'code' = (select b->>'code' from q_bons)
  and (select count(*) from q_appels) = 1, 'duplicata : même QR, pas de nouveau bon');
select pg_temp.verifier(caisse_bon_fidelite('jeton-ipad', 'jeton-op', (select id from q_ids where nom = 'v2'))::jsonb->>'code' <> (select b->>'code' from q_bons),
  'chaque ticket a son propre QR');

-- 5. Client qui a fait scanner sa carte : pas de QR (pas de points en double)
insert into q_ids select 'v3', (caisse_creer_ticket('33333333-3333-3333-3333-333333333333', 'vente',
  '[{"libelle":"Dessert","prix":8,"tva":10,"quantite":1,"montant":8}]', '[{"mode":"cb","montant":8}]', 0,
  '77777777-7777-7777-7777-777777777777', 'Sam P', 'iPad QR', null, '', 0)).id;
insert into caisse_fidelite_ops (owner_id, ticket_id, jeton, type, points, statut) values
  ('33333333-3333-3333-3333-333333333333', (select id from q_ids where nom = 'v3'), 'abc', 'credit', 8, 'ok');
select pg_temp.verifier(caisse_bon_fidelite('jeton-ipad', 'jeton-op', (select id from q_ids where nom = 'v3')) is null, 'carte déjà scannée sur la note : pas de QR');

-- 6. Avoir : le QR est annulé dans l'appli fidélité, puis n'est plus imprimé
delete from q_appels;
select caisse_avoir_interne('33333333-3333-3333-3333-333333333333', (select id from q_ids where nom = 'v1'), 'Erreur de table', 'cb',
  '77777777-7777-7777-7777-777777777777', 'Sam P', 'iPad QR');
select pg_temp.verifier((select fonction = 'caisse_bon_annuler' and corps->>'p_hash' = encode(digest(b->>'code', 'sha256'), 'hex') from q_appels, q_bons),
  'avoir : l''appli fidélité annule le QR (et retire les points s''il a servi)');
select pg_temp.verifier((select statut = 'annule' from caisse_ticket_bons where ticket_id = (select id from q_ids where nom = 'v1')), 'avoir : QR marqué annulé dans la caisse');
select pg_temp.verifier(caisse_bon_fidelite('jeton-ipad', 'jeton-op', (select id from q_ids where nom = 'v1')) is null, 'ticket annulé : plus de QR, même en duplicata');

-- 7. Un avoir ne reçoit jamais de QR ; un appareil sans session est refusé
select pg_temp.verifier(caisse_bon_fidelite('jeton-ipad', 'jeton-op', (select id from caisse_tickets where ticket_origine = (select id from q_ids where nom = 'v1'))) is null,
  'avoir : jamais de QR');
do $$ begin
  perform caisse_bon_fidelite('jeton-ipad', 'mauvaise-session', (select id from q_ids where nom = 'v2'));
  raise exception 'ÉCHEC : QR obtenu sans session de serveur';
exception when others then
  if sqlerrm like 'ÉCHEC%' then raise; end if;
  raise notice 'OK  QR refusé sans session de serveur : %', sqlerrm;
end $$;

-- 8. Règles fiscales : aucun ticket modifié, chaîne intacte, fonctions internes fermées au public
select pg_temp.verifier(not exists (select 1 from caisse_tickets t join q_empreintes e using (id) where t.hash <> e.hash or t.signature <> e.signature),
  'aucun ticket modifié par le QR (empreintes et signatures identiques)');
select pg_temp.verifier((caisse_verifier_interne('33333333-3333-3333-3333-333333333333')->>'ok')::boolean, 'vérification d''intégrité : tout est valide');
select pg_temp.verifier(not has_table_privilege('anon', 'caisse_ticket_bons', 'select') and not has_table_privilege('authenticated', 'caisse_ticket_bons', 'select'),
  'codes des QR illisibles depuis un navigateur');
select pg_temp.verifier(not has_function_privilege('anon', 'caisse_fidelite_annuler(uuid,uuid,bigint)', 'execute'), 'annulation fidélité interne : fermée au public');

-- Remise en place de l'imitation par défaut
create or replace function extensions.http(r extensions.http_request) returns extensions.http_response language sql as $$ select row(503, 'text/plain', null, 'test')::extensions.http_response $$;
do $$ begin raise notice '=== TESTS QR FIDÉLITÉ PASSÉS ==='; end $$;
