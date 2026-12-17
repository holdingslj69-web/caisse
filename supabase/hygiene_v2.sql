-- =====================================================================
-- Hygiène — v2 : sondes de température connectées (ré-exécutable, après hygiene_v1.sql ; si hygiene_v1.sql est relancé, relancer aussi celui-ci)
-- Deux façons de brancher une sonde :
--  1) Sonde Wi-Fi (ou passerelle) : elle envoie sa mesure toute seule à la fonction publique hyg_sonde(clé, valeur).
--     Chaque frigo a sa propre clé secrète (Hygiène › ⚙︎ › le frigo › « Sonde Wi-Fi »).
--     Toutes les mesures sont gardées 120 jours (courbe, min / max) ; le registre reçoit :
--       - un relevé automatique le matin (6 h – 12 h) et un le soir (17 h – minuit), quand la température est bonne ;
--       - un relevé « hors limites » (qui ouvre une non-conformité) si la température reste mauvaise plus de 15 minutes
--         (une porte ouverte un instant ne déclenche rien), au plus un toutes les 3 heures par frigo.
--  2) Sonde Bluetooth : lue par le téléphone ou la tablette au moment du relevé (dans l'appli), puis enregistrée
--     comme un relevé normal, avec la mention « Bluetooth ».
-- =====================================================================

alter table public.hyg_equipements add column if not exists sonde_cle text;
alter table public.hyg_equipements add column if not exists sonde_derniere_valeur numeric(4,1);
alter table public.hyg_equipements add column if not exists sonde_derniere_le timestamptz;
create unique index if not exists hyg_equipements_sonde_cle on public.hyg_equipements (sonde_cle) where sonde_cle is not null;

alter table public.hyg_releves add column if not exists source text not null default 'manuel';
alter table public.hyg_releves drop constraint if exists hyg_releves_source_check;
alter table public.hyg_releves add constraint hyg_releves_source_check check (source in ('manuel', 'bluetooth', 'sonde'));

-- La clé d'une sonde n'est lisible que par les responsables (fonction ci-dessous), pas par toute l'équipe
revoke select on public.hyg_equipements from authenticated;
grant select (id, owner_id, nom, min_c, max_c, ordre, actif, cree_le, sonde_derniere_valeur, sonde_derniere_le) on public.hyg_equipements to authenticated;

-- ------------------------------------------------------------------ Mesures brutes des sondes (courbe)
create table if not exists public.hyg_sonde_mesures (
  id bigint generated always as identity primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  equipement_id uuid not null references public.hyg_equipements(id),
  valeur numeric(4,1) not null,
  recu_le timestamptz not null default now()
);
create index if not exists hyg_sonde_mesures_eq on public.hyg_sonde_mesures (equipement_id, recu_le desc);
alter table public.hyg_sonde_mesures enable row level security;
revoke all on public.hyg_sonde_mesures from anon, authenticated;
grant select on public.hyg_sonde_mesures to authenticated;
drop policy if exists hyg_sonde_mesures_lire on public.hyg_sonde_mesures;
create policy hyg_sonde_mesures_lire on public.hyg_sonde_mesures for select to authenticated
  using (owner_id = public.mon_etablissement() and public.acces_appli('hygiene'));

-- ------------------------------------------------------------------ Qui écrit : la sonde elle-même, ou la personne connectée
create or replace function public.hyg_avant_ajout() returns trigger
language plpgsql security definer set search_path = public as $$
declare q hyg_equipements; t hyg_taches; s text := coalesce(current_setting('hyg.sonde', true), '');
begin
  if s <> '' then                                            -- relevé posé par une sonde (fonction hyg_sonde)
    new.owner_id := s::uuid; new.par := null; new.par_nom := 'Sonde automatique';
  else
    new.owner_id := public.mon_etablissement();
    new.par := auth.uid();
    new.par_nom := public.hyg_nom_moi();
  end if;
  if tg_table_name = 'hyg_releves' then
    select * into q from hyg_equipements where id = new.equipement_id and owner_id = new.owner_id;
    if q.id is null then raise exception 'Équipement inconnu.'; end if;
    new.equipement_nom := q.nom; new.min_c := q.min_c; new.max_c := q.max_c;
    new.conforme := new.valeur between q.min_c and q.max_c;
    new.cree_le := now();                                   -- pas de relevé antidaté
    new.source := case when s <> '' then 'sonde' when new.source = 'bluetooth' then 'bluetooth' else 'manuel' end;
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

-- ------------------------------------------------------------------ Réception d'une mesure (appelée par la sonde, sans compte)
create or replace function public.hyg_sonde(p_cle text, p_valeur numeric) returns json
language plpgsql security definer set search_path = public as $$
declare
  q hyg_equipements; v numeric(4,1); bon boolean; h int; jour date := public.hyg_jour();
begin
  if p_cle is null or char_length(p_cle) < 24 then raise exception 'Sonde inconnue.'; end if;
  select * into q from hyg_equipements where sonde_cle = p_cle and actif;
  if q.id is null then raise exception 'Sonde inconnue.'; end if;
  if p_valeur is null or p_valeur < -40 or p_valeur > 60 then raise exception 'Mesure impossible.'; end if;
  -- Une mesure par minute au plus (une sonde trop bavarde ne remplit pas la base)
  if q.sonde_derniere_le is not null and q.sonde_derniere_le > now() - interval '50 seconds' then
    return json_build_object('ok', true, 'ignoree', true);
  end if;
  v := round(p_valeur, 1);
  bon := v between q.min_c and q.max_c;
  insert into hyg_sonde_mesures (owner_id, equipement_id, valeur) values (q.owner_id, q.id, v);
  update hyg_equipements set sonde_derniere_valeur = v, sonde_derniere_le = now() where id = q.id;
  delete from hyg_sonde_mesures where equipement_id = q.id and recu_le < now() - interval '120 days';

  perform set_config('hyg.sonde', q.owner_id::text, true);   -- les relevés suivants sont signés « Sonde automatique »
  h := extract(hour from now() at time zone 'Europe/Paris');
  -- Relevé du matin et du soir, quand tout va bien
  if bon and (h between 6 and 11 or h >= 17) and not exists (
      select 1 from hyg_releves r where r.equipement_id = q.id and (r.cree_le at time zone 'Europe/Paris')::date = jour
        and case when h < 12 then extract(hour from r.cree_le at time zone 'Europe/Paris') between 6 and 11
                 else extract(hour from r.cree_le at time zone 'Europe/Paris') >= 17 end) then
    insert into hyg_releves (equipement_id, valeur, source) values (q.id, v, 'sonde');
  end if;
  -- Température mauvaise depuis plus de 15 minutes : relevé hors limites (ouvre une non-conformité)
  if not bon
     and exists (select 1 from hyg_sonde_mesures m where m.equipement_id = q.id and m.recu_le <= now() - interval '15 minutes' and m.recu_le > now() - interval '45 minutes')
     and not exists (select 1 from hyg_sonde_mesures m where m.equipement_id = q.id and m.recu_le > now() - interval '15 minutes'
                     and m.valeur between q.min_c and q.max_c)
     and (select m.valeur from hyg_sonde_mesures m where m.equipement_id = q.id and m.recu_le <= now() - interval '15 minutes' order by m.recu_le desc limit 1) not between q.min_c and q.max_c
     and not exists (select 1 from hyg_releves r where r.equipement_id = q.id and not r.conforme and r.cree_le > now() - interval '3 hours') then
    insert into hyg_releves (equipement_id, valeur, source) values (q.id, v, 'sonde');
  end if;
  perform set_config('hyg.sonde', '', true);
  return json_build_object('ok', true, 'valeur', v, 'conforme', bon);
end $$;
revoke all on function public.hyg_sonde(text, numeric) from public;
grant execute on function public.hyg_sonde(text, numeric) to anon, authenticated;

-- ------------------------------------------------------------------ Activer / changer / retirer la clé d'une sonde (responsables)
create or replace function public.hyg_sonde_cle(p_equipement uuid, p_action text) returns json
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); q hyg_equipements; c text;
begin
  if o is null or not public.acces_appli('hygiene') or not public.peut_gerer() then raise exception 'Réservé au gérant et aux responsables.'; end if;
  select * into q from hyg_equipements where id = p_equipement and owner_id = o;
  if q.id is null then raise exception 'Équipement inconnu.'; end if;
  if p_action = 'voir' then c := q.sonde_cle;
  elsif p_action = 'nouvelle' then
    c := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
    update hyg_equipements set sonde_cle = c where id = q.id;
  elsif p_action = 'retirer' then
    update hyg_equipements set sonde_cle = null, sonde_derniere_valeur = null, sonde_derniere_le = null where id = q.id;
  else raise exception 'Action inconnue.'; end if;
  return json_build_object('cle', c);
end $$;
revoke all on function public.hyg_sonde_cle(uuid, text) from public, anon;
grant execute on function public.hyg_sonde_cle(uuid, text) to authenticated;

-- Liste des frigos qui ont une sonde (sans la clé) pour l'appli
create or replace function public.hyg_sondes_actives() returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(id), '[]'::json) from hyg_equipements
  where owner_id = public.mon_etablissement() and sonde_cle is not null and public.acces_appli('hygiene');
$$;
revoke all on function public.hyg_sondes_actives() from public, anon;
grant execute on function public.hyg_sondes_actives() to authenticated;
