-- ======================================================================
-- Le Bistrot — APPLIS AFFICHÉES v1 (ré-exécutable)
-- Le gérant choisit les applis montrées sur l'accueil et dans le menu du logo (cases à cocher, Espace gérant › Applis affichées).
-- Masquer une appli ne retire AUCUN accès : elle reste ouverte à son adresse et par « Afficher les applis masquées ».
-- ======================================================================
create table if not exists public.applis_affichage (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  masquees text[] not null default '{}' check (cardinality(masquees) <= 40),
  maj_le timestamptz not null default now()
);
alter table public.applis_affichage enable row level security;
revoke all on public.applis_affichage from anon, authenticated;

-- Toute l'équipe de l'établissement lit la liste (pour son accueil et son menu)
create or replace function public.applis_masquees() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce((select masquees from applis_affichage where owner_id = public.mon_etablissement()), '{}');
$$;
-- Seuls le gérant et les administrateurs la changent ; l'espace gérant ne peut pas être masqué
create or replace function public.applis_masquer(p_masquees text[]) returns text[]
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); l text[];
begin
  if o is null or not public.est_admin() then raise exception 'Réservé au gérant et aux administrateurs.'; end if;
  l := coalesce((select array_agg(distinct x order by x) from unnest(coalesce(p_masquees, '{}')) x where x ~ '^[a-z]{2,20}$' and x not in ('gestion', 'accueil')), '{}');
  insert into applis_affichage (owner_id, masquees, maj_le) values (o, l, now())
  on conflict (owner_id) do update set masquees = excluded.masquees, maj_le = now();
  return l;
end $$;
revoke all on function public.applis_masquees(), public.applis_masquer(text[]) from public, anon;
grant execute on function public.applis_masquees(), public.applis_masquer(text[]) to authenticated;

select 'Applis affichées v1 installé' as resultat;
