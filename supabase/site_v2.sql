-- ======================================================================
-- Le Bistrot — SITE INTERNET v2 : mise en pause (maintenance) — ré-exécutable, après site_v1.sql et boutique_v1.sql
-- Le gérant met le site en pause d'un bouton : les visiteurs voient seulement un message (nom, téléphone, adresse),
-- et la base refuse toute demande de réservation ou commande de la boutique tant que la pause dure.
-- ======================================================================
alter table public.site_reglages add column if not exists pause boolean not null default false;
alter table public.site_reglages add column if not exists pause_message text not null default '';
alter table public.site_reglages drop constraint if exists site_pause_message_taille;
alter table public.site_reglages add constraint site_pause_message_taille check (char_length(pause_message) <= 500);

create or replace function public.site_pause(p_pause boolean, p_message text) returns json
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); g site_reglages;
begin
  if o is null or not public.acces_appli('site') then raise exception 'Espace réservé au gérant.'; end if;
  update site_reglages set pause = coalesce(p_pause, false), pause_message = left(trim(coalesce(p_message, '')), 500), maj_le = now()
    where owner_id = o returning * into g;
  if g.owner_id is null then raise exception 'Ouvre d''abord l''espace réservé.'; end if;
  return json_build_object('pause', g.pause, 'message', g.pause_message);
end $$;

-- Visiteurs : en pause, seulement le message (et de quoi joindre le restaurant)
create or replace function public.site_public(p_lien text) returns json
language plpgsql stable security definer set search_path = public as $$
declare g site_reglages; c text; id jsonb;
begin
  select * into g from site_reglages where lien = lower(trim(p_lien)) and (publie is not null or pause);
  if not found then return null; end if;
  if g.pause then
    id := coalesce(g.publie->'identite', g.brouillon->'identite', '{}'::jsonb);
    return json_build_object('pause', true, 'message', coalesce(nullif(g.pause_message, ''), 'Le site est en maintenance. Nous revenons très vite !'),
      'site', json_build_object('theme', coalesce(g.publie->'theme', g.brouillon->'theme'),
        'identite', jsonb_build_object('nom', id->>'nom', 'telephone', id->>'telephone', 'adresse', id->>'adresse', 'email', id->>'email', 'logo', id->>'logo',
          'instagram', id->>'instagram', 'facebook', id->>'facebook', 'tiktok', id->>'tiktok')));
  end if;
  select lien into c from carte_reglages where owner_id = g.owner_id and publiee;
  return json_build_object('site', g.publie, 'publie_le', g.publie_le,
    'carte', case when c is not null then public.carte_contenu(g.owner_id) end, 'carte_lien', c,
    'resa', jsonb_build_object('active', coalesce((g.resa->>'active')::boolean, false), 'max_couverts', g.resa->'max_couverts',
      'delai_heures', g.resa->'delai_heures', 'jours_max', g.resa->'jours_max', 'creneaux', g.resa->'creneaux', 'jours_fermes', g.resa->'jours_fermes', 'message', g.resa->'message'));
end $$;

-- Pendant la pause : ni demande de réservation venant du site, ni commande de la boutique (contrôle par la base)
create or replace function public.site_refus_pause() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'caisse_reservations' then
    if to_jsonb(new)->>'source' <> 'internet' then return new; end if;   -- réservations prises à la caisse : jamais bloquées
  end if;
  if exists (select 1 from site_reglages where owner_id = new.owner_id and pause) then
    raise exception 'Le site est en pause : appelez-nous directement, merci.';
  end if;
  return new;
end $$;
drop trigger if exists site_pause_resa on public.caisse_reservations;
create trigger site_pause_resa before insert on public.caisse_reservations for each row execute function public.site_refus_pause();
drop trigger if exists site_pause_boutique on public.boutique_commandes;
create trigger site_pause_boutique before insert on public.boutique_commandes for each row execute function public.site_refus_pause();


-- site_moi : ajoute l'état de la pause
create or replace function public.site_moi() returns json
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); g site_reglages; base text; n int := 0;
begin
  if o is null or not public.acces_appli('site') then raise exception 'Espace réservé au gérant.'; end if;
  perform public.site_menage();
  select * into g from site_reglages where owner_id = o;
  if not found then
    base := 'lespetitspotins';
    while exists (select 1 from site_reglages where lien = base || case when n = 0 then '' else '-' || n end) loop n := n + 1; end loop;
    insert into site_reglages (owner_id, lien) values (o, base || case when n = 0 then '' else '-' || n end) returning * into g;
  end if;
  return json_build_object('owner', o, 'lien', g.lien, 'brouillon', g.brouillon, 'publie', g.publie, 'publie_le', g.publie_le, 'resa', g.resa, 'maj_le', g.maj_le,
    'boutique', g.boutique, 'pause', g.pause, 'pause_message', g.pause_message,
    'carte_lien', (select lien from carte_reglages where owner_id = o and publiee),
    'demandes', (select count(*) from caisse_reservations where owner_id = o and statut = 'demande' and jour >= (now() at time zone 'Europe/Paris')::date),
    'a_preparer', (select count(*) from boutique_commandes where owner_id = o and statut = 'payee'));
end $$;

revoke all on function public.site_pause(boolean, text), public.site_moi() from public, anon;
grant execute on function public.site_pause(boolean, text), public.site_moi() to authenticated;
