-- =====================================================================
-- Tests caisse v29 : note ouverte au nom du client en scannant sa carte des Fidèles (base de TEST jetable)
-- =====================================================================
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;   -- tout est annulé à la fin : l'appli fidélité simulée ne reste pas dans la base de test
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

-- Appli fidélité simulée (dans cette base de test seulement) : une carte connue, les autres inconnues
create or replace function public.caisse_fidelite_appel(p_owner uuid, p_fonction text, p_corps jsonb) returns jsonb language sql as $$
  select case when p_corps->>'p_qr' = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' then '{"ok": true, "prenom": "Marc", "initiale": "D", "points": 120}'::jsonb
    else '{"ok": false, "message": "Carte inconnue."}'::jsonb end;
$$;

insert into auth.users (id) values ('a9000000-0000-0000-0000-000000000001') on conflict do nothing;
insert into employees (id, owner_id, first_name, last_name, access_level) values
  ('a9000000-0000-0000-0000-000000000002', 'a9000000-0000-0000-0000-000000000001', 'Léa', 'Roux', 'manager') on conflict do nothing;
insert into caisse_parametres (owner_id, enseigne) values ('a9000000-0000-0000-0000-000000000001', 'Bistrot v29') on conflict do nothing;
insert into caisse_appareils (id, owner_id, nom, token_hash) values
  ('a9000000-0000-0000-0000-000000000003', 'a9000000-0000-0000-0000-000000000001', 'iPad v29', caisse_sha('jeton-v29')) on conflict do nothing;
insert into caisse_sessions (appareil_id, employee_id, token_hash, expire_le) values
  ('a9000000-0000-0000-0000-000000000003', 'a9000000-0000-0000-0000-000000000002', caisse_sha('op-v29'), now() + interval '2 hours');
select caisse_ouverture_valider('jeton-v29', 'op-v29', '{"fond_compte": 100}');

do $$
declare r json; r2 json; nb_tickets int := (select count(*) from caisse_tickets);
begin
  r := caisse_client_ouvrir('jeton-v29', 'op-v29', 'https://fideles-du-seze.pages.dev/#AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
  perform pg_temp.verifier((r->>'reprise')::boolean = false, 'scan de la carte : une nouvelle note s''ouvre');
  perform pg_temp.verifier((select libelle from caisse_commandes where id = (r->'commande'->>'id')::uuid) = 'Marc D.', 'la note porte le nom du client');
  perform pg_temp.verifier((select client_jeton from caisse_commandes where id = (r->'commande'->>'id')::uuid) = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'la carte du client est rattachée à la note');
  r2 := caisse_client_ouvrir('jeton-v29', 'op-v29', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  perform pg_temp.verifier((r2->>'reprise')::boolean and r2->'commande'->>'id' = r->'commande'->>'id', 'second scan : on reprend la même note (pas de doublon)');
  perform pg_temp.verifier((select count(*) from caisse_tickets) = nb_tickets, 'aucune donnée fiscale créée par le scan');
end $$;
select pg_temp.doit_echouer($$select caisse_client_ouvrir('jeton-v29', 'op-v29', 'bonjour')$$, 'QR qui n''est pas une carte');
select pg_temp.doit_echouer($$select caisse_client_ouvrir('jeton-v29', 'op-v29', 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb')$$, 'carte inconnue des Fidèles');
select pg_temp.doit_echouer($$select caisse_client_ouvrir('jeton-v29', 'mauvais-code', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')$$, 'serveur non connecté');
select 'Tests v29 (note client par QR) : OK' as resultat;
rollback;
