-- =====================================================================
-- La Carte — v1 (ré-exécutable)
-- La carte du restaurant pour les clients : page à ouvrir par QR code et version papier à imprimer.
-- Même projet Supabase que la caisse, Brigade, Ma Com' et Schedule : mêmes comptes
-- (gérant, administrateurs, managers : public.peut_gerer()).
-- La Carte marche SANS la caisse maison : on peut tout saisir à la main.
-- Si la caisse est là, elle crée la carte toute seule (catégories, articles, prix) et les prix
-- de la page client suivent ceux de la caisse ; un article retiré de la vente disparaît de la page.
-- Page client : publique (QR), aucune donnée personnelle, aucun cookie.
-- =====================================================================

-- ------------------------------------------------------------------ Réglages (un par établissement)
create table if not exists public.carte_reglages (
  owner_id uuid primary key default public.mon_etablissement() references auth.users(id) on delete cascade,
  lien text not null unique default substr(md5(random()::text || clock_timestamp()::text), 1, 10)
    check (lien ~ '^[a-z0-9-]{4,40}$'),                                  -- adresse publique : …/carte/voir.html?c=<lien>
  publiee boolean not null default false,                                -- page client visible
  titre text not null default 'Les Petits Potins' check (char_length(titre) between 1 and 60),
  sous_titre text not null default 'Bistrot' check (char_length(sous_titre) <= 80),
  adresse text not null default '10 rue de Sèze, 69006 Lyon' check (char_length(adresse) <= 120),
  mention_prix text not null default 'Prix nets en euros, taxes et service compris.' check (char_length(mention_prix) <= 200),
  mention_viandes text not null default '' check (char_length(mention_viandes) <= 300),     -- ex. « Bœuf : né, élevé et abattu en France »
  mention_libre text not null default '' check (char_length(mention_libre) <= 400),
  suivre_caisse boolean not null default true,                           -- prix et disponibilité repris de la caisse
  maj_le timestamptz not null default now()
);

-- ------------------------------------------------------------------ Rubriques (Entrées, Plats, Desserts, Vins…)
create table if not exists public.carte_rubriques (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  nom text not null check (char_length(nom) between 1 and 40),
  ordre int not null default 0,
  visible boolean not null default true,
  caisse_categorie_id uuid unique,                                       -- lien facultatif avec la caisse (pas de clé étrangère : la caisse peut ne pas exister)
  cree_le timestamptz not null default now()
);
create index if not exists carte_rubriques_owner on public.carte_rubriques (owner_id, ordre);

-- ------------------------------------------------------------------ Plats et boissons
create table if not exists public.carte_plats (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  rubrique_id uuid not null references public.carte_rubriques(id) on delete cascade,
  nom text not null check (char_length(nom) between 1 and 60),
  description text not null default '' check (char_length(description) <= 200),
  prix numeric(10,2) check (prix is null or (prix >= 0 and prix < 100000)),   -- TTC ; vide = « selon arrivage »
  detail text not null default '' check (char_length(detail) <= 40),          -- ex. « 12 cl », « pour 2 »
  allergenes text[] not null default '{}' check (allergenes <@ array['gluten','crustaces','oeufs','poissons','arachides','soja','lait',
    'fruits_a_coque','celeri','moutarde','sesame','sulfites','lupin','mollusques']::text[]),
  allergenes_verifies boolean not null default false,                    -- « aucun allergène » confirmé (sinon : renseigné en salle)
  fait_maison boolean not null default false,
  vegetarien boolean not null default false,
  origine text not null default '' check (char_length(origine) <= 80),   -- origine des viandes (obligatoire pour bœuf, porc, volaille, agneau)
  visible boolean not null default true,
  ordre int not null default 0,
  caisse_article_id uuid unique,                                         -- lien facultatif avec la caisse
  cree_le timestamptz not null default now(),
  maj_le timestamptz not null default now()
);
create index if not exists carte_plats_rubrique on public.carte_plats (owner_id, rubrique_id, ordre);

-- ------------------------------------------------------------------ Vins, boissons, fiche descriptive
-- Genre de rubrique : cuisine (plats), vins (mentions des vins), boissons (contenance obligatoire)
alter table public.carte_rubriques add column if not exists genre text not null default 'cuisine';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'carte_rubriques_genre') then
    alter table public.carte_rubriques add constraint carte_rubriques_genre check (genre in ('cuisine','vins','boissons'));
  end if;
end $$;
-- Vin : { categorie: aop|igp|vdf|ue|autre, appellation, couleur, domaine, cuvee, millesime, cepages, degre, region, bio }
alter table public.carte_plats add column if not exists vin jsonb not null default '{}'::jsonb;
-- Autres contenances : [{ detail: "75 cl", prix: 38, caisse_article_id: "…" }] (la première contenance : detail / prix / caisse_article_id)
alter table public.carte_plats add column if not exists formats jsonb not null default '[]'::jsonb;
-- Pour l'équipe seulement (fiche de la caisse) : accords, cuisson, argumentaire… jamais sur la carte des clients
alter table public.carte_plats add column if not exists note_equipe text not null default '';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'carte_plats_vin_ok') then
    alter table public.carte_plats add constraint carte_plats_vin_ok check (jsonb_typeof(vin) = 'object' and length(vin::text) <= 2000
      and coalesce(vin->>'categorie', '') in ('', 'aop', 'igp', 'vdf', 'ue', 'autre'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'carte_plats_formats_ok') then
    alter table public.carte_plats add constraint carte_plats_formats_ok check (jsonb_typeof(formats) = 'array' and jsonb_array_length(formats) <= 6 and length(formats::text) <= 1500);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'carte_plats_note_ok') then
    alter table public.carte_plats add constraint carte_plats_note_ok check (char_length(note_equipe) <= 600);
  end if;
end $$;

-- ------------------------------------------------------------------ Droits : gérant et responsables seulement
alter table public.carte_reglages enable row level security;
alter table public.carte_rubriques enable row level security;
alter table public.carte_plats enable row level security;
drop policy if exists carte_reglages_gerer on public.carte_reglages;
create policy carte_reglages_gerer on public.carte_reglages for all
  using (owner_id = public.mon_etablissement() and public.peut_gerer())
  with check (owner_id = public.mon_etablissement() and public.peut_gerer());
drop policy if exists carte_rubriques_gerer on public.carte_rubriques;
create policy carte_rubriques_gerer on public.carte_rubriques for all
  using (owner_id = public.mon_etablissement() and public.peut_gerer())
  with check (owner_id = public.mon_etablissement() and public.peut_gerer());
drop policy if exists carte_plats_gerer on public.carte_plats;
create policy carte_plats_gerer on public.carte_plats for all
  using (owner_id = public.mon_etablissement() and public.peut_gerer())
  with check (owner_id = public.mon_etablissement() and public.peut_gerer()
    and exists (select 1 from public.carte_rubriques r where r.id = rubrique_id and r.owner_id = carte_plats.owner_id));
revoke all on public.carte_reglages, public.carte_rubriques, public.carte_plats from anon;
grant select, insert, update, delete on public.carte_reglages, public.carte_rubriques, public.carte_plats to authenticated;

create or replace function public.carte_maj() returns trigger language plpgsql as $$
begin new.maj_le := now(); return new; end $$;
drop trigger if exists carte_plats_maj on public.carte_plats;
create trigger carte_plats_maj before update on public.carte_plats for each row execute function public.carte_maj();
drop trigger if exists carte_reglages_maj on public.carte_reglages;
create trigger carte_reglages_maj before update on public.carte_reglages for each row execute function public.carte_maj();

-- ------------------------------------------------------------------ Articles de la caisse (si elle existe), lus sans en dépendre
-- Renvoie une table vide quand la caisse maison n'est pas installée : La Carte marche quand même.
create or replace function public.carte_articles_caisse(p_owner uuid)
returns table (id uuid, categorie_id uuid, nom text, prix numeric, actif boolean, ordre int)
language plpgsql stable security definer set search_path = public as $$
begin
  if to_regclass('public.caisse_articles') is null then return; end if;
  return query execute 'select a.id, a.categorie_id, a.nom::text, a.prix, a.actif, a.ordre from public.caisse_articles a where a.owner_id = $1'
    using p_owner;
end $$;
revoke all on function public.carte_articles_caisse(uuid) from public, anon, authenticated;

-- ------------------------------------------------------------------ Ouverture de l'appli (gérant)
create or replace function public.carte_moi() returns json
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement();
begin
  if o is null or not public.peut_gerer() then raise exception 'La Carte est réservée au gérant et aux responsables.'; end if;
  insert into carte_reglages (owner_id) values (o) on conflict (owner_id) do nothing;
  return json_build_object('etablissement', o,
    'caisse', to_regclass('public.caisse_articles') is not null and to_regclass('public.caisse_categories') is not null);
end $$;
revoke all on function public.carte_moi() from public, anon;
grant execute on function public.carte_moi() to authenticated;

-- ------------------------------------------------------------------ Création automatique depuis la caisse
-- Crée les rubriques (catégories en vente) et les plats (articles en vente) qui manquent.
-- Ne touche jamais à ce que le gérant a écrit (noms, descriptions, allergènes, ordre) : il ajoute seulement.
create or replace function public.carte_reprendre_caisse() returns json
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); nr int := 0; np int := 0; c record; a record; rid uuid; base int;
begin
  if o is null or not public.peut_gerer() then raise exception 'Réservé au gérant et aux responsables.'; end if;
  if to_regclass('public.caisse_categories') is null or to_regclass('public.caisse_articles') is null then
    return json_build_object('caisse', false, 'rubriques', 0, 'plats', 0);
  end if;
  insert into carte_reglages (owner_id) values (o) on conflict (owner_id) do nothing;
  select coalesce(max(ordre), 0) into base from carte_rubriques where owner_id = o;
  for c in execute 'select id, nom::text as nom, ordre from public.caisse_categories where owner_id = $1 and actif order by ordre, nom' using o loop
    select id into rid from carte_rubriques where owner_id = o and caisse_categorie_id = c.id;
    if rid is null then
      base := base + 1;
      insert into carte_rubriques (owner_id, nom, ordre, caisse_categorie_id, genre) values (o, left(c.nom, 40), base, c.id,
        case when c.nom ~* '(vin|rouge|blanc|ros[eé]|champagne|bulles|effervescent|cave|cr[eé]mant)' then 'vins'
             when c.nom ~* '(boisson|bi[eè]re|soft|cocktail|caf[eé]|th[eé]|ap[eé]ritif|digestif|jus|sirop|eau|bar|spiritueux|alcool)' then 'boissons'
             else 'cuisine' end) returning id into rid;
      nr := nr + 1;
    end if;
  end loop;
  for a in select x.*, r.id as rid from public.carte_articles_caisse(o) x
           join carte_rubriques r on r.owner_id = o and r.caisse_categorie_id = x.categorie_id
           where x.actif order by x.ordre, x.nom loop
    if not exists (select 1 from carte_plats where owner_id = o
                   and (caisse_article_id = a.id or formats @> jsonb_build_array(jsonb_build_object('caisse_article_id', a.id::text)))) then
      insert into carte_plats (owner_id, rubrique_id, nom, prix, ordre, caisse_article_id)
      values (o, a.rid, left(a.nom, 60), a.prix,
              coalesce((select max(ordre) from carte_plats where rubrique_id = a.rid), 0) + 1, a.id);
      np := np + 1;
    end if;
  end loop;
  return json_build_object('caisse', true, 'rubriques', nr, 'plats', np);
end $$;
revoke all on function public.carte_reprendre_caisse() from public, anon;
grant execute on function public.carte_reprendre_caisse() to authenticated;

-- ------------------------------------------------------------------ Prix et disponibilité venant de la caisse (pour l'appli du gérant)
create or replace function public.carte_etat_caisse() returns json
language plpgsql stable security definer set search_path = public as $$
declare o uuid := public.mon_etablissement();
begin
  if o is null or not public.peut_gerer() then raise exception 'Réservé au gérant et aux responsables.'; end if;
  return (select coalesce(json_object_agg(x.id, json_build_object('prix', x.prix, 'actif', x.actif, 'nom', x.nom)), '{}'::json)
          from public.carte_articles_caisse(o) x);
end $$;
revoke all on function public.carte_etat_caisse() from public, anon;
grant execute on function public.carte_etat_caisse() to authenticated;

-- ------------------------------------------------------------------ Autres contenances avec le prix et la disponibilité de la caisse
create or replace function public.carte_formats(p_formats jsonb, p_owner uuid, p_suivre boolean) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('detail', f->>'detail',
           'prix', case when p_suivre and x.id is not null then x.prix else (f->>'prix')::numeric end,
           'caisse_article_id', f->>'caisse_article_id') order by n), '[]'::jsonb)
  from jsonb_array_elements(p_formats) with ordinality as e(f, n)
  left join public.carte_articles_caisse(p_owner) x on x.id::text = f->>'caisse_article_id'
  where not (p_suivre and x.id is not null and not x.actif);
$$;
revoke all on function public.carte_formats(jsonb, uuid, boolean) from public, anon, authenticated;

-- ------------------------------------------------------------------ Contenu de la carte (page client, aperçu, version papier)
-- Ne renvoie que ce qui est imprimé sur une carte : aucune donnée personnelle.
create or replace function public.carte_contenu(p_owner uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare g carte_reglages;
begin
  select * into g from carte_reglages where owner_id = p_owner;
  if not found then return null; end if;
  return json_build_object(
    'titre', g.titre, 'sous_titre', g.sous_titre, 'adresse', g.adresse, 'publiee', g.publiee,
    'mention_prix', g.mention_prix, 'mention_viandes', g.mention_viandes, 'mention_libre', g.mention_libre,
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

-- Page client ouverte par le QR code : lecture publique, seulement si la carte est publiée
create or replace function public.carte_publique(p_lien text) returns json
language sql stable security definer set search_path = public as $$
  select public.carte_contenu(owner_id) from carte_reglages where lien = lower(trim(p_lien)) and publiee;
$$;
revoke all on function public.carte_publique(text) from public;
grant execute on function public.carte_publique(text) to anon, authenticated;

-- Aperçu et version papier pour le gérant, même avant publication
create or replace function public.carte_apercu() returns json
language plpgsql stable security definer set search_path = public as $$
begin
  if public.mon_etablissement() is null or not public.peut_gerer() then raise exception 'Réservé au gérant et aux responsables.'; end if;
  return public.carte_contenu(public.mon_etablissement());
end $$;
revoke all on function public.carte_apercu() from public, anon;
grant execute on function public.carte_apercu() to authenticated;

-- ------------------------------------------------------------------ Fiche descriptive dans la caisse (appui long sur la touche d'un produit)
-- Facultatif : la caisse marche sans. Renvoie { id_article_caisse: fiche } pour tous les articles reliés à La Carte.
-- Lit le jeton de l'appareil de caisse (fonction caisse_appareil de la caisse maison).
create or replace function public.carte_fiches_caisse(p_token text) returns json
language plpgsql stable security definer set search_path = public, extensions as $$
declare o uuid; s boolean;
begin
  if to_regprocedure('public.caisse_appareil(text)') is null then return '{}'::json; end if;
  execute 'select owner_id from public.caisse_appareil($1)' into o using p_token;
  if o is null then raise exception 'APPAREIL: Cet appareil n''est plus autorisé comme caisse.'; end if;
  select suivre_caisse into s from carte_reglages where owner_id = o;
  return (select coalesce(json_object_agg(k.article, k.fiche), '{}'::json) from (
    select distinct on (art.article) art.article, json_build_object(
      'nom', p.nom, 'description', p.description, 'genre', r.genre, 'rubrique', r.nom, 'visible', p.visible and r.visible,
      'allergenes', p.allergenes, 'allergenes_verifies', p.allergenes_verifies, 'origine', p.origine,
      'fait_maison', p.fait_maison, 'vegetarien', p.vegetarien, 'note_equipe', p.note_equipe,
      'vin', case when r.genre = 'vins' then p.vin else '{}'::jsonb end,
      'formats', jsonb_build_array(jsonb_build_object('detail', p.detail,
                   'prix', case when coalesce(s, true) and x.id is not null then x.prix else p.prix end,
                   'caisse_article_id', p.caisse_article_id)) || public.carte_formats(p.formats, o, coalesce(s, true))) as fiche
    from carte_plats p
    join carte_rubriques r on r.id = p.rubrique_id
    left join public.carte_articles_caisse(o) x on x.id = p.caisse_article_id
    cross join lateral (
      select p.caisse_article_id::text as article where p.caisse_article_id is not null
      union all select f->>'caisse_article_id' from jsonb_array_elements(p.formats) f where f->>'caisse_article_id' is not null
    ) art
    where p.owner_id = o
    order by art.article, (p.caisse_article_id::text = art.article) desc
  ) k);
end $$;
revoke all on function public.carte_fiches_caisse(text) from public;
grant execute on function public.carte_fiches_caisse(text) to anon, authenticated;
