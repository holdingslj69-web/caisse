-- =====================================================================
-- La Carte — v2 : mise en page (styles) et cartes spéciales (temporaires, événements), avec l'assistant (ré-exécutable, après carte_v1.sql)
-- Carte spéciale : menu de la Saint-Valentin, carte d'été, soirée Beaujolais… Elle a sa propre adresse (son QR code),
-- ses dates, son style, et peut avoir un prix de formule. Elle est indépendante de la caisse.
-- Page client : publique, aucune donnée personnelle, aucun cookie (comme la carte principale).
-- =====================================================================

-- ------------------------------------------------------------------ Mise en page de la carte principale
-- { style: bistrot | potin | ardoise | epure, colonnes: 1 | 2 (version papier) }
alter table public.carte_reglages add column if not exists mise_en_page jsonb not null default '{}'::jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'carte_reglages_mise_en_page_ok') then
    alter table public.carte_reglages add constraint carte_reglages_mise_en_page_ok check (jsonb_typeof(mise_en_page) = 'object' and length(mise_en_page::text) <= 500);
  end if;
end $$;

-- ------------------------------------------------------------------ Cartes spéciales
create table if not exists public.carte_speciales (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  nom text not null check (char_length(nom) between 1 and 60),
  sous_titre text not null default '' check (char_length(sous_titre) <= 80),
  type text not null default 'evenement' check (type in ('temporaire', 'evenement')),
  du date,
  au date,
  lien text not null unique default 's' || substr(md5(random()::text || clock_timestamp()::text), 1, 11) check (lien ~ '^[a-z0-9-]{4,40}$'),
  publiee boolean not null default false,
  mise_en_page jsonb not null default '{}'::jsonb check (jsonb_typeof(mise_en_page) = 'object' and length(mise_en_page::text) <= 500),
  formule jsonb not null default '{}'::jsonb check (jsonb_typeof(formule) = 'object' and length(formule::text) <= 600),   -- { texte, prix }
  rubriques jsonb not null default '[]'::jsonb check (jsonb_typeof(rubriques) = 'array' and length(rubriques::text) <= 40000),
  mention_libre text not null default '' check (char_length(mention_libre) <= 400),
  cree_le timestamptz not null default now(),
  maj_le timestamptz not null default now(),
  constraint carte_speciales_dates check (du is null or au is null or au >= du)
);
create index if not exists carte_speciales_owner on public.carte_speciales (owner_id, du desc);

alter table public.carte_speciales enable row level security;
drop policy if exists carte_speciales_gerer on public.carte_speciales;
create policy carte_speciales_gerer on public.carte_speciales for all
  using (owner_id = public.mon_etablissement() and public.peut_gerer())
  with check (owner_id = public.mon_etablissement() and public.peut_gerer());
revoke all on public.carte_speciales from anon;
grant select, insert, update, delete on public.carte_speciales to authenticated;
drop trigger if exists carte_speciales_maj on public.carte_speciales;
create trigger carte_speciales_maj before update on public.carte_speciales for each row execute function public.carte_maj();

-- ------------------------------------------------------------------ Contenu de la carte principale : avec sa mise en page
create or replace function public.carte_contenu(p_owner uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare g carte_reglages;
begin
  select * into g from carte_reglages where owner_id = p_owner;
  if not found then return null; end if;
  return json_build_object(
    'titre', g.titre, 'sous_titre', g.sous_titre, 'adresse', g.adresse, 'publiee', g.publiee,
    'mention_prix', g.mention_prix, 'mise_en_page', g.mise_en_page, 'mention_viandes', g.mention_viandes, 'mention_libre', g.mention_libre,
    'maj_le', greatest(g.maj_le, (select max(maj_le) from carte_plats where owner_id = g.owner_id)),
    'rubriques', coalesce((
      select json_agg(json_build_object('nom', r.nom, 'genre', r.genre, 'plats', r.plats) order by r.ordre, r.nom)
      from (
        select ru.nom, ru.genre, ru.ordre, (
          select json_agg(json_build_object(
                   'nom', p.nom, 'description', p.description,
                   'prix', case when g.suivre_caisse and x.id is not null then x.prix else p.prix end,
                   'detail', p.detail, 'allergenes', p.allergenes, 'allergenes_verifies', p.allergenes_verifies,
                   'fait_maison', p.fait_maison, 'vegetarien', p.vegetarien, 'origine', p.origine,
                   'vin', case when ru.genre = 'vins' then p.vin else '{}'::jsonb end,
                   'formats', public.carte_formats(p.formats, g.owner_id, g.suivre_caisse))
                 order by p.ordre, p.nom)
          from carte_plats p
          left join public.carte_articles_caisse(g.owner_id) x on x.id = p.caisse_article_id
          where p.rubrique_id = ru.id and p.visible
            and not (g.suivre_caisse and x.id is not null and not x.actif)   -- retiré de la vente en caisse : retiré de la carte
        ) as plats
        from carte_rubriques ru
        where ru.owner_id = g.owner_id and ru.visible
      ) r
      where r.plats is not null), '[]'::json));
end $$;
revoke all on function public.carte_contenu(uuid) from public, anon, authenticated;

-- ------------------------------------------------------------------ Contenu d'une carte spéciale (même forme que la carte principale)
create or replace function public.carte_contenu_speciale(p_id uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare s carte_speciales; g carte_reglages;
begin
  select * into s from carte_speciales where id = p_id;
  if not found then return null; end if;
  select * into g from carte_reglages where owner_id = s.owner_id;
  return json_build_object(
    'titre', s.nom, 'sous_titre', s.sous_titre, 'adresse', coalesce(g.adresse, ''), 'publiee', s.publiee,
    'mention_prix', coalesce(g.mention_prix, 'Prix nets en euros, taxes et service compris.'),
    'mention_viandes', coalesce(g.mention_viandes, ''), 'mention_libre', s.mention_libre,
    'mise_en_page', s.mise_en_page, 'formule', s.formule, 'nom_restaurant', coalesce(g.titre, ''),
    'speciale', json_build_object('type', s.type, 'du', s.du, 'au', s.au),
    'maj_le', s.maj_le,
    'rubriques', coalesce((select json_agg(r) from jsonb_array_elements(s.rubriques) r where jsonb_array_length(coalesce(r->'plats', '[]'::jsonb)) > 0), '[]'::json));
end $$;
revoke all on function public.carte_contenu_speciale(uuid) from public, anon, authenticated;

-- ------------------------------------------------------------------ Page client (QR code) : carte principale ou carte spéciale
-- Une carte spéciale en ligne n'est montrée qu'entre ses dates ; avant ou après, un message l'explique.
create or replace function public.carte_publique(p_lien text) returns json
language plpgsql stable security definer set search_path = public as $$
declare l text := lower(trim(p_lien)); o uuid; s carte_speciales; auj date := (now() at time zone 'Europe/Paris')::date;
begin
  select owner_id into o from carte_reglages where lien = l and publiee;
  if o is not null then return public.carte_contenu(o); end if;
  select * into s from carte_speciales where lien = l and publiee;
  if not found then return null; end if;
  if s.du is not null and auj < s.du then
    return json_build_object('titre', s.nom, 'indisponible', true, 'message', 'Cette carte sera proposée à partir du ' || to_char(s.du, 'DD/MM/YYYY') || '.');
  end if;
  if s.au is not null and auj > s.au then
    return json_build_object('titre', s.nom, 'indisponible', true, 'message', 'Cette carte n''est plus proposée. Demandez la carte du moment à notre équipe !');
  end if;
  return public.carte_contenu_speciale(s.id);
end $$;
revoke all on function public.carte_publique(text) from public;
grant execute on function public.carte_publique(text) to anon, authenticated;

-- Aperçu et version papier d'une carte spéciale pour le gérant (même hors dates, même avant la mise en ligne)
create or replace function public.carte_apercu_speciale(p_id uuid) returns json
language plpgsql stable security definer set search_path = public as $$
begin
  if public.mon_etablissement() is null or not public.peut_gerer() then raise exception 'Réservé au gérant et aux responsables.'; end if;
  if not exists (select 1 from carte_speciales where id = p_id and owner_id = public.mon_etablissement()) then return null; end if;
  return public.carte_contenu_speciale(p_id);
end $$;
revoke all on function public.carte_apercu_speciale(uuid) from public, anon;
grant execute on function public.carte_apercu_speciale(uuid) to authenticated;

select 'La Carte v2 installée' as resultat;
