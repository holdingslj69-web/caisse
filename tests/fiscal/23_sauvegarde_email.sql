-- =====================================================================
-- Tests : copie de chaque journée clôturée envoyée par e-mail (caisse_v26.sql). Base de TEST uniquement.
-- Rien n'est modifié dans les données fiscales ; l'envoi est noté et inscrit au journal.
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

select pg_temp.verifier(not has_table_privilege('anon', 'public.caisse_sauvegardes', 'select')
  and not has_table_privilege('authenticated', 'public.caisse_sauvegardes', 'insert')
  and not has_table_privilege('authenticated', 'public.caisse_sauvegardes', 'update')
  and not has_function_privilege('anon', 'public.caisse_sauvegarde_demander(date)', 'execute')
  and not has_function_privilege('authenticated', 'public.caisse_journee_export(uuid, date)', 'execute'), 'Sauvegarde : fermée sans compte, aucune écriture directe');

do $$
declare z caisse_clotures; v_code text; r json; c json; ok boolean; ouverte date;
  n_tickets bigint := (select count(*) from caisse_tickets); n_clot bigint := (select count(*) from caisse_clotures);
  n_journal bigint := (select count(*) from caisse_journal); id_envoi bigint;
begin
  select * into z from caisse_clotures where type = 'jour' and exists (select 1 from caisse_tickets t where t.owner_id = caisse_clotures.owner_id and t.jour = caisse_clotures.debut)
    order by debut desc limit 1;
  perform pg_temp.verifier(z.id is not null, 'Sauvegarde : la base de test contient une journée clôturée avec des notes');
  v_code := caisse_controle_nouveau_code(z.owner_id);
  n_journal := (select count(*) from caisse_journal);

  begin perform caisse_sauvegardes_a_faire('mauvais-code'); ok := false; exception when others then ok := true; end;
  perform pg_temp.verifier(ok, 'Sauvegarde : un mauvais code est refusé');

  r := caisse_sauvegardes_a_faire(v_code);
  perform pg_temp.verifier(json_array_length(r->'a_faire') = 0, 'Sauvegarde : rien n''est envoyé tant qu''aucune adresse n''est choisie');

  update caisse_parametres set sauvegarde_email = 'sauvegarde.bistrot@example.com', sauvegarde_active = true, sauvegarde_depuis = z.debut where owner_id = z.owner_id;
  n_journal := (select count(*) from caisse_journal);  -- la modification des réglages est elle-même journalisée
  r := caisse_sauvegardes_a_faire(v_code);
  select (x->>'id')::bigint into id_envoi from json_array_elements(r->'a_faire') x where (x->>'jour')::date = z.debut;
  perform pg_temp.verifier(id_envoi is not null and r->>'destinataire' = 'sauvegarde.bistrot@example.com', 'Sauvegarde : la journée clôturée est prête à partir, à la bonne adresse');

  c := caisse_sauvegarde_contenu(v_code, id_envoi);
  perform pg_temp.verifier(jsonb_array_length((c->'copie'->'tickets')::jsonb) = (select count(*) from caisse_tickets where owner_id = z.owner_id and jour = z.debut)
    and (c->'copie'->'cloture_z'->>'hash') = z.hash and (c->'copie'->'tickets'->0->>'signature') is not null,
    'Sauvegarde : la copie contient toutes les notes de la journée, leur chaînage, leurs signatures et la clôture Z');
  perform pg_temp.verifier(position('owner_id' in c::text) = 0, 'Sauvegarde : aucun identifiant interne dans la copie');
  perform pg_temp.verifier(not exists (select 1 from jsonb_array_elements((c->'copie'->'tickets')::jsonb) t where (t->>'jour')::date <> z.debut),
    'Sauvegarde : aucune note d''une autre journée');

  perform caisse_sauvegarde_resultat(v_code, id_envoi, false, 'sauvegarde.bistrot@example.com', '', 'boîte injoignable');
  perform pg_temp.verifier((select statut from caisse_sauvegardes where id = id_envoi) = 'echec'
    and (select count(*) from caisse_journal) = n_journal, 'Sauvegarde : un échec est noté, sans rien inscrire au journal');
  update caisse_sauvegardes set essai_le = now() - interval '2 hours' where id = id_envoi;
  r := caisse_sauvegardes_a_faire(v_code);
  perform pg_temp.verifier(exists (select 1 from json_array_elements(r->'a_faire') x where (x->>'id')::bigint = id_envoi), 'Sauvegarde : un échec est retenté plus tard');

  perform caisse_sauvegarde_resultat(v_code, id_envoi, true, 'sauvegarde.bistrot@example.com', repeat('a', 64), 'ok');
  perform pg_temp.verifier((select statut from caisse_sauvegardes where id = id_envoi) = 'envoye'
    and (select count(*) from caisse_journal) = n_journal + 1
    and exists (select 1 from caisse_journal where code = 'sauvegarde_envoyee' and donnees->>'jour' = z.debut::text),
    'Sauvegarde : l''envoi réussi est inscrit au journal sécurisé');

  r := caisse_sauvegardes_a_faire(v_code);
  perform pg_temp.verifier(not exists (select 1 from json_array_elements(r->'a_faire') x where (x->>'jour')::date = z.debut),
    'Sauvegarde : une journée envoyée ne repart pas toute seule');

  -- Espace gérant : renvoyer une journée clôturée, refuser une journée non clôturée
  perform set_config('test.owner', z.owner_id::text, true);
  r := caisse_sauvegarde_demander(z.debut);
  perform pg_temp.verifier((r->>'deja')::boolean = false and (select count(*) from caisse_sauvegardes where owner_id = z.owner_id and jour = z.debut and statut = 'attente') = 1,
    'Sauvegarde : le gérant peut renvoyer une journée clôturée');
  r := caisse_sauvegarde_demander(z.debut);
  perform pg_temp.verifier((r->>'deja')::boolean, 'Sauvegarde : pas de doublon si la journée attend déjà son envoi');
  ouverte := z.debut + 3650;
  begin perform caisse_sauvegarde_demander(ouverte); ok := false; exception when others then ok := sqlerrm like '%pas encore clôturée%'; end;
  perform pg_temp.verifier(ok, 'Sauvegarde : une journée non clôturée ne part pas');
  r := caisse_sauvegarde_etat();
  perform pg_temp.verifier((r->>'code_controle')::boolean and (r->>'attente')::int = 1 and (r->'dernier'->>'jour')::date = z.debut, 'Sauvegarde : l''état est visible dans l''espace gérant');

  perform pg_temp.verifier((select count(*) from caisse_tickets) = n_tickets and (select count(*) from caisse_clotures) = n_clot,
    'Sauvegarde : aucun ticket ni clôture créé ou modifié');
end $$;
