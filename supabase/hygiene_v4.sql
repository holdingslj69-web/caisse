-- =====================================================================
-- Le Bistrot — HYGIÈNE v4 : étiquettes de date limite (préparation, produit entamé, décongelé, congelé)
-- À exécuter après hygiene_v3.sql, ré-exécutable. Rien n'est effacé : les étiquettes déjà faites restent telles quelles.
--  • Une étiquette dit aussi à quelle température garder le produit, sa date d'origine et ses allergènes.
--  • Produit entamé ou décongelé : la nouvelle date ne dépasse jamais celle de l'emballage.
--  • « Utilisé » ou « Jeté » se note une fois (hyg_sorties), sans jamais modifier l'étiquette.
-- =====================================================================
alter table public.hyg_etiquettes add column if not exists genre text not null default 'preparation';
alter table public.hyg_etiquettes add column if not exists conservation text not null default '';
alter table public.hyg_etiquettes add column if not exists dlc_origine date;
alter table public.hyg_etiquettes add column if not exists allergenes text not null default '';
alter table public.hyg_etiquettes add column if not exists exemplaires int not null default 1;
alter table public.hyg_etiquettes drop constraint if exists hyg_etiquettes_v4;
alter table public.hyg_etiquettes add constraint hyg_etiquettes_v4 check (
  genre in ('preparation', 'entame', 'decongele', 'congele') and char_length(conservation) <= 40
  and char_length(allergenes) <= 300 and exemplaires between 1 and 50);

create or replace function public.hyg_etiquette_v4() returns trigger
language plpgsql security definer set search_path = public as $$
declare d date := (new.dlc at time zone 'Europe/Paris')::date;
begin
  if new.lot_id is not null and new.dlc_origine is null then
    select l.dlc into new.dlc_origine from hyg_lots l where l.id = new.lot_id and l.owner_id = public.mon_etablissement();
  end if;
  if new.genre in ('entame', 'decongele') and new.dlc_origine is not null and d > new.dlc_origine then
    raise exception 'La date ne peut pas dépasser celle de l''emballage (%).', to_char(new.dlc_origine, 'DD/MM/YYYY');
  end if;
  return new;
end $$;
revoke all on function public.hyg_etiquette_v4() from public, anon, authenticated;
drop trigger if exists hyg_etiquettes_bv4 on public.hyg_etiquettes;   -- après hyg_etiquettes_avant (ordre alphabétique)
create trigger hyg_etiquettes_bv4 before insert on public.hyg_etiquettes for each row execute function public.hyg_etiquette_v4();

-- ------------------------------------------------------------------ Ce que le produit est devenu
create table if not exists public.hyg_sorties (
  etiquette_id uuid primary key references public.hyg_etiquettes(id),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  motif text not null check (motif in ('utilise', 'jete')),
  sorti_le timestamptz not null default now(),
  par uuid default auth.uid(),
  par_nom text
);
create index if not exists hyg_sorties_date on public.hyg_sorties (owner_id, sorti_le desc);
create or replace function public.hyg_sortie_avant() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.owner_id := public.mon_etablissement(); new.par := auth.uid(); new.par_nom := public.hyg_nom_moi(); new.sorti_le := now();
  if not exists (select 1 from hyg_etiquettes where id = new.etiquette_id and owner_id = new.owner_id) then raise exception 'Étiquette inconnue.'; end if;
  return new;
end $$;
revoke all on function public.hyg_sortie_avant() from public, anon, authenticated;
drop trigger if exists hyg_sorties_avant on public.hyg_sorties;
create trigger hyg_sorties_avant before insert on public.hyg_sorties for each row execute function public.hyg_sortie_avant();
drop trigger if exists hyg_sorties_fige on public.hyg_sorties;
create trigger hyg_sorties_fige before update or delete on public.hyg_sorties for each row execute function public.hyg_refus();
alter table public.hyg_sorties enable row level security;
revoke all on public.hyg_sorties from anon, authenticated;
grant select, insert on public.hyg_sorties to authenticated;
drop policy if exists hyg_sorties_lire on public.hyg_sorties;
create policy hyg_sorties_lire on public.hyg_sorties for select to authenticated using (owner_id = public.mon_etablissement() and public.acces_appli('hygiene'));
drop policy if exists hyg_sorties_ajouter on public.hyg_sorties;
create policy hyg_sorties_ajouter on public.hyg_sorties for insert to authenticated with check (owner_id = public.mon_etablissement() and public.acces_appli('hygiene'));

select 'Hygiène v4 installée : étiquettes de date limite' as resultat;
