-- =====================================================================
-- Tests : informations légales publiques (caisse_v24.sql). Base de TEST uniquement.
-- On vérifie que la page publique ne lit que l'identité légale (déjà imprimée sur les tickets)
-- et rien d'autre, et que rien n'est écrit dans les données fiscales.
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

select pg_temp.verifier(has_function_privilege('anon', 'public.caisse_infos_legales()', 'execute'), 'Infos légales : lisibles sans compte (page publique)');
select pg_temp.verifier(not has_table_privilege('anon', 'public.caisse_parametres', 'select'), 'Infos légales : la table des réglages reste fermée sans compte');

do $$
declare n_tickets bigint := (select count(*) from caisse_tickets); n_journal bigint := (select count(*) from caisse_journal); r json;
begin
  -- plusieurs établissements dans la base : on ne devine pas lequel montrer
  if (select count(*) from caisse_parametres) > 1 then
    perform pg_temp.verifier(caisse_infos_legales() is null, 'Infos légales : plusieurs établissements → rien d''affiché plutôt qu''une erreur');
  end if;
  -- un seul établissement : son identité légale, et seulement elle (essai annulé ensuite)
  begin
    delete from caisse_parametres where owner_id <> (select owner_id from caisse_parametres order by owner_id limit 1);
    update caisse_parametres set enseigne = 'Bistrot Légal', siret = '12345678900011', email = 'compta@prive.test',
      legal = '{"directeur_publication": "Prénom NOM", "email_contact": "contact@bistrot.test", "mediateur": ""}';
    r := caisse_infos_legales();
    perform pg_temp.verifier(r->>'enseigne' = 'Bistrot Légal' and r->>'siret' = '12345678900011', 'Infos légales : enseigne et SIRET renvoyés');
    perform pg_temp.verifier(r->>'directeur_publication' = 'Prénom NOM' and r->>'email_contact' = 'contact@bistrot.test', 'Infos légales : directeur de la publication et e-mail de contact choisis par le gérant');
    perform pg_temp.verifier(r->>'mediateur' is null, 'Infos légales : un champ vide n''est pas affiché');
    perform pg_temp.verifier(r::text not like '%compta@prive.test%' and r->'imprimantes' is null and r->'ticket_client' is null and r->'heure_bascule' is null,
      'Infos légales : ni l''e-mail de comptabilité, ni les imprimantes, ni les autres réglages');
    raise exception using errcode = 'P0001', message = 'annuler-essai';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'annuler-essai' then raise; end if;
  end;
  perform pg_temp.verifier((select count(*) from caisse_tickets) = n_tickets and (select count(*) from caisse_journal) = n_journal,
    'Infos légales : rien n''est écrit dans les tickets ni le journal');
end $$;
