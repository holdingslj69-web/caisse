-- =====================================================================
-- Le Bistrot — HYGIÈNE v6 : une seule livraison pour Hygiène, Brigade et Documents
-- À exécuter après hygiene_v5.sql (et brigade_v1.sql), ré-exécutable. Aucune donnée n'est effacée.
--  1. L'équipe photographie le bon et les étiquettes, note les températures : c'est gardé tout de suite (hyg_livraisons).
--  2. L'assistant lit les photos ; quelqu'un vérifie : les produits entrent au registre, le bon entre dans Brigade.
-- =====================================================================
-- Une seule fois : Verbatim et « Formules et happy hour » masqués (décision de Yannis, 24/12/2026 ; rien n'est effacé, ça se remet
-- dans Espace gérant › Applis affichées)
do $$ begin
  if to_regclass('public.hyg_livraisons') is null and to_regclass('public.applis_affichage') is not null then
    insert into public.applis_affichage (owner_id, masquees)
      select distinct owner_id, array['offres', 'verbatim'] from public.hyg_equipements
    on conflict (owner_id) do update set maj_le = now(),
      masquees = (select array_agg(distinct x order by x) from unnest(applis_affichage.masquees || array['offres', 'verbatim']) x);
  end if;
end $$;

create table if not exists public.hyg_livraisons (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  fournisseur text not null default '' check (char_length(fournisseur) <= 120),
  bon text[] not null default '{}',
  photos text[] not null,
  temperatures jsonb not null default '{}'::jsonb check (pg_column_size(temperatures) < 1000),
  statut text not null default 'a_verifier' check (statut in ('a_verifier', 'faite')),
  numero text not null default '' check (char_length(numero) <= 80),
  bon_brigade text,                                  -- identifiant du bon dans Brigade
  bon_range boolean not null default false,          -- bon rangé dans Documents
  recu_le timestamptz not null default now(),
  par uuid default auth.uid(),
  par_nom text,
  faite_le timestamptz,
  faite_par_nom text
);
create index if not exists hyg_livraisons_date on public.hyg_livraisons (owner_id, recu_le desc);
alter table public.hyg_lots add column if not exists livraison_id uuid references public.hyg_livraisons(id);

create or replace function public.hyg_livraison_avant() returns trigger
language plpgsql security definer set search_path = public as $$
declare k text; v numeric;
begin
  new.owner_id := public.mon_etablissement(); new.par := auth.uid(); new.par_nom := public.hyg_nom_moi(); new.recu_le := now();
  new.statut := 'a_verifier'; new.bon_brigade := null; new.bon_range := false; new.faite_le := null; new.faite_par_nom := null;
  if cardinality(new.photos) not between 1 and 60 then raise exception 'Prends au moins une étiquette en photo : c''est obligatoire à la réception.'; end if;
  if cardinality(new.bon) > 6 or exists (select 1 from unnest(new.photos || new.bon) x where x is null or x not like new.owner_id::text || '/lots/%' or char_length(x) > 200) then
    raise exception 'Photos non valables.'; end if;
  for k in select jsonb_object_keys(new.temperatures) loop
    if k not in ('poisson', 'viande', 'congele') then raise exception 'Température inconnue.'; end if;
    v := (new.temperatures->>k)::numeric;
    if v not between -40 and 100 then raise exception 'Température impossible.'; end if;
  end loop;
  return new;
end $$;
-- Trop chaud : la non-conformité s'ouvre tout de suite, sans attendre la vérification
create or replace function public.hyg_livraison_apres() returns trigger
language plpgsql security definer set search_path = public as $$
declare t text;
begin
  select string_agg(format('%s à %s °C (%s °C au plus)', x.nom, x.v, x.maxi), ', ') into t from (
    select l.nom, (new.temperatures->>l.k)::numeric v, l.maxi, l.lim from (values
      ('poisson', 'poisson ou viande hachée', 2, 2), ('viande', 'viande, crème ou plat préparé', 4, 4), ('congele', 'surgelés', -18, -15)) l(k, nom, maxi, lim)
    where new.temperatures ? l.k) x where x.v > x.lim;
  if t is not null then
    insert into hyg_non_conformites (owner_id, constat, action_corrective, statut, origine, par, par_nom)
    values (new.owner_id, 'Livraison trop chaude' || case when new.fournisseur <> '' then ' (' || new.fournisseur || ')' else '' end || ' : ' || t, '', 'ouverte', 'reception', new.par, new.par_nom);
  end if;
  return null;
end $$;
revoke all on function public.hyg_livraison_avant() from public, anon, authenticated;
revoke all on function public.hyg_livraison_apres() from public, anon, authenticated;
drop trigger if exists hyg_livraisons_avant on public.hyg_livraisons;
create trigger hyg_livraisons_avant before insert on public.hyg_livraisons for each row execute function public.hyg_livraison_avant();
drop trigger if exists hyg_livraisons_apres on public.hyg_livraisons;
create trigger hyg_livraisons_apres after insert on public.hyg_livraisons for each row execute function public.hyg_livraison_apres();

alter table public.hyg_livraisons enable row level security;
revoke all on public.hyg_livraisons from anon, authenticated;
grant select, insert on public.hyg_livraisons to authenticated;       -- la suite passe par les fonctions ci-dessous
drop policy if exists hyg_livraisons_lire on public.hyg_livraisons;
create policy hyg_livraisons_lire on public.hyg_livraisons for select to authenticated using (owner_id = public.mon_etablissement() and public.acces_appli('hygiene'));
drop policy if exists hyg_livraisons_ajouter on public.hyg_livraisons;
create policy hyg_livraisons_ajouter on public.hyg_livraisons for insert to authenticated with check (owner_id = public.mon_etablissement() and public.acces_appli('hygiene'));

-- Produits reçus : contrôle de la v5, à la date de la livraison
create or replace function public.hyg_lot_v5() returns trigger
language plpgsql security definer set search_path = public as $$
declare m numeric; t text := ''; v hyg_livraisons;
begin
  if new.livraison_id is not null then
    select * into v from hyg_livraisons where id = new.livraison_id and owner_id = new.owner_id;
    if v.id is null then raise exception 'Livraison inconnue.'; end if;
    new.recu_le := v.recu_le; new.par := v.par; new.par_nom := v.par_nom;
  end if;
  if coalesce(cardinality(new.photos), 0) = 0 then raise exception 'Prends le produit et son étiquette en photo : c''est obligatoire à la réception.'; end if;
  if cardinality(new.photos) > 6 or exists (select 1 from unnest(new.photos) x where x is null or x not like new.owner_id::text || '/lots/%' or char_length(x) > 200) then raise exception 'Photos non valables.'; end if;
  m := case new.famille when 'poisson' then 2 when 'hachee' then 2 when 'abats' then 3 when 'plat' then 3 when 'viande' then 4
    when 'cremerie' then 4 when 'autre_frais' then 8 when 'congele' then -15 end;
  new.temp_max := m;
  if m is not null and new.temperature is not null and new.temperature > m then
    t := format('trop chaud : %s °C au lieu de %s °C au plus', new.temperature, case when new.famille = 'congele' then -18 else m end);
  end if;
  if new.dlc is not null and new.dlc < (new.recu_le at time zone 'Europe/Paris')::date then t := concat_ws(' ; ', nullif(t, ''), 'date dépassée à la livraison'); end if;
  if t <> '' then new.conforme := false; new.remarque := left(concat_ws(' — ', t, nullif(new.remarque, '')), 500); end if;
  return new;
end $$;
revoke all on function public.hyg_lot_v5() from public, anon, authenticated;
-- Une non-conformité par livraison, pas une par produit
drop trigger if exists hyg_lots_apres on public.hyg_lots;
create trigger hyg_lots_apres after insert on public.hyg_lots for each row when (new.livraison_id is null) execute function public.hyg_apres_ajout();

-- Vérifiée : les produits entrent au registre, le bon entre dans Brigade (même sans accès à Brigade)
-- p = { fournisseur, numero, date, produits: [{ produit, lot, dlc, famille, photo, refuse }], lignes: [{ p, u, qb, prix }] }
create or replace function public.hyg_livraison_valider(p_id uuid, p jsonb) returns json
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); v hyg_livraisons; x jsonb; f text; fid text; ident text; lignes jsonb; n int := 0; tt numeric; ch text; ko text; qui text := public.hyg_nom_moi();
begin
  if o is null or not public.acces_appli('hygiene') then raise exception 'Hygiène : accès non autorisé pour ce compte.'; end if;
  select * into v from hyg_livraisons where id = p_id and owner_id = o for update;
  if v.id is null then raise exception 'Livraison introuvable.'; end if;
  if v.statut = 'faite' then return json_build_object('deja', true); end if;
  if jsonb_typeof(coalesce(p->'produits', '[]')) <> 'array' or jsonb_array_length(coalesce(p->'produits', '[]')) > 150 then raise exception 'Liste de produits illisible.'; end if;
  f := left(trim(coalesce(p->>'fournisseur', '')), 120);
  for x in select * from jsonb_array_elements(coalesce(p->'produits', '[]')) loop
    ch := x->>'photo';
    if ch is null or not ch = any (v.photos) then raise exception 'Chaque produit doit garder sa photo.'; end if;
    tt := case when x->>'famille' in ('poisson', 'hachee') then v.temperatures->>'poisson' when x->>'famille' = 'congele' then v.temperatures->>'congele'
      when x->>'famille' in ('abats', 'plat', 'viande', 'cremerie', 'autre_frais') then v.temperatures->>'viande' end::numeric;
    insert into hyg_lots (owner_id, livraison_id, produit, fournisseur, numero_lot, dlc, temperature, famille, conforme, remarque, photos)
    values (o, v.id, left(coalesce(nullif(trim(x->>'produit'), ''), 'Produit (voir la photo)'), 120), f, left(trim(coalesce(x->>'lot', '')), 60),
      case when x->>'dlc' ~ '^\d{4}-\d{2}-\d{2}$' then (x->>'dlc')::date end, tt, case when x->>'famille' in ('poisson', 'hachee', 'abats', 'plat', 'viande', 'cremerie', 'autre_frais', 'congele') then x->>'famille' else '' end,
      not coalesce((x->>'refuse')::boolean, false), case when (x->>'refuse')::boolean then 'refusé à la livraison' else '' end, array[ch]);
    n := n + 1;
  end loop;
  -- une photo sans produit reste retrouvable
  insert into hyg_lots (owner_id, livraison_id, produit, fournisseur, photos)
    select o, v.id, 'Produit (voir la photo)', f, array[y] from unnest(v.photos) y where not exists (select 1 from hyg_lots l where l.livraison_id = v.id and y = any (l.photos));
  select string_agg(l.produit || ' (' || l.remarque || ')', ', ') into ko from hyg_lots l where l.livraison_id = v.id and not l.conforme
    and (l.remarque like '%refusé%' or l.remarque like '%date dépassée%' or (l.famille in ('abats', 'plat') and l.temperature between 3.01 and 4));
  if ko is not null then
    insert into hyg_non_conformites (owner_id, constat, action_corrective, statut, origine, par, par_nom)
    values (o, left('Livraison' || case when f <> '' then ' ' || f else '' end || ' : ' || ko, 1000), '', 'ouverte', 'reception', auth.uid(), qui);
  end if;
  -- Bon de livraison dans Brigade : même forme que « Contrôle du bon de livraison »
  select coalesce(jsonb_agg(jsonb_build_object('p', left(trim(z->>'p'), 120), 'u', z->>'u', 'qb', (z->>'qb')::numeric, 'prix', case when (z->>'prix')::numeric > 0 then (z->>'prix')::numeric end)), '[]') into lignes
    from jsonb_array_elements(case when jsonb_typeof(p->'lignes') = 'array' then p->'lignes' else '[]' end) z
    where trim(coalesce(z->>'p', '')) <> '' and z->>'u' in ('kg', 'L', 'pièce') and jsonb_typeof(z->'qb') = 'number' and (z->>'qb')::numeric > 0 and coalesce(jsonb_typeof(z->'prix'), 'null') in ('number', 'null');
  if to_regclass('public.brigade_docs') is not null and f <> '' and jsonb_array_length(lignes) between 1 and 300 then
    select d.id into fid from brigade_docs d where d.owner_id = o and d.col = 'fournisseurs' and lower(trim(d.data->>'nom')) = lower(f) order by d.maj_le limit 1;
    if fid is null then
      fid := left(coalesce(nullif(trim(both '-' from regexp_replace(translate(lower(f), 'àâäéèêëîïôöùûüç', 'aaaeeeeiioouuuc'), '[^a-z0-9]+', '-', 'g')), ''), 'fournisseur'), 80) || '--nc';
      insert into brigade_docs (owner_id, col, id, data) values (o, 'fournisseurs', fid, jsonb_build_object('nom', f, 'ville', '', 'type', 'Autre', 'contact', '', 'at', (extract(epoch from now()) * 1000)::bigint)) on conflict do nothing;
    end if;
    ident := 'liv' || replace(v.id::text, '-', '');
    insert into brigade_docs (owner_id, col, id, data) values (o, 'data/users/' || o || '/compta/bls', ident, jsonb_build_object('id', ident, 'f', fid, 'fn', f,
      'd', case when p->>'date' ~ '^\d{4}-\d{2}-\d{2}$' then p->>'date' else to_char(v.recu_le at time zone 'Europe/Paris', 'YYYY-MM-DD') end, 'num', left(trim(coalesce(p->>'numero', '')), 80),
      'lignes', lignes, 'at', (extract(epoch from v.recu_le) * 1000)::bigint, 'src', 'livraison')) on conflict do nothing;
  end if;
  update hyg_livraisons set statut = 'faite', fournisseur = f, numero = left(trim(coalesce(p->>'numero', '')), 80), bon_brigade = ident, faite_le = now(), faite_par_nom = qui where id = v.id;
  return json_build_object('produits', n, 'lignes', jsonb_array_length(lignes), 'brigade', ident is not null, 'ecarts', (select count(*) from hyg_lots where livraison_id = v.id and not conforme));
end $$;
-- Le fichier du bon a été rangé dans Documents (fait par le premier appareil qui a accès à Documents)
create or replace function public.hyg_livraison_rangee(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.acces_appli('documents') then raise exception 'Documents : accès réservé.'; end if;
  update hyg_livraisons set bon_range = true where id = p_id and owner_id = public.mon_etablissement();
end $$;
revoke all on function public.hyg_livraison_valider(uuid, jsonb), public.hyg_livraison_rangee(uuid) from public, anon;
grant execute on function public.hyg_livraison_valider(uuid, jsonb), public.hyg_livraison_rangee(uuid) to authenticated;

select 'Hygiène v6 installée : une seule livraison' as resultat;
