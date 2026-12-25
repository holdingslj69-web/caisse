-- Effacement d'un client parti (base de la version vendue : sans établissement interne). Base LOCALE de test uniquement.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
create or replace function pg_temp.verifier(c boolean, m text) returns void language plpgsql as $$ begin if c is not true then raise exception 'ÉCHEC : %', m; end if; raise notice 'OK  %', m; end $$;
create or replace function pg_temp.refuse(q text, comme text, m text) returns void language plpgsql as $$
declare e text := ''; begin begin execute q; exception when others then e := sqlerrm; end;
  perform pg_temp.verifier(e ilike comme, m || case when e ilike comme then '' else ' (reçu : ' || coalesce(nullif(e, ''), 'accepté') || ')' end); end $$;
select set_config('test.uid', 'a0000000-0000-0000-0000-00000000000a', false);
update suite_abonnements set actif_jusqu = current_date where owner_id = 'a0000000-0000-0000-0000-00000000000a';
insert into hyg_releves (owner_id, equipement_id, valeur) select owner_id, id, 2 from hyg_equipements where owner_id = 'a0000000-0000-0000-0000-00000000000a' limit 1;
select set_config('test.uid', '', false);
select pg_temp.refuse('select public.editeur_effacer_client(''a@exemple.fr'', ''EFFACER a@exemple.fr'')', 'Trop tôt%', 'Effacement : jamais avant 3 mois');
update suite_abonnements set actif_jusqu = current_date - 100 where owner_id = 'a0000000-0000-0000-0000-00000000000a'; update etablissements set essai_jusqu = current_date - 200 where owner_id = 'a0000000-0000-0000-0000-00000000000a';
select pg_temp.refuse('select public.editeur_effacer_client(''a@exemple.fr'', ''oui'')', 'Confirmation%', 'Effacement : confirmation écrite obligatoire');
select pg_temp.verifier(not has_function_privilege('authenticated', 'public.editeur_effacer_client(text, text)', 'execute'), 'Effacement : impossible depuis l''appli');
select public.editeur_effacer_client('a@exemple.fr', 'EFFACER a@exemple.fr');
do $$ declare t text; n bigint; f text[] := '{}'; begin
  for t in select c.table_name from information_schema.columns c join information_schema.tables x using (table_schema, table_name) where c.table_schema = 'public' and c.column_name = 'owner_id' and x.table_type = 'BASE TABLE' and c.table_name <> 'support_journal' loop
    execute format('select count(*) from public.%I where owner_id = %L', t, 'a0000000-0000-0000-0000-00000000000a') into n; if n > 0 then f := f || t; end if; end loop;
  perform pg_temp.verifier(cardinality(f) = 0, 'Effacement : plus aucune donnée du client parti' || case when cardinality(f) > 0 then ' RESTE ' || array_to_string(f, ', ') else '' end);
end $$;
select pg_temp.verifier((select count(*) from brigade_docs where owner_id = 'b0000000-0000-0000-0000-00000000000b') = 1 and not exists (select 1 from auth.users where email = 'sal@exemple.fr'), 'Effacement : les autres clients intacts, les comptes de ses salariés supprimés');
select pg_temp.verifier(not exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and t.tgenabled = 'D'), 'Effacement : tous les verrous sont remis');
