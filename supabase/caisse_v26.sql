-- =====================================================================
-- Caisse du Bistrot — v26 : copie de chaque journée clôturée envoyée par e-mail (sauvegarde)
-- À exécuter après caisse_v25.sql (ré-exécutable).
-- Après chaque clôture Z, la copie complète de la journée (ouverture, notes, journal, clôture, avec chaînage et
-- signatures) part à l'adresse de sauvegarde choisie dans l'espace gérant › Réglages.
-- L'envoi est fait toutes les heures par GitHub Actions (gratuit), avec le même code secret et la même boîte Gmail
-- que le contrôle fiscal mensuel (caisse_v17.sql). Rien n'est modifié dans les données fiscales :
-- l'envoi est seulement noté dans caisse_sauvegardes et inscrit au journal sécurisé.
-- Cette copie s'AJOUTE à la conservation dans la caisse (archives fiscales) ; elle ne la remplace pas.
-- =====================================================================

alter table public.caisse_parametres add column if not exists sauvegarde_email text not null default '';
alter table public.caisse_parametres add column if not exists sauvegarde_active boolean not null default false;
alter table public.caisse_parametres add column if not exists sauvegarde_depuis date;
do $$ begin
  alter table public.caisse_parametres add constraint caisse_parametres_sauvegarde_email_check
    check (sauvegarde_email = '' or sauvegarde_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$');
exception when duplicate_object then null; end $$;

-- Envois (un par journée et par demande) : en attente, envoyé ou en échec
create table if not exists public.caisse_sauvegardes (
  id bigserial primary key,
  owner_id uuid not null references auth.users(id) on delete restrict,
  jour date not null,
  demande_le timestamptz not null default now(),
  demande_par text not null default 'Automatique',
  statut text not null default 'attente' check (statut in ('attente', 'envoye', 'echec')),
  tentatives int not null default 0,
  essai_le timestamptz,
  envoye_le timestamptz,
  destinataire text not null default '',
  empreinte text not null default '',
  detail text not null default ''
);
create index if not exists caisse_sauvegardes_jour on public.caisse_sauvegardes (owner_id, jour);
alter table public.caisse_sauvegardes enable row level security;
revoke all on public.caisse_sauvegardes from anon, authenticated;
grant select on public.caisse_sauvegardes to authenticated;
drop policy if exists caisse_sauvegardes_lecture on public.caisse_sauvegardes;
create policy caisse_sauvegardes_lecture on public.caisse_sauvegardes for select to authenticated
  using (owner_id = public.mon_etablissement() and public.peut_gerer());

-- Copie complète d'une journée (usage interne) : toutes les colonnes, chaînage et signatures compris
create or replace function public.caisse_journee_export(p_owner uuid, p_jour date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d0 timestamptz := (p_jour - 1)::timestamp at time zone 'Europe/Paris';
  d1 timestamptz := (p_jour + 3)::timestamp at time zone 'Europe/Paris'; p caisse_parametres;
begin
  select * into p from caisse_parametres where owner_id = p_owner;
  return jsonb_build_object(
    'format', 'Caisse du Bistrot — copie de journée v1', 'jour', p_jour,
    'etablissement', jsonb_build_object('enseigne', p.enseigne, 'raison_sociale', p.raison_sociale, 'siret', p.siret,
      'adresse', p.adresse, 'code_postal_ville', p.code_postal_ville),
    'ouvertures', coalesce((select jsonb_agg(to_jsonb(x) - 'owner_id' order by x.numero) from caisse_ouvertures x
      where x.owner_id = p_owner and x.jour = p_jour), '[]'::jsonb),
    'tickets', coalesce((select jsonb_agg(to_jsonb(t) - 'owner_id' order by t.numero) from caisse_tickets t
      where t.owner_id = p_owner and t.jour = p_jour), '[]'::jsonb),
    'journal', coalesce((select jsonb_agg(to_jsonb(e) - 'owner_id' order by e.numero) from caisse_journal e
      where e.owner_id = p_owner and e.cree_le between d0 and d1 and public.caisse_journee_de(p_owner, e.cree_le) = p_jour), '[]'::jsonb),
    'cloture_z', (select to_jsonb(z) - 'owner_id' from caisse_clotures z where z.owner_id = p_owner and z.type = 'jour' and z.debut = p_jour));
end $$;
revoke all on function public.caisse_journee_export(uuid, date) from public, anon, authenticated;

-- Espace gérant : envoyer (ou renvoyer) la copie d'une journée clôturée
create or replace function public.caisse_sauvegarde_demander(p_jour date) returns json
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); p caisse_parametres; qui text;
begin
  if o is null or not public.peut_gerer() then raise exception 'Réservé aux responsables.'; end if;
  select * into p from caisse_parametres where owner_id = o;
  if coalesce(p.sauvegarde_email, '') = '' then raise exception 'Renseigne d''abord l''adresse de sauvegarde (Réglages › Sauvegarde par e-mail).'; end if;
  if not exists (select 1 from caisse_clotures where owner_id = o and type = 'jour' and debut = p_jour) then
    raise exception 'Cette journée n''est pas encore clôturée : la copie part après la clôture Z.';
  end if;
  if exists (select 1 from caisse_sauvegardes where owner_id = o and jour = p_jour and statut = 'attente') then
    return json_build_object('deja', true);
  end if;
  select coalesce(nullif(trim(e.first_name || ' ' || coalesce(e.last_name, '')), ''), 'Gérant') into qui from employees e where e.id = public.mon_employe_id();
  insert into caisse_sauvegardes (owner_id, jour, demande_par, destinataire) values (o, p_jour, coalesce(qui, 'Gérant'), p.sauvegarde_email);
  return json_build_object('deja', false);
end $$;

-- Espace gérant : état de la sauvegarde (derniers envois)
create or replace function public.caisse_sauvegarde_etat() returns json
language plpgsql stable security definer set search_path = public as $$
declare o uuid := public.mon_etablissement();
begin
  if o is null or not public.peut_gerer() then raise exception 'Réservé aux responsables.'; end if;
  return json_build_object(
    'code_controle', exists (select 1 from caisse_controle_codes where owner_id = o),
    'attente', (select count(*) from caisse_sauvegardes where owner_id = o and statut = 'attente'),
    'echecs', (select count(*) from caisse_sauvegardes where owner_id = o and statut = 'echec'),
    'dernier', (select json_build_object('jour', jour, 'le', envoye_le, 'a', destinataire) from caisse_sauvegardes
      where owner_id = o and statut = 'envoye' order by envoye_le desc limit 1),
    'derniers', coalesce((select json_agg(x) from (select jour, statut, demande_le, demande_par, envoye_le, destinataire, tentatives, detail
      from caisse_sauvegardes where owner_id = o order by id desc limit 12) x), '[]'::json),
    'jours_envoyes', coalesce((select json_agg(distinct jour) from caisse_sauvegardes where owner_id = o and statut = 'envoye'), '[]'::json));
end $$;

-- GitHub Actions (avec le code secret du contrôle) : journées à envoyer, contenu, puis résultat de l'envoi
create or replace function public.caisse_sauvegardes_a_faire(p_code text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := caisse_controle_proprio(p_code); p caisse_parametres;
begin
  if proprio is null then raise exception 'Code de contrôle refusé.'; end if;
  select * into p from caisse_parametres where owner_id = proprio;
  if p.owner_id is null or coalesce(p.sauvegarde_email, '') = '' then return json_build_object('a_faire', '[]'::json); end if;
  -- Sauvegarde automatique : chaque journée clôturée depuis la mise en route, une seule fois
  if p.sauvegarde_active then
    insert into caisse_sauvegardes (owner_id, jour, destinataire)
    select proprio, z.debut, p.sauvegarde_email from caisse_clotures z
    where z.owner_id = proprio and z.type = 'jour' and z.debut >= coalesce(p.sauvegarde_depuis, current_date)
      and not exists (select 1 from caisse_sauvegardes s where s.owner_id = proprio and s.jour = z.debut and s.demande_par = 'Automatique');
  end if;
  -- Un échec est retenté jusqu'à 5 fois, au plus une fois par heure
  update caisse_sauvegardes set statut = 'attente' where owner_id = proprio and statut = 'echec' and tentatives < 5
    and coalesce(essai_le, demande_le) < now() - interval '50 minutes';
  return json_build_object('enseigne', p.enseigne, 'destinataire', p.sauvegarde_email,
    'a_faire', coalesce((select json_agg(json_build_object('id', s.id, 'jour', s.jour) order by s.jour) from
      (select id, jour from caisse_sauvegardes where owner_id = proprio and statut = 'attente' order by jour limit 10) s), '[]'::json));
end $$;

create or replace function public.caisse_sauvegarde_contenu(p_code text, p_id bigint) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := caisse_controle_proprio(p_code); s caisse_sauvegardes; c jsonb; z caisse_clotures;
begin
  if proprio is null then raise exception 'Code de contrôle refusé.'; end if;
  select * into s from caisse_sauvegardes where id = p_id and owner_id = proprio;
  if s.id is null then raise exception 'Envoi introuvable.'; end if;
  c := caisse_journee_export(proprio, s.jour);
  select * into z from caisse_clotures where owner_id = proprio and type = 'jour' and debut = s.jour;
  return json_build_object('id', s.id, 'jour', s.jour, 'destinataire', (select sauvegarde_email from caisse_parametres where owner_id = proprio),
    'copie', c, 'totaux', z.totaux, 'z_numero', z.numero, 'z_le', caisse_horodatage(z.cree_le), 'genere_le', caisse_horodatage(clock_timestamp()));
end $$;

create or replace function public.caisse_sauvegarde_resultat(p_code text, p_id bigint, p_ok boolean, p_destinataire text, p_empreinte text, p_detail text)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := caisse_controle_proprio(p_code); s caisse_sauvegardes;
begin
  if proprio is null then raise exception 'Code de contrôle refusé.'; end if;
  select * into s from caisse_sauvegardes where id = p_id and owner_id = proprio;
  if s.id is null then raise exception 'Envoi introuvable.'; end if;
  update caisse_sauvegardes set tentatives = tentatives + 1, essai_le = now(), detail = left(coalesce(p_detail, ''), 200),
    statut = case when p_ok then 'envoye' else 'echec' end,
    envoye_le = case when p_ok then now() else envoye_le end,
    destinataire = left(coalesce(nullif(p_destinataire, ''), destinataire), 120),
    empreinte = case when p_ok then left(coalesce(p_empreinte, ''), 64) else empreinte end
  where id = s.id;
  if p_ok then
    perform caisse_journaliser(proprio, 'sauvegarde_envoyee', format('Copie de la journée du %s envoyée par e-mail à %s', to_char(s.jour, 'DD/MM/YYYY'),
      left(coalesce(p_destinataire, ''), 120)), '', 'Sauvegarde automatique', jsonb_build_object('jour', s.jour, 'empreinte', left(coalesce(p_empreinte, ''), 64)));
  end if;
end $$;

do $$ declare f text; begin
  foreach f in array array['caisse_sauvegarde_demander(date)', 'caisse_sauvegarde_etat()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array['caisse_sauvegardes_a_faire(text)', 'caisse_sauvegarde_contenu(text,bigint)',
                           'caisse_sauvegarde_resultat(text,bigint,boolean,text,text,text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;

select 'Caisse v26 installée : copie de chaque journée par e-mail' as resultat;
