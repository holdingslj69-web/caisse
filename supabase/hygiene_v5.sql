-- =====================================================================
-- Le Bistrot — HYGIÈNE v5 : plan de maîtrise sanitaire, nuisibles, attestations de formation,
-- photos obligatoires et contrôle des températures à la réception
-- À exécuter après hygiene_v4.sql, ré-exécutable. Aucune donnée n'est effacée.
-- =====================================================================
-- Limites des frigos : une préparation maison se garde à +3 °C au plus (arrêté du 21/12/2009, annexe I).
-- Une seule fois, et seulement pour les deux frigos restés au réglage de départ (0 à 4 °C).
do $$ begin
  if to_regclass('public.hyg_pms') is null then
    update public.hyg_equipements set max_c = 3 where nom in ('Chambre froide positive', 'Frigo du passe') and min_c = 0 and max_c = 4;
  end if;
end $$;

alter table public.hyg_non_conformites drop constraint if exists hyg_non_conformites_origine_check;
alter table public.hyg_non_conformites add constraint hyg_non_conformites_origine_check
  check (origine in ('manuel', 'temperature', 'reception', 'rappel', 'refroidissement', 'remise', 'huile', 'intoxication', 'nuisibles'));

-- ------------------------------------------------------------------ Réception : la température est comparée toute seule
alter table public.hyg_lots add column if not exists famille text not null default '';
alter table public.hyg_lots add column if not exists temp_max numeric(4,1);
alter table public.hyg_lots add column if not exists photos text[] not null default '{}';   -- les réceptions d'avant restent sans photo
create or replace function public.hyg_lot_v5() returns trigger
language plpgsql security definer set search_path = public as $$
declare m numeric; t text := '';
begin
  if coalesce(cardinality(new.photos), 0) = 0 then raise exception 'Prends le produit et son étiquette en photo : c''est obligatoire à la réception.'; end if;
  if cardinality(new.photos) > 6 or exists (select 1 from unnest(new.photos) x where x is null or x not like new.owner_id::text || '/lots/%' or char_length(x) > 200) then raise exception 'Photos non valables.'; end if;
  m := case new.famille when 'poisson' then 2 when 'hachee' then 2 when 'abats' then 3 when 'plat' then 3 when 'viande' then 4
    when 'cremerie' then 4 when 'autre_frais' then 8 when 'congele' then -15 end;
  new.temp_max := m;
  if m is not null and new.temperature is not null and new.temperature > m then
    t := format('trop chaud : %s °C au lieu de %s °C au plus', new.temperature, case when new.famille = 'congele' then -18 else m end);
  end if;
  if new.dlc is not null and new.dlc < public.hyg_jour() then t := concat_ws(' ; ', nullif(t, ''), 'date dépassée à la livraison'); end if;
  if t <> '' then new.conforme := false; new.remarque := left(concat_ws(' — ', t, nullif(new.remarque, '')), 500); end if;
  return new;
end $$;
revoke all on function public.hyg_lot_v5() from public, anon, authenticated;
drop trigger if exists hyg_lots_bv5 on public.hyg_lots;
create trigger hyg_lots_bv5 before insert on public.hyg_lots for each row execute function public.hyg_lot_v5();

-- ------------------------------------------------------------------ Nuisibles : passages, contrôles, traces (registre non modifiable)
create table if not exists public.hyg_nuisibles (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  type text not null check (type in ('passage', 'controle', 'traces')),
  fait_le date not null default public.hyg_jour(),
  especes text not null default '' check (char_length(especes) <= 120),
  prestataire text not null default '' check (char_length(prestataire) <= 120),
  constat text not null default '' check (char_length(constat) <= 1000),
  action text not null default '' check (char_length(action) <= 1000),
  produits text not null default '' check (char_length(produits) <= 300),
  prochain_le date,
  fichier text check (fichier is null or char_length(fichier) <= 200),
  cree_le timestamptz not null default now(),
  par uuid default auth.uid(),
  par_nom text
);
create index if not exists hyg_nuisibles_date on public.hyg_nuisibles (owner_id, fait_le desc);
create or replace function public.hyg_nuisibles_avant() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.owner_id := public.mon_etablissement(); new.par := auth.uid(); new.par_nom := public.hyg_nom_moi(); new.cree_le := now();
  if new.fait_le > public.hyg_jour() then raise exception 'La date ne peut pas être dans le futur.'; end if;
  if new.type = 'traces' and trim(new.constat) = '' and trim(new.especes) = '' then raise exception 'Dis ce que tu as vu.'; end if;
  return new;
end $$;
create or replace function public.hyg_nuisibles_apres() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.type = 'traces' then
    insert into hyg_non_conformites (owner_id, constat, action_corrective, statut, origine, par, par_nom)
    values (new.owner_id, left('Nuisibles : ' || concat_ws(' — ', nullif(new.especes, ''), nullif(new.constat, '')), 1000), new.action, 'ouverte', 'nuisibles', new.par, new.par_nom);
  end if;
  return null;
end $$;
revoke all on function public.hyg_nuisibles_avant() from public, anon, authenticated;
revoke all on function public.hyg_nuisibles_apres() from public, anon, authenticated;
drop trigger if exists hyg_nuisibles_avant on public.hyg_nuisibles;
create trigger hyg_nuisibles_avant before insert on public.hyg_nuisibles for each row execute function public.hyg_nuisibles_avant();
drop trigger if exists hyg_nuisibles_apres on public.hyg_nuisibles;
create trigger hyg_nuisibles_apres after insert on public.hyg_nuisibles for each row execute function public.hyg_nuisibles_apres();
drop trigger if exists hyg_nuisibles_fige on public.hyg_nuisibles;
create trigger hyg_nuisibles_fige before update or delete on public.hyg_nuisibles for each row execute function public.hyg_refus();

-- ------------------------------------------------------------------ Attestations : données personnelles, gérant et responsables seulement, supprimables
create table if not exists public.hyg_formations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  personne text not null check (char_length(personne) between 1 and 120),
  type text not null check (type in ('formation', 'diplome', 'experience', 'interne')),
  intitule text not null default '' check (char_length(intitule) <= 200),
  organisme text not null default '' check (char_length(organisme) <= 160),
  obtenu_le date,
  a_refaire_le date,
  fichier text check (fichier is null or char_length(fichier) <= 200),
  cree_le timestamptz not null default now(),
  par_nom text
);
create or replace function public.hyg_formations_avant() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then new.id := old.id; new.owner_id := old.owner_id; new.cree_le := old.cree_le; new.par_nom := old.par_nom; return new; end if;
  new.owner_id := public.mon_etablissement(); new.cree_le := now(); new.par_nom := public.hyg_nom_moi(); return new;
end $$;
revoke all on function public.hyg_formations_avant() from public, anon, authenticated;
drop trigger if exists hyg_formations_avant on public.hyg_formations;
create trigger hyg_formations_avant before insert or update on public.hyg_formations for each row execute function public.hyg_formations_avant();

-- ------------------------------------------------------------------ Plan de maîtrise sanitaire : brouillon du gérant, versions validées figées
create table if not exists public.hyg_pms (
  owner_id uuid primary key default public.mon_etablissement() references auth.users(id) on delete cascade,
  contenu jsonb not null default '{}'::jsonb check (pg_column_size(contenu) < 100000),
  maj_le timestamptz not null default now(),
  maj_par text
);
create table if not exists public.hyg_pms_versions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  numero int not null default 0,
  contenu jsonb not null check (pg_column_size(contenu) < 200000),
  valide_le timestamptz not null default now(),
  valide_par text,
  unique (owner_id, numero)
);
create or replace function public.hyg_pms_avant() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.owner_id := public.mon_etablissement();
  if tg_table_name = 'hyg_pms' then new.maj_le := now(); new.maj_par := public.hyg_nom_moi();
  else
    perform pg_advisory_xact_lock(hashtext('hyg_pms' || new.owner_id::text));
    new.numero := coalesce((select max(numero) from hyg_pms_versions where owner_id = new.owner_id), 0) + 1;
    new.valide_le := now(); new.valide_par := public.hyg_nom_moi();
  end if;
  return new;
end $$;
revoke all on function public.hyg_pms_avant() from public, anon, authenticated;
drop trigger if exists hyg_pms_avant on public.hyg_pms;
create trigger hyg_pms_avant before insert or update on public.hyg_pms for each row execute function public.hyg_pms_avant();
drop trigger if exists hyg_pms_versions_avant on public.hyg_pms_versions;
create trigger hyg_pms_versions_avant before insert on public.hyg_pms_versions for each row execute function public.hyg_pms_avant();
drop trigger if exists hyg_pms_versions_fige on public.hyg_pms_versions;
create trigger hyg_pms_versions_fige before update or delete on public.hyg_pms_versions for each row execute function public.hyg_refus();

-- ------------------------------------------------------------------ Accès (contrôlé dans la base)
do $$ declare t text; begin
  foreach t in array array['hyg_nuisibles', 'hyg_formations', 'hyg_pms', 'hyg_pms_versions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('drop policy if exists %I_lire on public.%I', t, t);
    execute format('create policy %I_lire on public.%I for select to authenticated using (owner_id = public.mon_etablissement() and public.acces_appli(''hygiene'')%s)', t, t, case when t = 'hyg_formations' then ' and public.peut_gerer()' else '' end);
    execute format('drop policy if exists %I_ajouter on public.%I', t, t);
    execute format('create policy %I_ajouter on public.%I for insert to authenticated with check (owner_id = public.mon_etablissement() and public.acces_appli(''hygiene'')%s)', t, t, case when t <> 'hyg_nuisibles' then ' and public.peut_gerer()' else '' end);
    execute format('grant select, insert on public.%I to authenticated', t);
  end loop;
  foreach t in array array['hyg_formations', 'hyg_pms'] loop
    execute format('drop policy if exists %I_modifier on public.%I', t, t);
    execute format('create policy %I_modifier on public.%I for update to authenticated using (owner_id = public.mon_etablissement() and public.acces_appli(''hygiene'') and public.peut_gerer()) with check (owner_id = public.mon_etablissement())', t, t);
    execute format('grant update on public.%I to authenticated', t);
  end loop;
end $$;
drop policy if exists hyg_formations_supprimer on public.hyg_formations;
create policy hyg_formations_supprimer on public.hyg_formations for delete to authenticated using (owner_id = public.mon_etablissement() and public.acces_appli('hygiene') and public.peut_gerer());
grant delete on public.hyg_formations to authenticated;

-- Fichiers (privés) : <établissement>/personnel/… = attestations (responsables) ; <établissement>/registre/… = rapports de passage,
-- <établissement>/lots/… = photos des produits reçus (jamais supprimés depuis l'appli)
do $$ begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit) values ('hygiene', 'hygiene', false, 10485760)
    on conflict (id) do update set public = false, file_size_limit = 10485760;
    execute 'drop policy if exists hyg_fichiers_lire on storage.objects';
    execute $p$create policy hyg_fichiers_lire on storage.objects for select to authenticated using (bucket_id = 'hygiene' and (storage.foldername(name))[1] = public.mon_etablissement()::text
      and public.acces_appli('hygiene') and ((storage.foldername(name))[2] in ('registre', 'lots') or public.peut_gerer()))$p$;
    execute 'drop policy if exists hyg_fichiers_deposer on storage.objects';
    execute $p$create policy hyg_fichiers_deposer on storage.objects for insert to authenticated with check (bucket_id = 'hygiene' and (storage.foldername(name))[1] = public.mon_etablissement()::text
      and public.acces_appli('hygiene') and ((storage.foldername(name))[2] in ('registre', 'lots') or ((storage.foldername(name))[2] = 'personnel' and public.peut_gerer())))$p$;
    execute 'drop policy if exists hyg_fichiers_supprimer on storage.objects';
    execute $p$create policy hyg_fichiers_supprimer on storage.objects for delete to authenticated using (bucket_id = 'hygiene' and (storage.foldername(name))[1] = public.mon_etablissement()::text
      and (storage.foldername(name))[2] = 'personnel' and public.acces_appli('hygiene') and public.peut_gerer())$p$;
  end if;
end $$;

select 'Hygiène v5 installée : plan sanitaire, nuisibles, attestations, photos de réception' as resultat;
