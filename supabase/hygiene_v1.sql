-- =====================================================================
-- Hygiène (HACCP) — v1 (ré-exécutable)
-- À exécuter APRÈS supabase/acces_v1.sql (mis à jour : il connaît l'appli « hygiene »).
-- Relevés de température, plan de nettoyage, réception des produits (lots, DLC), étiquettes DLC
-- des préparations maison, non-conformités et actions correctives, registre pour le contrôle sanitaire.
-- Même projet Supabase que la caisse, Brigade et Schedule : même établissement, mêmes comptes.
-- Ne dépend pas de la caisse.
-- Accès : case « Hygiène » de l'Espace gérant › Accès de l'équipe (par défaut : toute l'équipe).
--   Remplir le registre : toute personne qui a l'accès.
--   Régler les frigos et le plan de nettoyage : gérant, administrateurs et managers (en plus de l'accès).
-- Les enregistrements du registre ne se modifient pas et ne se suppriment pas (traçabilité) :
-- une erreur se corrige par une non-conformité ou un nouveau relevé.
-- =====================================================================

-- ------------------------------------------------------------------ Qui écrit (nom gardé dans le registre)
create or replace function public.hyg_nom_moi() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select nullif(trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')), '')
                   from employees e where e.id = public.mon_employe_id()), 'Gérant');
$$;
revoke all on function public.hyg_nom_moi() from public, anon;

create or replace function public.hyg_jour() returns date
language sql stable as $$ select (now() at time zone 'Europe/Paris')::date $$;

-- ------------------------------------------------------------------ Réglages : frigos, congélateurs, vitrines…
create table if not exists public.hyg_equipements (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  nom text not null check (char_length(nom) between 1 and 80),
  min_c numeric(4,1) not null,
  max_c numeric(4,1) not null,
  ordre int not null default 0,
  actif boolean not null default true,
  cree_le timestamptz not null default now(),
  check (min_c < max_c)
);

-- ------------------------------------------------------------------ Réglages : plan de nettoyage
create table if not exists public.hyg_taches (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  libelle text not null check (char_length(libelle) between 1 and 120),
  zone text not null default 'Cuisine' check (char_length(zone) <= 60),
  frequence text not null default 'quotidienne' check (frequence in ('quotidienne', 'hebdomadaire', 'mensuelle')),
  ordre int not null default 0,
  actif boolean not null default true,
  cree_le timestamptz not null default now()
);

-- ------------------------------------------------------------------ Registre : relevés de température
create table if not exists public.hyg_releves (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  equipement_id uuid not null references public.hyg_equipements(id),
  equipement_nom text,                      -- recopiés au moment du relevé : le registre reste juste si le frigo est renommé
  min_c numeric(4,1), max_c numeric(4,1),
  valeur numeric(4,1) not null check (valeur between -40 and 100),
  conforme boolean,
  action text not null default '' check (char_length(action) <= 500),   -- action immédiate si hors plage
  cree_le timestamptz not null default now(),
  par uuid default auth.uid(),
  par_nom text
);
create index if not exists hyg_releves_date on public.hyg_releves (owner_id, cree_le desc);

-- ------------------------------------------------------------------ Registre : nettoyages faits
create table if not exists public.hyg_nettoyages (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  tache_id uuid not null references public.hyg_taches(id),
  tache_libelle text,
  jour date not null default public.hyg_jour(),
  cree_le timestamptz not null default now(),
  par uuid default auth.uid(),
  par_nom text,
  unique (owner_id, tache_id, jour)
);
create index if not exists hyg_nettoyages_jour on public.hyg_nettoyages (owner_id, jour desc);

-- ------------------------------------------------------------------ Registre : réception des produits (traçabilité)
create table if not exists public.hyg_lots (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  produit text not null check (char_length(produit) between 1 and 120),
  fournisseur text not null default '' check (char_length(fournisseur) <= 120),
  numero_lot text not null default '' check (char_length(numero_lot) <= 60),
  dlc date,
  temperature numeric(4,1) check (temperature is null or temperature between -40 and 100),
  conforme boolean not null default true,
  remarque text not null default '' check (char_length(remarque) <= 500),
  recu_le timestamptz not null default now(),
  par uuid default auth.uid(),
  par_nom text
);
create index if not exists hyg_lots_date on public.hyg_lots (owner_id, recu_le desc);

-- ------------------------------------------------------------------ Registre : étiquettes DLC des préparations maison
create table if not exists public.hyg_etiquettes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  produit text not null check (char_length(produit) between 1 and 120),
  prepare_le timestamptz not null default now(),
  dlc timestamptz not null,
  lot_id uuid references public.hyg_lots(id),
  par uuid default auth.uid(),
  par_nom text,
  check (dlc > prepare_le)
);
create index if not exists hyg_etiquettes_date on public.hyg_etiquettes (owner_id, prepare_le desc);

-- ------------------------------------------------------------------ Non-conformités et actions correctives
create table if not exists public.hyg_non_conformites (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  constat text not null check (char_length(constat) between 1 and 1000),
  action_corrective text not null default '' check (char_length(action_corrective) <= 1000),
  statut text not null default 'ouverte' check (statut in ('ouverte', 'traitee')),
  origine text not null default 'manuel' check (origine in ('manuel', 'temperature', 'reception', 'rappel')),
  cree_le timestamptz not null default now(),
  par uuid default auth.uid(),
  par_nom text,
  traitee_le timestamptz,
  traitee_par_nom text
);
create index if not exists hyg_nc_statut on public.hyg_non_conformites (owner_id, statut, cree_le desc);

-- ------------------------------------------------------------------ Remplissage automatique (qui, quand, conformité)
create or replace function public.hyg_avant_ajout() returns trigger
language plpgsql security definer set search_path = public as $$
declare q hyg_equipements; t hyg_taches;
begin
  new.owner_id := public.mon_etablissement();
  new.par := auth.uid();
  new.par_nom := public.hyg_nom_moi();
  if tg_table_name = 'hyg_releves' then
    select * into q from hyg_equipements where id = new.equipement_id and owner_id = new.owner_id;
    if q.id is null then raise exception 'Équipement inconnu.'; end if;
    new.equipement_nom := q.nom; new.min_c := q.min_c; new.max_c := q.max_c;
    new.conforme := new.valeur between q.min_c and q.max_c;
    new.cree_le := now();                                   -- pas de relevé antidaté
  elsif tg_table_name = 'hyg_nettoyages' then
    select * into t from hyg_taches where id = new.tache_id and owner_id = new.owner_id;
    if t.id is null then raise exception 'Tâche inconnue.'; end if;
    new.tache_libelle := t.libelle; new.jour := public.hyg_jour(); new.cree_le := now();
  elsif tg_table_name = 'hyg_lots' then
    new.recu_le := now();
  elsif tg_table_name = 'hyg_etiquettes' then
    new.prepare_le := now();
    if new.lot_id is not null and not exists (select 1 from hyg_lots where id = new.lot_id and owner_id = new.owner_id) then
      raise exception 'Lot inconnu.'; end if;
  elsif tg_table_name = 'hyg_non_conformites' then
    new.cree_le := now(); new.traitee_le := null; new.traitee_par_nom := null;
    if new.statut = 'traitee' then new.traitee_le := now(); new.traitee_par_nom := new.par_nom; end if;
  end if;
  return new;
end $$;

-- Un relevé hors plage ou une réception non conforme ouvre une non-conformité (traitée si l'action est déjà notée)
create or replace function public.hyg_apres_ajout() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'hyg_releves' and not new.conforme then
    insert into hyg_non_conformites (owner_id, constat, action_corrective, statut, origine, par, par_nom, traitee_le, traitee_par_nom)
    values (new.owner_id,
      format('%s à %s °C (attendu entre %s et %s °C)', new.equipement_nom, new.valeur, new.min_c, new.max_c),
      new.action, case when new.action <> '' then 'traitee' else 'ouverte' end, 'temperature', new.par, new.par_nom,
      case when new.action <> '' then now() end, case when new.action <> '' then new.par_nom end);
  elsif tg_table_name = 'hyg_lots' and not new.conforme then
    insert into hyg_non_conformites (owner_id, constat, action_corrective, statut, origine, par, par_nom)
    values (new.owner_id,
      format('Réception non conforme : %s%s%s', new.produit, case when new.fournisseur <> '' then ' (' || new.fournisseur || ')' else '' end,
             case when new.remarque <> '' then ' — ' || new.remarque else '' end),
      '', 'ouverte', 'reception', new.par, new.par_nom);
  end if;
  return null;
end $$;

-- Le registre ne se modifie pas et ne se supprime pas
create or replace function public.hyg_refus() returns trigger language plpgsql as $$
begin raise exception 'Le registre d''hygiène ne se modifie pas : note une non-conformité ou un nouveau relevé.'; end $$;

-- Une non-conformité : seuls l'action corrective et le statut changent
create or replace function public.hyg_nc_maj() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.id := old.id; new.owner_id := old.owner_id; new.constat := old.constat; new.origine := old.origine;
  new.cree_le := old.cree_le; new.par := old.par; new.par_nom := old.par_nom;
  if old.statut = 'traitee' and new.statut = 'ouverte' then raise exception 'Une non-conformité traitée ne se rouvre pas : crée-en une nouvelle.'; end if;
  if new.statut = 'traitee' and trim(new.action_corrective) = '' then raise exception 'Note l''action corrective avant de clôturer.'; end if;
  if new.statut = 'traitee' and old.statut = 'ouverte' then new.traitee_le := now(); new.traitee_par_nom := public.hyg_nom_moi();
  else new.traitee_le := old.traitee_le; new.traitee_par_nom := old.traitee_par_nom; end if;
  return new;
end $$;

do $$ declare t text; begin
  foreach t in array array['hyg_releves', 'hyg_nettoyages', 'hyg_lots', 'hyg_etiquettes', 'hyg_non_conformites'] loop
    execute format('drop trigger if exists %I_avant on public.%I', t, t);
    execute format('create trigger %I_avant before insert on public.%I for each row execute function public.hyg_avant_ajout()', t, t);
  end loop;
  foreach t in array array['hyg_releves', 'hyg_lots'] loop
    execute format('drop trigger if exists %I_apres on public.%I', t, t);
    execute format('create trigger %I_apres after insert on public.%I for each row execute function public.hyg_apres_ajout()', t, t);
  end loop;
  foreach t in array array['hyg_releves', 'hyg_nettoyages', 'hyg_lots', 'hyg_etiquettes'] loop
    execute format('drop trigger if exists %I_fige on public.%I', t, t);
    execute format('create trigger %I_fige before update or delete on public.%I for each row execute function public.hyg_refus()', t, t);
  end loop;
end $$;
drop trigger if exists hyg_non_conformites_maj on public.hyg_non_conformites;
create trigger hyg_non_conformites_maj before update on public.hyg_non_conformites for each row execute function public.hyg_nc_maj();
drop trigger if exists hyg_non_conformites_fige on public.hyg_non_conformites;
create trigger hyg_non_conformites_fige before delete on public.hyg_non_conformites for each row execute function public.hyg_refus();

-- ------------------------------------------------------------------ Accès (contrôlé dans la base)
do $$ declare t text; begin
  foreach t in array array['hyg_equipements', 'hyg_taches', 'hyg_releves', 'hyg_nettoyages', 'hyg_lots', 'hyg_etiquettes', 'hyg_non_conformites'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('drop policy if exists %I_lire on public.%I', t, t);
    execute format('create policy %I_lire on public.%I for select to authenticated using (owner_id = public.mon_etablissement() and public.acces_appli(''hygiene''))', t, t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
  -- Registre : ajout par toute personne autorisée
  foreach t in array array['hyg_releves', 'hyg_nettoyages', 'hyg_lots', 'hyg_etiquettes', 'hyg_non_conformites'] loop
    execute format('drop policy if exists %I_ajouter on public.%I', t, t);
    execute format('create policy %I_ajouter on public.%I for insert to authenticated with check (owner_id = public.mon_etablissement() and public.acces_appli(''hygiene''))', t, t);
    execute format('grant insert on public.%I to authenticated', t);
  end loop;
  -- Réglages : responsables autorisés seulement (on désactive, on ne supprime pas : le registre s'y réfère)
  foreach t in array array['hyg_equipements', 'hyg_taches'] loop
    execute format('drop policy if exists %I_regler on public.%I', t, t);
    execute format('drop policy if exists %I_modifier on public.%I', t, t);
    execute format('create policy %I_regler on public.%I for insert to authenticated with check (owner_id = public.mon_etablissement() and public.acces_appli(''hygiene'') and public.peut_gerer())', t, t);
    execute format('create policy %I_modifier on public.%I for update to authenticated using (owner_id = public.mon_etablissement() and public.acces_appli(''hygiene'') and public.peut_gerer()) with check (owner_id = public.mon_etablissement())', t, t);
    execute format('grant insert, update on public.%I to authenticated', t);
  end loop;
end $$;
drop policy if exists hyg_non_conformites_traiter on public.hyg_non_conformites;
create policy hyg_non_conformites_traiter on public.hyg_non_conformites for update to authenticated
  using (owner_id = public.mon_etablissement() and public.acces_appli('hygiene'))
  with check (owner_id = public.mon_etablissement());
grant update (action_corrective, statut) on public.hyg_non_conformites to authenticated;

-- ------------------------------------------------------------------ Qui suis-je pour Hygiène (prépare les réglages au premier passage)
create or replace function public.hyg_moi() returns json
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement();
begin
  if o is null or not public.acces_appli('hygiene') then raise exception 'Hygiène : accès non autorisé pour ce compte.'; end if;
  if not exists (select 1 from hyg_equipements where owner_id = o) then
    insert into hyg_equipements (owner_id, nom, min_c, max_c, ordre) values
      (o, 'Chambre froide positive', 0, 4, 1), (o, 'Frigo du passe', 0, 4, 2),
      (o, 'Frigo du bar', 0, 6, 3), (o, 'Congélateur', -25, -18, 4);
  end if;
  if not exists (select 1 from hyg_taches where owner_id = o) then
    insert into hyg_taches (owner_id, libelle, zone, frequence, ordre) values
      (o, 'Plans de travail et planches', 'Cuisine', 'quotidienne', 1),
      (o, 'Trancheuse', 'Cuisine', 'quotidienne', 2),
      (o, 'Sols de la cuisine', 'Cuisine', 'quotidienne', 3),
      (o, 'Poignées de portes et de frigos', 'Cuisine', 'quotidienne', 4),
      (o, 'Vidage des poubelles et bacs', 'Cuisine', 'quotidienne', 5),
      (o, 'Comptoir et tireuse', 'Bar', 'quotidienne', 6),
      (o, 'Toilettes', 'Salle', 'quotidienne', 7),
      (o, 'Hotte (filtres)', 'Cuisine', 'hebdomadaire', 8),
      (o, 'Intérieur des frigos', 'Cuisine', 'hebdomadaire', 9),
      (o, 'Chambre froide (murs, étagères)', 'Cuisine', 'mensuelle', 10);
  end if;
  return json_build_object('etablissement', o, 'niveau', public.mon_niveau(), 'nom', public.hyg_nom_moi(),
    'regler', public.peut_gerer(), 'jour', public.hyg_jour());
end $$;
revoke all on function public.hyg_moi() from public, anon;
grant execute on function public.hyg_moi() to authenticated;
