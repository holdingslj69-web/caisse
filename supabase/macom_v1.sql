-- =====================================================================
-- Ma Com' — v1 (ré-exécutable)
-- La communication du Bistrot : publications (Instagram, TikTok, Facebook, Google), avis clients, idées.
-- Même projet Supabase que la caisse, Brigade et Schedule : même établissement, mêmes comptes
-- (gérant, administrateurs, managers : public.peut_gerer()).
-- Ma Com' ne dépend pas de la caisse : elle marche seule.
-- Photos et vidéos : stockage privé « macom », un dossier par établissement.
-- =====================================================================

-- ------------------------------------------------------------------ Réglages (un par établissement)
create table if not exists public.macom_reglages (
  owner_id uuid primary key default public.mon_etablissement() references auth.users(id) on delete cascade,
  nom_commerce text not null default 'Le Bistrot' check (char_length(nom_commerce) <= 80),
  type_commerce text not null default 'Bistrot' check (char_length(type_commerce) <= 80),
  ville text not null default 'Lyon' check (char_length(ville) <= 80),
  ton text not null default 'Chaleureux, simple et gourmand, avec une pointe d''humour' check (char_length(ton) <= 300),
  a_eviter text not null default '' check (char_length(a_eviter) <= 300),
  publications_semaine int not null default 3 check (publications_semaine between 0 and 21),
  lien_instagram text not null default '' check (char_length(lien_instagram) <= 300),
  lien_tiktok text not null default '' check (char_length(lien_tiktok) <= 300),
  lien_facebook text not null default '' check (char_length(lien_facebook) <= 300),
  lien_google_avis text not null default '' check (char_length(lien_google_avis) <= 500),
  hashtags text not null default '' check (char_length(hashtags) <= 500),
  maj_le timestamptz not null default now()
);

-- ------------------------------------------------------------------ Publications (idée → à valider → validée → publiée)
create table if not exists public.macom_publications (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  titre text not null default '' check (char_length(titre) <= 120),
  texte text not null default '' check (char_length(texte) <= 2200),       -- 2 200 caractères : limite d'Instagram
  reseaux text[] not null default '{instagram}'
    check (reseaux <@ array['instagram','tiktok','facebook','google']::text[]),
  format text not null default 'post' check (format in ('post','story','reel')),
  media_chemin text check (media_chemin is null or char_length(media_chemin) <= 300),
  media_type text check (media_type is null or media_type in ('image','video')),
  prevue_le timestamptz,
  statut text not null default 'idee' check (statut in ('idee','a_valider','validee','publiee')),
  alcool boolean not null default false,          -- parle d'alcool : règles de la loi Évin appliquées
  personnes_accord boolean not null default false, -- personnes reconnaissables : accord obtenu
  source text not null default 'manuel' check (source in ('manuel','agent')),
  publiee_le timestamptz,
  cree_le timestamptz not null default now(),
  cree_par uuid default auth.uid(),
  maj_le timestamptz not null default now(),
  maj_par uuid default auth.uid()
);
create index if not exists macom_publications_date on public.macom_publications (owner_id, prevue_le);
create index if not exists macom_publications_statut on public.macom_publications (owner_id, statut);

-- ------------------------------------------------------------------ Avis clients (recopiés de Google, TripAdvisor…, réponse préparée)
create table if not exists public.macom_avis (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  plateforme text not null default 'google' check (plateforme in ('google','tripadvisor','thefork','facebook','autre')),
  auteur text not null default '' check (char_length(auteur) <= 80),       -- prénom ou pseudo public, rien de plus
  note int check (note between 1 and 5),
  texte text not null default '' check (char_length(texte) <= 5000),
  reponse text not null default '' check (char_length(reponse) <= 4000),
  statut text not null default 'a_repondre' check (statut in ('a_repondre','repondu')),
  recu_le date not null default current_date,
  repondu_le timestamptz,
  cree_le timestamptz not null default now(),
  cree_par uuid default auth.uid()
);
create index if not exists macom_avis_statut on public.macom_avis (owner_id, statut, recu_le desc);

-- ------------------------------------------------------------------ Mise à jour automatique des dates
create or replace function public.macom_maj() returns trigger language plpgsql as $$
begin
  new.maj_le := now();
  if tg_table_name = 'macom_publications' then
    new.maj_par := auth.uid();
    if new.statut = 'publiee' and (old.statut is distinct from 'publiee') then new.publiee_le := now(); end if;
    if new.statut <> 'publiee' then new.publiee_le := null; end if;
  end if;
  return new;
end $$;
drop trigger if exists macom_publications_maj on public.macom_publications;
create trigger macom_publications_maj before update on public.macom_publications for each row execute function public.macom_maj();
drop trigger if exists macom_reglages_maj on public.macom_reglages;
create trigger macom_reglages_maj before update on public.macom_reglages for each row execute function public.macom_maj();

create or replace function public.macom_avis_maj() returns trigger language plpgsql as $$
begin
  if new.statut = 'repondu' and (tg_op = 'INSERT' or old.statut is distinct from 'repondu') then new.repondu_le := now(); end if;
  if new.statut <> 'repondu' then new.repondu_le := null; end if;
  return new;
end $$;
drop trigger if exists macom_avis_maj on public.macom_avis;
create trigger macom_avis_maj before insert or update on public.macom_avis for each row execute function public.macom_avis_maj();

-- ------------------------------------------------------------------ Accès : gérant et responsables de l'établissement
alter table public.macom_reglages enable row level security;
alter table public.macom_publications enable row level security;
alter table public.macom_avis enable row level security;
revoke all on public.macom_reglages, public.macom_publications, public.macom_avis from anon;
grant select, insert, update, delete on public.macom_reglages, public.macom_publications, public.macom_avis to authenticated;

drop policy if exists macom_reglages_gerant on public.macom_reglages;
create policy macom_reglages_gerant on public.macom_reglages for all to authenticated
  using (owner_id = public.mon_etablissement() and public.peut_gerer())
  with check (owner_id = public.mon_etablissement() and public.peut_gerer());
drop policy if exists macom_publications_gerant on public.macom_publications;
create policy macom_publications_gerant on public.macom_publications for all to authenticated
  using (owner_id = public.mon_etablissement() and public.peut_gerer())
  with check (owner_id = public.mon_etablissement() and public.peut_gerer());
drop policy if exists macom_avis_gerant on public.macom_avis;
create policy macom_avis_gerant on public.macom_avis for all to authenticated
  using (owner_id = public.mon_etablissement() and public.peut_gerer())
  with check (owner_id = public.mon_etablissement() and public.peut_gerer());

-- ------------------------------------------------------------------ Qui suis-je pour Ma Com' (crée les réglages au premier passage)
create or replace function public.macom_moi() returns json
language plpgsql security definer set search_path = public as $$
declare e record; o uuid := public.mon_etablissement();
begin
  if o is null or not public.peut_gerer() then raise exception 'Ma Com'' est réservée au gérant et aux responsables.'; end if;
  insert into macom_reglages (owner_id) values (o) on conflict (owner_id) do nothing;
  select first_name, last_name into e from employees where id = public.mon_employe_id();
  return json_build_object('etablissement', o, 'niveau', public.mon_niveau(),
    'nom', coalesce(nullif(trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')), ''), 'Gérant'));
end $$;
revoke all on function public.macom_moi() from public, anon;
grant execute on function public.macom_moi() to authenticated;

-- ------------------------------------------------------------------ Photos et vidéos : stockage privé, un dossier par établissement
-- 50 Mo par fichier (limite du plan gratuit de Supabase). Les photos sont réduites dans l'appli avant l'envoi.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('macom', 'macom', false, 52428800, array['image/jpeg','image/png','image/webp','video/mp4','video/quicktime','video/webm'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists macom_medias_lire on storage.objects;
create policy macom_medias_lire on storage.objects for select to authenticated
  using (bucket_id = 'macom' and (storage.foldername(name))[1] = public.mon_etablissement()::text and public.peut_gerer());
drop policy if exists macom_medias_ajouter on storage.objects;
create policy macom_medias_ajouter on storage.objects for insert to authenticated
  with check (bucket_id = 'macom' and (storage.foldername(name))[1] = public.mon_etablissement()::text and public.peut_gerer());
drop policy if exists macom_medias_supprimer on storage.objects;
create policy macom_medias_supprimer on storage.objects for delete to authenticated
  using (bucket_id = 'macom' and (storage.foldername(name))[1] = public.mon_etablissement()::text and public.peut_gerer());

select 'Ma Com'' installée' as resultat;
