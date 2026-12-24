-- =====================================================================
-- Hygiène — v3 : refroidissement rapide, remise en température, huiles de friture, suspicion d'intoxication
-- (ré-exécutable, après hygiene_v2.sql)
-- Repères (à adapter dans le plan de maîtrise sanitaire) :
--  - refroidissement rapide : de +63 °C à +10 °C à cœur en moins de 2 heures (arrêté du 21 décembre 2009) ;
--  - remise en température : +63 °C à cœur en moins d'1 heure ;
--  - huile de friture : composés polaires totaux au plus 25 % (décret n° 2008-184), sinon l'huile est changée.
-- Comme le reste du registre : rien ne se modifie ni ne se supprime ; un écart ouvre une non-conformité.
-- =====================================================================

alter table public.hyg_non_conformites drop constraint if exists hyg_non_conformites_origine_check;
alter table public.hyg_non_conformites add constraint hyg_non_conformites_origine_check
  check (origine in ('manuel', 'temperature', 'reception', 'rappel', 'refroidissement', 'remise', 'huile', 'intoxication', 'nuisibles'));

-- ------------------------------------------------------------------ Refroidissement rapide (début puis fin)
create table if not exists public.hyg_refroidissements (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  produit text not null check (char_length(produit) between 1 and 120),
  debut_le timestamptz not null default now(),
  temp_debut numeric(4,1) not null check (temp_debut between -10 and 110),
  fin_le timestamptz,
  temp_fin numeric(4,1) check (temp_fin is null or temp_fin between -30 and 110),
  conforme boolean,
  action text not null default '' check (char_length(action) <= 500),
  par uuid default auth.uid(), par_nom text,
  fin_par_nom text
);
create index if not exists hyg_refroidissements_date on public.hyg_refroidissements (owner_id, debut_le desc);

-- ------------------------------------------------------------------ Remise en température
create table if not exists public.hyg_remises (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  produit text not null check (char_length(produit) between 1 and 120),
  duree_min int not null check (duree_min between 0 and 600),
  temp_atteinte numeric(4,1) not null check (temp_atteinte between -10 and 110),
  conforme boolean,
  action text not null default '' check (char_length(action) <= 500),
  cree_le timestamptz not null default now(),
  par uuid default auth.uid(), par_nom text
);
create index if not exists hyg_remises_date on public.hyg_remises (owner_id, cree_le desc);

-- ------------------------------------------------------------------ Huiles de friture (contrôle ou changement)
create table if not exists public.hyg_huiles (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  friteuse text not null default 'Friteuse' check (char_length(friteuse) between 1 and 60),
  type text not null check (type in ('controle', 'changement')),
  polaires_pct numeric(4,1) check (polaires_pct is null or polaires_pct between 0 and 60),
  conforme boolean,
  action text not null default '' check (char_length(action) <= 500),
  cree_le timestamptz not null default now(),
  par uuid default auth.uid(), par_nom text
);
create index if not exists hyg_huiles_date on public.hyg_huiles (owner_id, cree_le desc);

-- ------------------------------------------------------------------ Remplissage automatique et écarts
create or replace function public.hyg_v3_avant() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.owner_id := public.mon_etablissement();
  new.par := auth.uid(); new.par_nom := public.hyg_nom_moi();
  if tg_table_name = 'hyg_refroidissements' then
    new.debut_le := now(); new.fin_le := null; new.temp_fin := null; new.conforme := null; new.fin_par_nom := null;
  elsif tg_table_name = 'hyg_remises' then
    new.cree_le := now();
    new.conforme := new.temp_atteinte >= 63 and new.duree_min <= 60;
  elsif tg_table_name = 'hyg_huiles' then
    new.cree_le := now();
    if new.type = 'changement' then new.polaires_pct := null; new.conforme := true;
    else
      if new.polaires_pct is null then raise exception 'Indique le pourcentage de composés polaires lu sur le testeur.'; end if;
      new.conforme := new.polaires_pct <= 25;
    end if;
  end if;
  return new;
end $$;

create or replace function public.hyg_v3_apres() returns trigger
language plpgsql security definer set search_path = public as $$
declare c text; o text;
begin
  if tg_table_name = 'hyg_remises' and not new.conforme then
    o := 'remise'; c := format('Remise en température non conforme : %s à %s °C en %s min (attendu 63 °C en 1 h)', new.produit, new.temp_atteinte, new.duree_min);
  elsif tg_table_name = 'hyg_huiles' and not new.conforme then
    o := 'huile'; c := format('Huile trop dégradée (%s) : %s %% de composés polaires (maximum 25 %%)', new.friteuse, new.polaires_pct);
  else return null; end if;
  insert into hyg_non_conformites (owner_id, constat, action_corrective, statut, origine, par, par_nom, traitee_le, traitee_par_nom)
  values (new.owner_id, c, new.action, case when new.action <> '' then 'traitee' else 'ouverte' end, o, new.par, new.par_nom,
          case when new.action <> '' then now() end, case when new.action <> '' then new.par_nom end);
  return null;
end $$;

do $$ declare t text; begin
  foreach t in array array['hyg_refroidissements', 'hyg_remises', 'hyg_huiles'] loop
    execute format('drop trigger if exists %I_avant on public.%I', t, t);
    execute format('create trigger %I_avant before insert on public.%I for each row execute function public.hyg_v3_avant()', t, t);
    execute format('drop trigger if exists %I_fige on public.%I', t, t);
    execute format('create trigger %I_fige before delete on public.%I for each row execute function public.hyg_refus()', t, t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert on public.%I to authenticated', t);
    execute format('drop policy if exists %I_lire on public.%I', t, t);
    execute format('create policy %I_lire on public.%I for select to authenticated using (owner_id = public.mon_etablissement() and public.acces_appli(''hygiene''))', t, t);
    execute format('drop policy if exists %I_ajouter on public.%I', t, t);
    execute format('create policy %I_ajouter on public.%I for insert to authenticated with check (owner_id = public.mon_etablissement() and public.acces_appli(''hygiene''))', t, t);
  end loop;
  foreach t in array array['hyg_remises', 'hyg_huiles'] loop
    execute format('drop trigger if exists %I_apres on public.%I', t, t);
    execute format('create trigger %I_apres after insert on public.%I for each row execute function public.hyg_v3_apres()', t, t);
    execute format('drop trigger if exists %I_modif on public.%I', t, t);
    execute format('create trigger %I_modif before update on public.%I for each row execute function public.hyg_refus()', t, t);
  end loop;
end $$;

-- Refroidissement : seule la fin se note, une fois, par la fonction ci-dessous (la table ne se modifie pas autrement)
create or replace function public.hyg_refroidissement_maj() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('hyg.fin_refroidissement', true), '') <> new.id::text then
    raise exception 'Le registre d''hygiène ne se modifie pas : note une non-conformité ou un nouveau relevé.';
  end if;
  return new;
end $$;
drop trigger if exists hyg_refroidissements_modif on public.hyg_refroidissements;
create trigger hyg_refroidissements_modif before update on public.hyg_refroidissements for each row execute function public.hyg_refroidissement_maj();

create or replace function public.hyg_refroidissement_terminer(p_id uuid, p_temp numeric, p_action text default '') returns json
language plpgsql security definer set search_path = public as $$
declare r hyg_refroidissements; ok boolean; nom text := public.hyg_nom_moi(); a text := trim(coalesce(p_action, ''));
begin
  if not public.acces_appli('hygiene') then raise exception 'Hygiène : accès non autorisé pour ce compte.'; end if;
  select * into r from hyg_refroidissements where id = p_id and owner_id = public.mon_etablissement();
  if r.id is null then raise exception 'Refroidissement introuvable.'; end if;
  if r.fin_le is not null then raise exception 'Ce refroidissement est déjà terminé.'; end if;
  if p_temp is null or p_temp < -30 or p_temp > 110 then raise exception 'Température impossible.'; end if;
  ok := p_temp <= 10 and now() - r.debut_le <= interval '2 hours';
  perform set_config('hyg.fin_refroidissement', r.id::text, true);
  update hyg_refroidissements set fin_le = now(), temp_fin = p_temp, conforme = ok, action = left(a, 500), fin_par_nom = nom where id = r.id;
  perform set_config('hyg.fin_refroidissement', '', true);
  if not ok then
    insert into hyg_non_conformites (owner_id, constat, action_corrective, statut, origine, par, par_nom, traitee_le, traitee_par_nom)
    values (r.owner_id, format('Refroidissement trop lent : %s, %s °C après %s min (attendu 10 °C en 2 h)', r.produit, p_temp,
              round(extract(epoch from now() - r.debut_le) / 60)),
            a, case when a <> '' then 'traitee' else 'ouverte' end, 'refroidissement', auth.uid(), nom,
            case when a <> '' then now() end, case when a <> '' then nom end);
  end if;
  return json_build_object('conforme', ok, 'minutes', round(extract(epoch from now() - r.debut_le) / 60));
end $$;
revoke all on function public.hyg_refroidissement_terminer(uuid, numeric, text) from public, anon;
grant execute on function public.hyg_refroidissement_terminer(uuid, numeric, text) to authenticated;
