-- =====================================================================
-- Accès des salariés aux applis — v1 (ré-exécutable, après les scripts de la caisse, Brigade, La Carte et Ma Com')
-- Espace gérant › « Accès de l'équipe » : une case à cocher par salarié et par appli.
-- Sans case modifiée, rien ne change : chacun garde l'accès de son niveau dans Schedule
-- (gérant : tout ; administrateurs et managers : applis de gestion ; salariés : caisse et hygiène).
-- Le gérant propriétaire a toujours tout ; un administrateur ne change pas ses propres accès.
-- Contrôlé dans la base (pas seulement à l'écran) pour Brigade, La Carte, Ma Com', l'assistant et la caisse.
-- Les scripts futurs de ces applis doivent utiliser public.acces_appli('<appli>') au lieu de public.peut_gerer().
-- =====================================================================

create table if not exists public.acces_applis (
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  appli text not null check (appli in ('caisse', 'gestion', 'brigade', 'carte', 'macom', 'aide_ia', 'problemes', 'hygiene', 'documents', 'verbatim', 'site', 'tableau')),
  autorise boolean not null,
  maj_le timestamptz not null default now(),
  maj_par uuid default auth.uid(),
  primary key (owner_id, employee_id, appli)
);
-- Liste des applis tenue à jour quand on en ajoute une (ex. Hygiène) : la règle est refaite à chaque exécution
alter table public.acces_applis drop constraint if exists acces_applis_appli_check;
alter table public.acces_applis add constraint acces_applis_appli_check
  check (appli in ('caisse', 'gestion', 'brigade', 'carte', 'macom', 'aide_ia', 'problemes', 'hygiene', 'documents', 'verbatim', 'site', 'tableau'));
alter table public.acces_applis enable row level security;
revoke all on public.acces_applis from anon, authenticated;   -- seulement par les fonctions ci-dessous

-- Accès par défaut selon le niveau de Schedule et le poste (cuisine, salle, direction, autre)
-- • toute l'équipe : Hygiène ; la salle (et direction, autre) : Caisse ; la cuisine n'a pas la caisse par défaut (écran cuisine = appareil appairé)
-- • responsables (manager, admin) : gestion, Brigade, La Carte, Ma Com', assistant, problèmes, Documents, Verbatim, tableau de bord
-- • Mon site : administrateurs (et le gérant). Tout reste modifiable salarié par salarié (Espace gérant › Accès équipe).
create or replace function public.acces_defaut(p_niveau text, p_appli text, p_poste text) returns boolean
language sql immutable as $$
  select case
    when p_niveau = 'proprietaire' then true
    when p_niveau not in ('admin', 'manager', 'employe', 'employee') or p_niveau is null then false
    when p_appli = 'hygiene' then true
    when p_appli = 'caisse' then p_niveau in ('admin', 'manager') or coalesce(p_poste, 'salle') <> 'cuisine'
    when p_appli = 'site' then p_niveau = 'admin'
    when p_appli in ('gestion', 'brigade', 'carte', 'macom', 'aide_ia', 'problemes', 'documents', 'verbatim', 'tableau') then p_niveau in ('admin', 'manager')
    else false end;
$$;
-- ancienne forme (sans le poste), gardée pour les scripts qui l'appellent
create or replace function public.acces_defaut(p_niveau text, p_appli text) returns boolean
language sql immutable as $$ select public.acces_defaut(p_niveau, p_appli, null); $$;

-- Accès d'un salarié donné (utilisé aussi par la caisse, qui identifie le serveur par son code)
create or replace function public.acces_employe(p_owner uuid, p_employee uuid, p_appli text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select a.autorise from acces_applis a where a.owner_id = p_owner and a.employee_id = p_employee and a.appli = p_appli),
    (select public.acces_defaut(case when e.active then e.access_level else 'aucun' end, p_appli, e.role) from employees e where e.id = p_employee and e.owner_id = p_owner),
    false);
$$;

-- Accès de la personne connectée
create or replace function public.acces_appli(p_appli text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare n text := public.mon_niveau(); o uuid := public.mon_etablissement();
begin
  if o is null or n is null or n = 'aucun' then return false; end if;
  if n = 'proprietaire' then return true; end if;
  return public.acces_employe(o, public.mon_employe_id(), p_appli);
end $$;
revoke all on function public.acces_defaut(text, text), public.acces_defaut(text, text, text), public.acces_employe(uuid, uuid, text), public.acces_appli(text) from public, anon;
grant execute on function public.acces_defaut(text, text), public.acces_defaut(text, text, text), public.acces_appli(text) to authenticated;

-- ------------------------------------------------------------------ Écran « Accès de l'équipe » (gérant et administrateurs)
create or replace function public.acces_liste() returns json
language plpgsql stable security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); moi uuid := public.mon_employe_id();
begin
  if o is null or not public.est_admin() then raise exception 'Réservé au gérant et aux administrateurs.'; end if;
  return json_build_object('moi', moi, 'salaries', coalesce((
    select json_agg(json_build_object('id', e.id, 'prenom', e.first_name, 'nom', coalesce(e.last_name, ''), 'niveau', e.access_level,
      'poste', coalesce(e.role, ''),
      'acces', (select json_object_agg(x.appli, json_build_object('ok', public.acces_employe(o, e.id, x.appli),
                  'perso', exists (select 1 from acces_applis a where a.owner_id = o and a.employee_id = e.id and a.appli = x.appli)))
                from unnest(array['caisse', 'gestion', 'brigade', 'carte', 'macom', 'aide_ia', 'problemes', 'hygiene', 'documents', 'verbatim', 'site', 'tableau']) as x(appli)))
      order by case e.access_level when 'admin' then 1 when 'manager' then 2 else 3 end, e.first_name)
    from employees e where e.owner_id = o and e.active), '[]'::json));
end $$;

create or replace function public.acces_modifier(p_employee uuid, p_appli text, p_autorise boolean) returns json
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); e employees;
begin
  if o is null or not public.est_admin() then raise exception 'Réservé au gérant et aux administrateurs.'; end if;
  select * into e from employees where id = p_employee and owner_id = o and active;
  if e.id is null then raise exception 'Salarié introuvable.'; end if;
  if e.id = public.mon_employe_id() then raise exception 'Tu ne peux pas changer tes propres accès : demande au gérant.'; end if;
  if p_appli not in ('caisse', 'gestion', 'brigade', 'carte', 'macom', 'aide_ia', 'problemes', 'hygiene', 'documents', 'verbatim', 'site', 'tableau') then raise exception 'Appli inconnue.'; end if;
  -- L'espace gérant de la caisse dépend du niveau de Schedule : on peut le retirer à un responsable, pas le donner à un salarié
  if p_autorise and p_appli = 'gestion' and e.access_level not in ('admin', 'manager') then
    raise exception 'L''espace gérant est réservé aux responsables : passe d''abord ce salarié en manager dans Schedule › Équipe.';
  end if;
  if p_autorise = public.acces_defaut(e.access_level, p_appli, e.role) then
    delete from acces_applis where owner_id = o and employee_id = e.id and appli = p_appli;   -- retour au réglage normal
  else
    insert into acces_applis (owner_id, employee_id, appli, autorise) values (o, e.id, p_appli, p_autorise)
    on conflict (owner_id, employee_id, appli) do update set autorise = excluded.autorise, maj_le = now(), maj_par = auth.uid();
  end if;
  return json_build_object('ok', public.acces_employe(o, e.id, p_appli));
end $$;
revoke all on function public.acces_liste(), public.acces_modifier(uuid, text, boolean) from public, anon;
grant execute on function public.acces_liste(), public.acces_modifier(uuid, text, boolean) to authenticated;

-- ------------------------------------------------------------------ Brigade et l'assistant (Worker « brigade-ia »)
-- Le Worker de l'IA vérifie l'appelant avec brigade_moi : il laisse passer qui a droit à Brigade, La Carte, Ma Com', Verbatim ou à l'assistant.
-- L'appli Brigade elle-même regarde « brigade ».
create or replace function public.brigade_moi() returns json
language plpgsql stable security definer set search_path = public as $$
declare e record; n text := public.mon_niveau();
begin
  if public.mon_etablissement() is null or not (public.acces_appli('brigade') or public.acces_appli('carte')
      or public.acces_appli('macom') or public.acces_appli('aide_ia') or public.acces_appli('verbatim')) then raise exception 'Accès refusé.'; end if;
  select first_name, last_name into e from employees where id = public.mon_employe_id();
  return json_build_object('etablissement', public.mon_etablissement(), 'niveau', n, 'brigade', public.acces_appli('brigade'),
    'nom', coalesce(nullif(trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')), ''), 'Chef'));
end $$;
revoke all on function public.brigade_moi() from public, anon;
grant execute on function public.brigade_moi() to authenticated;

-- ------------------------------------------------------------------ Brancher les cases sur les applis existantes
-- Dans les fonctions et les règles d'accès de Brigade, La Carte et Ma Com', « peut_gerer() » devient « acces_appli('…') ».
-- Même effet tant qu'aucune case n'est changée (gérant, administrateurs, managers).
do $$
declare r record; d text; x text[]; nouv text; q text; c text;
begin
  foreach x slice 1 in array array[['brigade\_%', 'brigade'], ['carte\_%', 'carte'], ['macom\_%', 'macom'], ['verbatim\_%', 'verbatim'], ['tableau\_equipe', 'tableau']] loop
    -- Fonctions
    for r in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname like x[1] and p.proname <> 'brigade_moi' and p.prokind = 'f' loop
      d := pg_get_functiondef(r.oid);
      if d ~ 'peut_gerer\(\)' then
        nouv := regexp_replace(d, '(public\.)?peut_gerer\(\)', format('public.acces_appli(%L)', x[2]), 'g');
        execute nouv;
      end if;
    end loop;
    -- Règles d'accès des tables (et des fichiers de Ma Com')
    for r in select * from pg_policies
             where ((schemaname = 'public' and tablename like x[1]) or (schemaname = 'storage' and policyname like x[1]))
               and (coalesce(qual, '') ~ 'peut_gerer\(\)' or coalesce(with_check, '') ~ 'peut_gerer\(\)') loop
      q := regexp_replace(coalesce(r.qual, ''), '(public\.)?peut_gerer\(\)', format('public.acces_appli(%L)', x[2]), 'g');
      c := regexp_replace(coalesce(r.with_check, ''), '(public\.)?peut_gerer\(\)', format('public.acces_appli(%L)', x[2]), 'g');
      execute format('alter policy %I on %I.%I', r.policyname, r.schemaname, r.tablename)
        || case when q <> '' then format(' using (%s)', q) else '' end
        || case when c <> '' then format(' with check (%s)', c) else '' end;
    end loop;
  end loop;
  -- Documents (GED) : la case « Documents » remplace celle de Brigade ; Mon site et la boutique : case « Mon site » (au lieu de « gérant seulement »)
  for r in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prokind = 'f' and (p.proname like 'ged\_%' or p.proname like 'site\_%' or p.proname like 'boutique\_%')
             and p.proname not in ('site_public', 'site_reserver', 'site_refus_pause', 'boutique_catalogue', 'boutique_commander', 'boutique_suivi') loop
    d := pg_get_functiondef(r.oid);
    nouv := case when d ~ 'ged_' then replace(d, 'acces_appli(''brigade'')', 'acces_appli(''documents'')')
                 else regexp_replace(regexp_replace(d, '(public\.)?est_admin\(\)', 'public.acces_appli(''site'')', 'g'), '(public\.)?peut_gerer\(\)', 'public.acces_appli(''site'')', 'g') end;
    if nouv <> d then execute nouv; end if;
  end loop;
  for r in select * from pg_policies
           where (schemaname = 'public' and (tablename like 'ged\_%' or tablename like 'site\_%' or tablename like 'boutique\_%'))
              or (schemaname = 'storage' and (policyname like 'ged\_%' or policyname like 'site\_%')) loop
    q := coalesce(r.qual, ''); c := coalesce(r.with_check, '');
    if r.policyname like 'ged\_%' then
      q := replace(q, 'acces_appli(''brigade''::text)', 'acces_appli(''documents''::text)'); c := replace(c, 'acces_appli(''brigade''::text)', 'acces_appli(''documents''::text)');
    else
      q := regexp_replace(regexp_replace(q, '(public\.)?est_admin\(\)', 'public.acces_appli(''site'')', 'g'), '(public\.)?peut_gerer\(\)', 'public.acces_appli(''site'')', 'g');
      c := regexp_replace(regexp_replace(c, '(public\.)?est_admin\(\)', 'public.acces_appli(''site'')', 'g'), '(public\.)?peut_gerer\(\)', 'public.acces_appli(''site'')', 'g');
    end if;
    if q is distinct from coalesce(r.qual, '') or c is distinct from coalesce(r.with_check, '') then
      execute format('alter policy %I on %I.%I', r.policyname, r.schemaname, r.tablename)
        || case when q <> '' then format(' using (%s)', q) else '' end
        || case when c <> '' then format(' with check (%s)', c) else '' end;
    end if;
  end loop;
  -- Caisse : un serveur dont la case « Caisse » est décochée ne peut plus s'identifier (son code est refusé)
  if to_regprocedure('public.caisse_identifier(text, uuid, text)') is not null then
    d := pg_get_functiondef('public.caisse_identifier(text, uuid, text)'::regprocedure);
    if d !~ 'acces_employe' then
      nouv := replace(d, 'if e.id is null then return json_build_object(''ok'', false, ''message'', ''Salarié introuvable.''); end if;',
        'if e.id is null then return json_build_object(''ok'', false, ''message'', ''Salarié introuvable.''); end if;
  if not public.acces_employe(a.owner_id, e.id, ''caisse'') then return json_build_object(''ok'', false, ''message'', ''Ton accès à la caisse est désactivé : vois avec le gérant.''); end if;');
      if nouv <> d then execute nouv; end if;
    end if;
  end if;
end $$;

select 'Accès de l''équipe v1 installé' as resultat;
