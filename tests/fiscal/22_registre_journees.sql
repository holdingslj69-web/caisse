-- =====================================================================
-- Tests : registre par journée et recherche des notes (caisse_v25.sql). Base de TEST uniquement.
-- Lecture seule des données fiscales ; un duplicata depuis l'espace gérant est inscrit au journal.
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

select pg_temp.verifier(not has_function_privilege('anon', 'public.caisse_registre_jour(date)', 'execute')
  and not has_function_privilege('anon', 'public.caisse_chercher_notes(date, date, numeric, text)', 'execute')
  and not has_function_privilege('anon', 'public.caisse_ticket_gerant(uuid, boolean)', 'execute'), 'Registre : fermé sans compte');
select pg_temp.verifier(not has_function_privilege('authenticated', 'public.caisse_journee_de(uuid, timestamptz)', 'execute'), 'Registre : calcul interne non appelable directement');

do $$
declare t caisse_tickets; j json; arbre json; r json; n_tickets bigint := (select count(*) from caisse_tickets);
  n_clot bigint := (select count(*) from caisse_clotures); n_journal bigint := (select count(*) from caisse_journal); trouve boolean;
begin
  select * into t from caisse_tickets where type = 'vente' order by cree_le desc limit 1;
  perform pg_temp.verifier(t.id is not null, 'Registre : la base de test contient des notes');
  perform set_config('test.owner', t.owner_id::text, true);

  arbre := caisse_registre_journees();
  perform pg_temp.verifier(exists (select 1 from json_array_elements(arbre) x where (x->>'jour')::date = t.jour and (x->>'notes')::int >= 1),
    'Registre : la journée de la note apparaît dans l''arborescence avec ses notes');

  j := caisse_registre_jour(t.jour);
  perform pg_temp.verifier(exists (select 1 from json_array_elements(j->'notes') x where (x->>'id')::uuid = t.id), 'Registre : la note est rangée dans sa journée');
  perform pg_temp.verifier(json_array_length(j->'journal') >= 1, 'Registre : la journée a son propre journal d''événements');
  perform pg_temp.verifier(not exists (select 1 from json_array_elements(j->'notes') x where (x->>'id')::uuid in
    (select id from caisse_tickets where owner_id = t.owner_id and jour <> t.jour)), 'Registre : aucune note d''une autre journée');

  -- Recherche : par montant, par numéro, par article
  r := caisse_chercher_notes(t.jour, t.jour, t.total_ttc, '');
  perform pg_temp.verifier(exists (select 1 from json_array_elements(r) x where (x->>'id')::uuid = t.id), 'Recherche : retrouvée par date et montant');
  r := caisse_chercher_notes(null, null, null, 'n°' || t.numero);
  perform pg_temp.verifier(exists (select 1 from json_array_elements(r) x where (x->>'id')::uuid = t.id), 'Recherche : retrouvée par numéro');
  perform pg_temp.verifier(coalesce(t.lignes->0->>'libelle', '') <> ''
    and exists (select 1 from json_array_elements(j->'notes') x where (x->>'id')::uuid = t.id and x->>'articles' like '%' || (t.lignes->0->>'libelle') || '%'),
    'Registre : les plats de la note sont affichés (nom des articles)');
  r := caisse_chercher_notes(null, null, null, lower(t.lignes->0->>'libelle'));
  perform pg_temp.verifier(json_array_length(r) < (select count(*) from caisse_tickets where owner_id = t.owner_id)
    and exists (select 1 from json_array_elements(r) x where (x->>'id')::uuid = t.id), 'Recherche : retrouvée par un article du repas');

  -- Aperçu : rien n'est écrit ; duplicata : une ligne de journal, rien d'autre
  r := caisse_ticket_gerant(t.id, false);
  perform pg_temp.verifier((select count(*) from caisse_journal) = n_journal, 'Note : l''aperçu n''écrit rien');
  r := caisse_ticket_gerant(t.id, true);
  perform pg_temp.verifier((select count(*) from caisse_journal) = n_journal + 1
    and exists (select 1 from caisse_journal where code = 'duplicata' and donnees->>'ticket' = t.id::text and appareil_nom = 'Espace gérant'),
    'Note : le duplicata depuis l''espace gérant est inscrit au journal');
  perform pg_temp.verifier((select count(*) from caisse_tickets) = n_tickets and (select count(*) from caisse_clotures) = n_clot,
    'Registre : aucun ticket ni clôture créé ou modifié');

  -- Sans droits de responsable : refusé
  perform set_config('test.owner', '', true);
  begin
    perform caisse_registre_journees();
    trouve := false;
  exception when others then trouve := true;
  end;
  perform pg_temp.verifier(trouve, 'Registre : refusé sans établissement');
end $$;
