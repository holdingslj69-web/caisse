-- =====================================================================
-- Tests : version fiscale 16 (caisse_v27.sql). Base de TEST uniquement.
-- N° de caisse dans l'empreinte, sceaux ECDSA (mécanique côté base), journal enrichi, exports scellés, vérification.
-- La signature ECDSA elle-même est testée de bout en bout par tests/fiscal/scellement.mjs (service de signature).
-- =====================================================================
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;   -- tout est annulé à la fin : la base de test reste intacte pour le test de bout en bout du scellement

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

-- Droits : rien d'écrivable depuis l'application
select pg_temp.verifier(not has_table_privilege('authenticated', 'public.caisse_sceaux', 'insert')
  and not has_table_privilege('authenticated', 'public.caisse_exports', 'insert')
  and not has_table_privilege('authenticated', 'public.caisse_scellement', 'select')
  and not has_table_privilege('anon', 'public.caisse_sceaux', 'select')
  and not has_function_privilege('authenticated', 'public.caisse_sceaux_lot(int)', 'execute')
  and not has_function_privilege('authenticated', 'public.caisse_scellement_appairer(text, text, text)', 'execute')
  and not has_function_privilege('anon', 'public.caisse_export_sceller(text, text, integer, date, date)', 'execute'),
  'V16 : sceaux, exports et secret du service fermés à l''application');

do $$
declare t caisse_tickets; o uuid; n_j bigint; r jsonb; ok boolean; e json; lot jsonb; a caisse_appareils; ancien text;
begin
  select * into t from caisse_tickets where type = 'vente' and owner_id = '33333333-3333-3333-3333-333333333333' order by numero desc limit 1;
  o := t.owner_id;
  perform set_config('test.owner', o::text, true);

  -- 2. Numéro de caisse dans l'empreinte
  perform pg_temp.verifier(t.format = 2 and position(t.appareil_nom in caisse_texte_ticket(t)) > 0 and t.hash = caisse_sha(caisse_texte_ticket(t)),
    'V16 : le numéro de caisse (appareil) fait partie de l''empreinte des nouveaux tickets');
  perform pg_temp.verifier((select bool_and(hash = caisse_sha(caisse_texte_ticket(x))) from caisse_tickets x where owner_id = o),
    'V16 : tous les tickets restent vérifiables (anciens et nouveaux formats)');
  alter table caisse_tickets disable trigger caisse_tickets_inalterable;
  ancien := t.appareil_nom;
  update caisse_tickets set appareil_nom = 'Caisse pirate' where id = t.id;
  r := caisse_verifier_interne(o);
  perform pg_temp.verifier(not (r->>'ok')::boolean and r->>'resultat' = 'CHAÎNE ROMPUE'
    and exists (select 1 from jsonb_array_elements(r->'ruptures') x where x->>'id' = t.id::text and (x->>'numero')::bigint = t.numero),
    'V16 : changer le numéro de caisse d''un ticket est détecté, avec l''identifiant exact du ticket');
  update caisse_tickets set appareil_nom = ancien where id = t.id;
  alter table caisse_tickets enable trigger caisse_tickets_inalterable;

  -- 1. Sceaux : lot ordonné, enregistrement contrôlé, inaltérable
  r := caisse_verifier_interne(o);
  perform pg_temp.verifier(exists (select 1 from jsonb_array_elements(r->'alertes') x where x->>'message' like '%pas encore appairé%'),
    'V16 : la vérification signale l''absence de service de signature');
  perform caisse_scellement_appairer_test('https://signature.test', 'secret-de-test', 'cle-test', '-----BEGIN PUBLIC KEY-----\ntest\n-----END PUBLIC KEY-----\n');
  lot := caisse_sceaux_lot(500);
  perform pg_temp.verifier(jsonb_array_length(lot) > 0 and (select bool_and(m = 1) from (select min((x->>'numero')::bigint) m from jsonb_array_elements(lot) x group by x->>'owner', x->>'chaine') q),
    'V16 : le lot à signer commence au premier enregistrement de chaque chaîne');
  perform pg_temp.verifier((select (array_agg((x->>'numero')::bigint order by ord))
      = (select array_agg(n order by n) from generate_series(1, (select count(*) from jsonb_array_elements(lot) y where y->>'chaine' = 'ticket' and y->>'owner' = o::text)) n)
    from jsonb_array_elements(lot) with ordinality z(x, ord) where x->>'chaine' = 'ticket' and x->>'owner' = o::text),
    'V16 : les tickets partent à la signature dans l''ordre, sans trou');
  begin perform caisse_sceaux_enregistrer('mauvais', '[]'::jsonb); ok := false; exception when others then ok := true; end;
  perform pg_temp.verifier(ok, 'V16 : sans le secret d''appairage, aucun sceau n''est accepté');
  n_j := (select count(*) from caisse_journal where owner_id = o);
  e := caisse_sceaux_enregistrer('secret-de-test', jsonb_build_array(
    jsonb_build_object('owner', o, 'chaine', 'ticket', 'numero', 1, 'hash', (select hash from caisse_tickets where owner_id = o and numero = 1), 'signature', 'c2ln', 'cle_id', 'cle-test', 'le', '2026-12-15T10:00:00Z'),
    jsonb_build_object('owner', o, 'chaine', 'ticket', 'numero', 2, 'hash', repeat('0', 64), 'signature', 'c2ln', 'cle_id', 'cle-test', 'le', '2026-12-15T10:00:00Z')));
  perform pg_temp.verifier((e->>'enregistres')::int = 1 and (e->>'refuses')::int = 1
    and exists (select 1 from caisse_journal where owner_id = o and code = 'sceau_refuse' and numero > n_j),
    'V16 : un sceau qui ne correspond pas à l''empreinte de la caisse est refusé et inscrit au journal');
  perform pg_temp.verifier((select count(*) from caisse_sceaux where owner_id = o and chaine = 'ticket') = 1
    and (select (x->>'numero')::bigint from jsonb_array_elements(caisse_sceaux_lot(500)) x where x->>'chaine' = 'ticket' and x->>'owner' = o::text limit 1) = 2,
    'V16 : le lot suivant reprend juste après le dernier sceau');
  begin update caisse_sceaux set signature = 'x' where owner_id = o; ok := false; exception when others then ok := true; end;
  perform pg_temp.verifier(ok, 'V16 : un sceau ne peut être ni modifié ni supprimé');
  -- Ticket modifié après sa signature (même avec empreinte et HMAC recalculés par un administrateur de la base)
  alter table caisse_tickets disable trigger caisse_tickets_inalterable;
  update caisse_tickets set motif = 'falsifié' where owner_id = o and numero = 1;
  update caisse_tickets x set hash = caisse_sha(caisse_texte_ticket(x)) where owner_id = o and numero = 1;
  update caisse_tickets x set signature = caisse_signer(o, x.hash) where owner_id = o and numero = 1;
  r := caisse_verifier_interne(o);
  perform pg_temp.verifier(exists (select 1 from jsonb_array_elements(r->'ruptures') x where x->>'chaine' = 'ticket' and (x->>'numero')::int = 1 and x->>'message' like '%après sa signature ECDSA%'),
    'V16 : un ticket réécrit par un administrateur de la base est détecté grâce au sceau ECDSA');
  alter table caisse_tickets enable trigger caisse_tickets_inalterable;

  -- pg_net : demande de signature envoyée après un nouvel enregistrement
  delete from net.appels;
  perform caisse_sceller();
  perform pg_temp.verifier((select count(*) from net.appels where url = 'https://signature.test/sceller' and headers->>'x-caisse-secret' = 'secret-de-test') = 1,
    'V16 : la demande de signature part vers le service (asynchrone, sans bloquer la caisse)');

  -- 3. Journal enrichi
  n_j := (select count(*) from caisse_journal where owner_id = o);
  perform caisse_version_noter(o, 'iPad test', '16.0', 'Léa M');
  perform caisse_version_noter(o, 'iPad test', '16.0', 'Léa M');
  perform caisse_version_noter(o, 'iPad test', '16.1', 'Léa M');
  perform pg_temp.verifier((select count(*) from caisse_journal where owner_id = o and code = 'version' and numero > n_j) = 2
    and exists (select 1 from caisse_journal where owner_id = o and code = 'version' and libelle like '%16.1%(avant : 16.0)%'),
    'V16 : chaque nouvelle version de l''application est inscrite une fois par appareil, avec la précédente');
  insert into employees (owner_id, first_name, last_name, pin_tries) values (o, 'Test', 'Code', 0);
  update employees set pin_tries = 1 where owner_id = o and first_name = 'Test';
  update employees set pin_tries = 0, pin_bloque_jusqu = now() + interval '15 minutes' where owner_id = o and first_name = 'Test';
  perform pg_temp.verifier(exists (select 1 from caisse_journal where owner_id = o and code = 'code_refuse')
    and exists (select 1 from caisse_journal where owner_id = o and code = 'acces_bloque'), 'V16 : codes personnels refusés et blocage inscrits au journal');
  insert into caisse_appareils (owner_id, nom, token_hash, active) values (o, 'Vieil iPad', caisse_sha('jeton-retire'), false);
  perform caisse_acces_refuse('jeton-retire'); perform caisse_acces_refuse('jeton-retire');
  perform pg_temp.verifier((select count(*) from caisse_journal where owner_id = o and code = 'acces_refuse') = 1,
    'V16 : un appareil retiré qui tente de se connecter est inscrit au journal (une fois par heure)');

  -- 4. Export scellé pour clé USB
  n_j := (select count(*) from caisse_journal where owner_id = o);
  e := caisse_export_sceller('controle.zip', repeat('a', 64), 12, current_date - 30, current_date);
  e := caisse_export_sceller('controle-2.zip', repeat('b', 64), 12, current_date - 30, current_date);
  perform pg_temp.verifier((select count(*) from caisse_exports where owner_id = o) = 2
    and (select hash_precedent from caisse_exports where owner_id = o and numero = 2) = (select hash from caisse_exports where owner_id = o and numero = 1)
    and (select archive_hash from caisse_exports where owner_id = o and numero = 2) = coalesce((select hash from caisse_archives where owner_id = o order by numero desc limit 1), '')
    and (select count(*) from caisse_journal where owner_id = o and code = 'export_scelle' and numero > n_j) = 2,
    'V16 : chaque export est scellé, chaîné au précédent, lié à la dernière archive et inscrit au journal');
  begin perform caisse_export_sceller('x.zip', 'pas-une-empreinte', 1, null, null); ok := false; exception when others then ok := true; end;
  perform pg_temp.verifier(ok, 'V16 : un export sans empreinte SHA-256 valable est refusé');
  e := caisse_export_sceau((select id from caisse_exports where owner_id = o and numero = 2));
  perform pg_temp.verifier(e->>'empreinte_sha256_du_fichier' = repeat('b', 64) and e->>'hash' = caisse_sha(e->>'texte_canonique'),
    'V16 : le fichier de sceau contient l''empreinte du .zip et le texte canonique signé');

  -- 5. Vérifier un fichier de la clé USB
  e := caisse_empreinte_chercher(repeat('b', 64), 'controle-2.zip');
  perform pg_temp.verifier((e->>'trouve')::boolean and e->>'type' = 'export', 'V16 : un fichier de la clé USB est reconnu par son empreinte');
  e := caisse_empreinte_chercher(repeat('c', 64), 'inconnu.zip');
  perform pg_temp.verifier(not (e->>'trouve')::boolean and exists (select 1 from caisse_journal where owner_id = o and code = 'fichier_inconnu'),
    'V16 : un fichier modifié ou étranger est signalé et inscrit au journal');
  e := caisse_verifier();
  perform pg_temp.verifier(exists (select 1 from caisse_journal where owner_id = o and code = 'verification_echec'),
    'V16 : une vérification qui trouve une rupture est inscrite comme échec au journal');
end $$;
rollback;
