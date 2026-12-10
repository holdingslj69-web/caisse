-- =====================================================================
-- Ma Com' — v2 : la photothèque (ré-exécutable, après macom_v1.sql)
-- Un shooting, une jolie photo prise par un cuisinier… : on dépose, on réutilise plus tard.
-- Peuvent déposer : le gérant et les responsables (peut_gerer), et les salariés que le gérant autorise.
-- Un salarié autorisé voit et supprime seulement ses propres dépôts ; il n'a accès à rien d'autre dans Ma Com'.
-- Droits : à chaque dépôt, l'auteur autorise l'utilisation de ses photos sur les réseaux du commerce
-- (droit d'auteur), et confirme l'accord des personnes reconnaissables (droit à l'image).
-- =====================================================================

-- ------------------------------------------------------------------ Salariés autorisés à déposer
create table if not exists public.macom_deposants (
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  ajoute_le timestamptz not null default now(),
  primary key (owner_id, employee_id)
);
alter table public.macom_deposants enable row level security;
revoke all on public.macom_deposants from anon, authenticated;   -- uniquement par les fonctions ci-dessous

-- La personne connectée peut-elle déposer des photos ?
create or replace function public.macom_peut_deposer() returns boolean
language sql stable security definer set search_path = public as $$
  select public.peut_gerer() or exists (
    select 1 from macom_deposants d join employees e on e.id = d.employee_id
    where d.owner_id = public.mon_etablissement() and e.user_id = auth.uid() and e.active and e.owner_id = d.owner_id);
$$;
revoke all on function public.macom_peut_deposer() from public, anon;
grant execute on function public.macom_peut_deposer() to authenticated;

-- ------------------------------------------------------------------ La photothèque
create table if not exists public.macom_medias (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  chemin text not null unique check (char_length(chemin) <= 300),
  type text not null check (type in ('image','video')),
  note text not null default '' check (char_length(note) <= 300),            -- ex. « shooting de décembre », « croque truffe »
  depose_par uuid default auth.uid(),
  depose_par_nom text not null default '' check (char_length(depose_par_nom) <= 100),
  personnes boolean not null default false,
  personnes_accord boolean not null default false,
  cession_droits boolean not null default false,
  favori boolean not null default false,
  vu boolean not null default false,          -- déjà vue par le gérant (sinon : « nouvelle »)
  cree_le timestamptz not null default now(),
  constraint macom_medias_droits check (cession_droits),
  constraint macom_medias_image check (not personnes or personnes_accord)
);
create index if not exists macom_medias_date on public.macom_medias (owner_id, cree_le desc);

-- Une publication peut venir de la photothèque (la photo de la photothèque n'est jamais supprimée avec la publication)
alter table public.macom_publications add column if not exists media_id uuid references public.macom_medias(id) on delete set null;

-- Qui a déposé : rempli par la base, pas par l'appli
create or replace function public.macom_medias_depot() returns trigger
language plpgsql security definer set search_path = public as $$
declare e record;
begin
  new.depose_par := auth.uid();
  new.owner_id := public.mon_etablissement();
  select first_name, last_name into e from employees where user_id = auth.uid() limit 1;
  new.depose_par_nom := coalesce(nullif(trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')), ''), 'Gérant');
  new.vu := public.peut_gerer();     -- ce que dépose le gérant est déjà « vu »
  new.favori := false;
  return new;
end $$;
drop trigger if exists macom_medias_depot on public.macom_medias;
create trigger macom_medias_depot before insert on public.macom_medias for each row execute function public.macom_medias_depot();

alter table public.macom_medias enable row level security;
revoke all on public.macom_medias from anon;
grant select, insert, update, delete on public.macom_medias to authenticated;

drop policy if exists macom_medias_voir on public.macom_medias;
create policy macom_medias_voir on public.macom_medias for select to authenticated
  using (owner_id = public.mon_etablissement() and (public.peut_gerer() or (depose_par = auth.uid() and public.macom_peut_deposer())));
drop policy if exists macom_medias_deposer on public.macom_medias;
create policy macom_medias_deposer on public.macom_medias for insert to authenticated
  with check (owner_id = public.mon_etablissement() and depose_par = auth.uid() and public.macom_peut_deposer());
drop policy if exists macom_medias_modifier on public.macom_medias;
create policy macom_medias_modifier on public.macom_medias for update to authenticated
  using (owner_id = public.mon_etablissement() and public.peut_gerer())
  with check (owner_id = public.mon_etablissement() and public.peut_gerer());
drop policy if exists macom_medias_retirer on public.macom_medias;
create policy macom_medias_retirer on public.macom_medias for delete to authenticated
  using (owner_id = public.mon_etablissement() and (public.peut_gerer() or (depose_par = auth.uid() and public.macom_peut_deposer())));

-- Fichiers des salariés autorisés : dans <établissement>/depots/<leur identifiant>/ (le gérant voit tout le dossier de l'établissement)
drop policy if exists macom_depots_lire on storage.objects;
create policy macom_depots_lire on storage.objects for select to authenticated
  using (bucket_id = 'macom' and (storage.foldername(name))[1] = public.mon_etablissement()::text
    and (storage.foldername(name))[2] = 'depots' and (storage.foldername(name))[3] = auth.uid()::text and public.macom_peut_deposer());
drop policy if exists macom_depots_ajouter on storage.objects;
create policy macom_depots_ajouter on storage.objects for insert to authenticated
  with check (bucket_id = 'macom' and (storage.foldername(name))[1] = public.mon_etablissement()::text
    and (storage.foldername(name))[2] = 'depots' and (storage.foldername(name))[3] = auth.uid()::text and public.macom_peut_deposer());
drop policy if exists macom_depots_supprimer on storage.objects;
create policy macom_depots_supprimer on storage.objects for delete to authenticated
  using (bucket_id = 'macom' and (storage.foldername(name))[1] = public.mon_etablissement()::text
    and (storage.foldername(name))[2] = 'depots' and (storage.foldername(name))[3] = auth.uid()::text and public.macom_peut_deposer());

-- ------------------------------------------------------------------ Qui suis-je : gestion complète, ou dépôt seulement
create or replace function public.macom_moi() returns json
language plpgsql security definer set search_path = public as $$
declare e record; o uuid := public.mon_etablissement(); r text;
begin
  if o is null then raise exception 'Ma Com'' est réservée à l''équipe du Bistrot.'; end if;
  if public.peut_gerer() then r := 'gestion';
  elsif public.macom_peut_deposer() then r := 'deposant';
  else raise exception 'Pour déposer des photos dans Ma Com'', demande au gérant de t''autoriser.'; end if;
  if r = 'gestion' then insert into macom_reglages (owner_id) values (o) on conflict (owner_id) do nothing; end if;
  select first_name, last_name into e from employees where id = public.mon_employe_id();
  return json_build_object('etablissement', o, 'niveau', public.mon_niveau(), 'role', r, 'uid', auth.uid(),
    'nom', coalesce(nullif(trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')), ''), 'Gérant'));
end $$;
revoke all on function public.macom_moi() from public, anon;
grant execute on function public.macom_moi() to authenticated;

-- ------------------------------------------------------------------ Le gérant choisit qui peut déposer (gérant et administrateurs)
create or replace function public.macom_equipe() returns json
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.est_admin() then raise exception 'Réservé au gérant.'; end if;
  return coalesce((select json_agg(json_build_object(
      'id', e.id, 'nom', trim(e.first_name || ' ' || coalesce(e.last_name, '')), 'niveau', e.access_level,
      'compte', e.user_id is not null,
      'deposant', e.access_level in ('manager', 'admin') or exists (select 1 from macom_deposants d where d.employee_id = e.id and d.owner_id = e.owner_id))
      order by e.first_name)
    from employees e where e.owner_id = public.mon_etablissement() and e.active), '[]'::json);
end $$;

create or replace function public.macom_autoriser_depot(p_employe uuid, p_oui boolean) returns void
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement();
begin
  if not public.est_admin() then raise exception 'Réservé au gérant.'; end if;
  if not exists (select 1 from employees where id = p_employe and owner_id = o) then raise exception 'Salarié introuvable.'; end if;
  if p_oui then insert into macom_deposants (owner_id, employee_id) values (o, p_employe) on conflict do nothing;
  else delete from macom_deposants where owner_id = o and employee_id = p_employe; end if;
end $$;
revoke all on function public.macom_equipe(), public.macom_autoriser_depot(uuid, boolean) from public, anon;
grant execute on function public.macom_equipe(), public.macom_autoriser_depot(uuid, boolean) to authenticated;

select 'Photothèque de Ma Com'' installée' as resultat;
