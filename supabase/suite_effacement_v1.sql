-- =====================================================================
-- Suite vendue : effacement d'un client parti (RGPD, accord de traitement : 3 mois après la fin). SEULEMENT dans la base de la version vendue.
-- Refuse de s'installer là où il y a un établissement « interne » (Le Bistrot) ou un ticket de caisse : ses verrous fiscaux ne doivent jamais pouvoir être levés.
-- Usage (SQL Editor, par l'éditeur) :  select editeur_effacer_client('client@exemple.fr', 'EFFACER client@exemple.fr');
-- =====================================================================
do $$ begin
  if exists (select 1 from public.etablissements where statut = 'interne') or exists (select 1 from public.caisse_tickets) then
    raise exception 'Cette base contient la caisse du Bistrot : l''effacement ne s''y installe pas.'; end if;
end $$;
create or replace function public.editeur_effacer_client(p_email text, p_confirmation text) returns text
language plpgsql security definer set search_path = public as $$
declare o uuid; e etablissements; fin date; t text; tables text[]; comptes uuid[];
begin
  select id into o from auth.users where lower(email) = lower(trim(p_email));
  select * into e from etablissements where owner_id = o for update;
  if e.owner_id is null or e.statut = 'interne' then raise exception 'Client introuvable.'; end if;
  if p_confirmation is distinct from 'EFFACER ' || trim(p_email) then raise exception 'Confirmation attendue : EFFACER %', trim(p_email); end if;
  if exists (select 1 from etablissements where statut = 'interne') or exists (select 1 from caisse_tickets) then raise exception 'Base avec caisse : effacement impossible.'; end if;
  fin := greatest(e.essai_jusqu, e.actif_jusqu, (select max(actif_jusqu) from suite_abonnements where owner_id = o));
  if fin + 90 > current_date then raise exception 'Trop tôt : les données sont gardées 3 mois, jusqu''au %.', to_char(fin + 90, 'DD/MM/YYYY'); end if;
  select array_agg(distinct user_id) into comptes from employees x where x.owner_id = o and user_id is not null and not exists (select 1 from employees y where y.user_id = x.user_id and y.owner_id <> o)
    and not exists (select 1 from etablissements z where z.owner_id = x.user_id);
  select array_agg(c.table_name::text) into tables from information_schema.columns c join information_schema.tables x using (table_schema, table_name)
    where c.table_schema = 'public' and c.column_name = 'owner_id' and x.table_type = 'BASE TABLE' and c.table_name <> 'support_journal';
  -- Verrous des registres levés le temps de cette opération seulement (tout est annulé en cas d'erreur)
  foreach t in array tables loop execute format('alter table public.%I disable trigger user', t); end loop;
  foreach t in array array(select conrelid::regclass::text from pg_constraint where contype = 'f' and confrelid = 'auth.users'::regclass and confdeltype not in ('c', 'n') and conrelid::regclass::text = any (tables)) loop
    execute format('delete from public.%I where owner_id = $1', t) using o; end loop;
  delete from auth.users where id = o or id = any (coalesce(comptes, '{}'));
  foreach t in array tables loop execute format('alter table public.%I enable trigger user', t); end loop;
  return format('Effacé. Il reste à supprimer ses fichiers : Supabase › Storage, dossier %s dans chaque espace.', o);
end $$;
revoke all on function public.editeur_effacer_client(text, text) from public, anon, authenticated;
select 'Effacement des clients partis installé (base de la version vendue)' as resultat;
