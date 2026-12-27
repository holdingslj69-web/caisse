-- =====================================================================
-- Les Fidèles — v1 SUR LA BASE COMMUNE (projet « schedule »), pour plusieurs restaurants
-- À exécuter après Schedule (v2 … v29), caisse_v32.sql et acces_v1.sql. Ré-exécutable.
--
-- Avant : une base à part (« fideles-du-seze »), pour un seul restaurant, reliée à la caisse par internet.
-- Maintenant : tables fid_*, une ligne = un restaurant (owner_id), liaison directe avec la caisse.
--   • Le filtre « un seul restaurant » est écrit une seule fois : dans les vues internes du schéma fid.
--     Toutes les fonctions passent par ces vues ; le schéma fid n'est pas ouvert aux navigateurs.
--   • Restaurant courant : fid_etab() = celui que la base impose (caisse), sinon l'en-tête x-etab de l'appli, sinon le sien.
--     L'en-tête ne fait que CHOISIR un restaurant : les droits sont toujours recalculés pour ce restaurant-là.
--   • Équipe : celle de Schedule (accès « caisse »), plus la tablette du comptoir. Gérant : gérant et administrateurs.
--   • Un client a un compte (auth.users) et une carte par restaurant. Un compte client n'a aucun droit dans les autres applis
--     (mon_niveau = 'aucun'), même si l'écran était contourné.
-- Rien n'est écrit dans les données fiscales de la caisse.
-- =====================================================================
create extension if not exists pgcrypto with schema extensions;
create schema if not exists fid;
revoke all on schema fid from public, anon, authenticated;

-- ------------------------------------------------------------------ 1. Un compte client n'est jamais un gérant
-- (même fonction que schedule/supabase/v7.sql, avec la ligne « fidele » en plus)
create or replace function public.mon_niveau() returns text
language plpgsql stable security definer set search_path = public, auth as $$
declare e employees; meta jsonb; app jsonb;
begin
  if auth.uid() is null then return 'aucun'; end if;
  select * into e from employees where user_id = auth.uid() limit 1;
  if e.id is not null then return case when e.active then e.access_level else 'aucun' end; end if;
  select raw_user_meta_data, raw_app_meta_data into meta, app from auth.users where id = auth.uid();
  if meta ? 'employee_id' then return 'aucun'; end if;  -- ancien compte salarié dont la fiche a été supprimée
  if app ? 'fidele' and not exists (select 1 from etablissements where owner_id = auth.uid()) then return 'aucun'; end if;  -- client des Fidèles
  return 'proprietaire';
end $$;

-- ------------------------------------------------------------------ 2. Tables
create table if not exists public.fid_reglages (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  code text not null unique check (code ~ '^[a-z0-9-]{3,40}$'),      -- adresse du programme : …/fideles/?r=<code>
  nom text not null default 'Le restaurant' check (char_length(nom) between 1 and 60),
  programme text not null default 'Les Fidèles' check (char_length(programme) between 1 and 60),
  adresse text not null default '' check (char_length(adresse) <= 160),
  programme_actif boolean not null default true,
  points_par_euro numeric(6,2) not null default 1 check (points_par_euro >= 0),
  points_par_visite integer not null default 0 check (points_par_visite >= 0),
  abonnement_actif boolean not null default false,
  abonnement_prix numeric(6,2) not null default 20 check (abonnement_prix >= 0),
  abonnement_boissons text[] not null default array['espresso','allonge','noisette'],
  creneau1_debut time not null default '08:00', creneau1_fin time not null default '10:00',
  creneau2_actif boolean not null default true, creneau2_debut time not null default '15:00', creneau2_fin time not null default '17:00',
  points_prorata_jour integer not null default 10 check (points_prorata_jour >= 0),
  anniversaire_actif boolean not null default true,
  anniversaire_offre text not null default 'Une boisson offerte le jour de ton anniversaire',
  email_contact text not null default '',
  updated_at timestamptz not null default now(),
  alerte_points_avant_statut integer not null default 50,
  happy_actif boolean not null default false, happy_debut time not null default '15:00', happy_fin time not null default '17:00',
  happy_jours integer[] not null default array[1,2,3,4,5], happy_multiplicateur numeric(4,2) not null default 2 check (happy_multiplicateur >= 1),
  parrainage_actif boolean not null default true,
  parrainage_points_parrain integer not null default 50 check (parrainage_points_parrain >= 0),
  parrainage_points_filleul integer not null default 50 check (parrainage_points_filleul >= 0),
  relance_jours integer not null default 30 check (relance_jours > 0),
  relance_message text not null default 'Bonjour {prenom}, ça fait longtemps ! À très vite chez nous — STOP pour ne plus recevoir nos SMS',
  notif_auto_actif boolean not null default true, notif_seuil_points integer not null default 30, notif_delai_heures integer not null default 24
);

-- Restaurant courant, carte du client connecté
create or replace function public.fid_etab() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v text := nullif(current_setting('fid.etab', true), ''); h text;
begin
  if v is not null then return v::uuid; end if;                       -- imposé par la base (caisse, tâches de nuit)
  h := nullif(nullif(current_setting('request.headers', true), '')::json->>'x-etab', '');
  if h is not null then return (select owner_id from fid_reglages where code = h); end if;
  return public.mon_etablissement();
end $$;

create table if not exists public.fid_reglages_prives (
  owner_id uuid primary key references public.fid_reglages(owner_id) on delete cascade,
  appareil_maitre_empreinte text, appareil_maitre_nom text, appareil_maitre_depuis timestamptz,
  gestion_maitre_seulement boolean not null default false, code_verrou_empreinte text,
  comptoir_user uuid, comptoir_empreinte text
);
-- Comptes techniques des tablettes de comptoir (l'équipe, elle, vient de Schedule)
create table if not exists public.fid_comptoirs (
  user_id uuid primary key references auth.users(id) on delete cascade,
  owner_id uuid not null references public.fid_reglages(owner_id) on delete cascade,
  cree_le timestamptz not null default now()
);
create table if not exists public.fid_statuts (
  id serial primary key, owner_id uuid not null default public.fid_etab() references public.fid_reglages(owner_id) on delete cascade,
  nom text not null, seuil integer not null check (seuil >= 0), avantage text, couleur text not null default '#c8a45c',
  created_at timestamptz not null default now(), unique (owner_id, nom), unique (owner_id, seuil)
);
create table if not exists public.fid_cadeaux (
  id serial primary key, owner_id uuid not null default public.fid_etab() references public.fid_reglages(owner_id) on delete cascade,
  libelle text not null, cout_points integer not null check (cout_points > 0), actif boolean not null default true, description text
);
create or replace function fid.tel_normalise(t text) returns text language sql immutable as $$
  select case when t is null or btrim(t) = '' then null else (select case
      when d like '0033%' then '0' || substr(d, 5) when d like '33%' and length(d) = 11 then '0' || substr(d, 3) else d end
    from (select regexp_replace(t, '[^0-9]', '', 'g') as d) x) end $$;
create table if not exists public.fid_clients (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.fid_etab() references public.fid_reglages(owner_id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,           -- vide tant que le client n'a pas ouvert sa carte sur son téléphone
  prenom text not null, nom text, email text not null, telephone text, date_naissance date,
  qr_token text not null unique default encode(extensions.gen_random_bytes(16), 'hex'),
  statut text not null default 'Membre',
  cgu_acceptees_le timestamptz not null,
  consent_sms_promo boolean not null default false, consent_sms_promo_le timestamptz,
  derniere_visite timestamptz, created_at timestamptz not null default now(),
  code_parrainage text default upper(substr(encode(extensions.gen_random_bytes(4), 'hex'), 1, 6)),
  parrain_id uuid references public.fid_clients(id) on delete set null, parrainage_recompense boolean not null default false,
  consent_push_promo boolean not null default false, consent_push_promo_le timestamptz
);
create unique index if not exists fid_clients_compte on public.fid_clients (owner_id, user_id) where user_id is not null;
create unique index if not exists fid_clients_email on public.fid_clients (owner_id, lower(email));
create unique index if not exists fid_clients_code_parrainage on public.fid_clients (owner_id, code_parrainage);
create unique index if not exists fid_clients_telephone_unique on public.fid_clients (owner_id, fid.tel_normalise(telephone)) where telephone is not null and btrim(telephone) <> '';
create index if not exists fid_clients_user on public.fid_clients (user_id);

create table if not exists public.fid_mouvements_points (
  id uuid primary key default gen_random_uuid(), owner_id uuid not null default public.fid_etab() references public.fid_reglages(owner_id) on delete cascade,
  client_id uuid not null references public.fid_clients(id) on delete cascade, points integer not null,
  motif text not null check (motif in ('achat','visite','prorata_abonnement','cadeau','correction','parrainage','happy_hour')),
  montant_eur numeric(8,2), saisi_par uuid references auth.users(id) on delete set null, created_at timestamptz not null default now(), libelle text
);
create index if not exists fid_mouvements_client on public.fid_mouvements_points (client_id, created_at desc);
create index if not exists fid_mouvements_etab on public.fid_mouvements_points (owner_id, created_at desc);
create table if not exists public.fid_abonnements (
  id uuid primary key default gen_random_uuid(), owner_id uuid not null default public.fid_etab() references public.fid_reglages(owner_id) on delete cascade,
  client_id uuid not null references public.fid_clients(id) on delete cascade, stripe_customer_id text, stripe_subscription_id text unique,
  statut text not null default 'actif' check (statut in ('actif','resilie','impaye')), debut date not null, fin_periode date not null,
  resilie_le timestamptz, created_at timestamptz not null default now(), resiliation_demandee_le timestamptz,
  execution_immediate boolean not null default false, cgv_acceptees_le timestamptz
);
create index if not exists fid_abonnements_client on public.fid_abonnements (client_id, created_at desc);
create table if not exists public.fid_cafes_abonnement (
  id uuid primary key default gen_random_uuid(), owner_id uuid not null default public.fid_etab() references public.fid_reglages(owner_id) on delete cascade,
  client_id uuid not null references public.fid_clients(id) on delete cascade, jour date not null, boisson text not null,
  servi_par uuid references auth.users(id) on delete set null, servi_le timestamptz not null default now(), unique (client_id, jour)
);
create table if not exists public.fid_changements_statut (
  id bigserial primary key, owner_id uuid not null default public.fid_etab() references public.fid_reglages(owner_id) on delete cascade,
  client_id uuid not null references public.fid_clients(id) on delete cascade, ancien text, nouveau text not null,
  sens text not null check (sens in ('hausse','baisse','renommage')), points bigint, cree_le timestamptz not null default now(), vu boolean not null default false
);
create index if not exists fid_changements_vu on public.fid_changements_statut (owner_id, vu, cree_le desc);
create table if not exists public.fid_annulations (
  id bigserial primary key, owner_id uuid not null default public.fid_etab() references public.fid_reglages(owner_id) on delete cascade,
  client_id uuid references public.fid_clients(id) on delete cascade, quoi text not null, detail text,
  annule_par uuid references auth.users(id) on delete set null, annule_le timestamptz not null default now()
);
create table if not exists public.fid_push_abonnements (
  id bigserial primary key, owner_id uuid not null default public.fid_etab() references public.fid_reglages(owner_id) on delete cascade,
  client_id uuid not null references public.fid_clients(id) on delete cascade, endpoint text not null, p256dh text not null, auth text not null,
  cree_le timestamptz not null default now(), unique (owner_id, endpoint)
);
create table if not exists public.fid_proximite_statut (
  client_id uuid primary key references public.fid_clients(id) on delete cascade,
  owner_id uuid not null default public.fid_etab() references public.fid_reglages(owner_id) on delete cascade,
  statut_vise text not null, depuis timestamptz not null default now(), notifie_le timestamptz
);
create table if not exists public.fid_notifications_envoyees (
  id bigserial primary key, owner_id uuid not null default public.fid_etab() references public.fid_reglages(owner_id) on delete cascade,
  client_id uuid references public.fid_clients(id) on delete cascade, mode text not null check (mode in ('auto','manuel','annonce')),
  texte text not null, appareils integer not null default 0, envoye_le timestamptz not null default now()
);
create table if not exists public.fid_annonces (
  id bigserial primary key, owner_id uuid not null default public.fid_etab() references public.fid_reglages(owner_id) on delete cascade,
  titre text not null, texte text not null, groupe text not null, groupe_libelle text not null, clients integer not null default 0,
  appareils integer not null default 0, envoye_le timestamptz not null default now()
);
create table if not exists public.fid_pre_inscriptions (
  id uuid primary key default gen_random_uuid(), owner_id uuid not null default public.fid_etab() references public.fid_reglages(owner_id) on delete cascade,
  telephone text not null, jeton text not null unique default encode(extensions.gen_random_bytes(16), 'hex'),
  cree_le timestamptz not null default now(), cree_par uuid, relance_le timestamptz
);
create unique index if not exists fid_pre_inscriptions_tel on public.fid_pre_inscriptions (owner_id, fid.tel_normalise(telephone));
create table if not exists public.fid_bons_ticket (
  code_hash text primary key, owner_id uuid not null default public.fid_etab() references public.fid_reglages(owner_id) on delete cascade,
  montant numeric(12,2) not null check (montant > 0), ref text not null default '', cree_le timestamptz not null default now(),
  expire_le timestamptz not null, utilise_le timestamptz, client_id uuid, points int, annule_le timestamptz
);
-- Réservées aux fonctions serveur : clés des notifications (communes) et Stripe (un compte par restaurant, « actif » posé par l'éditeur)
create table if not exists public.fid_cles_push (id int primary key default 1 check (id = 1), publique text not null, privee text not null, cree_le timestamptz not null default now());
create table if not exists public.fid_stripe (
  owner_id uuid primary key references public.fid_reglages(owner_id) on delete cascade, actif boolean not null default false,
  webhook_id text, webhook_secret text, mode text, cree_le timestamptz not null default now()
);

-- ------------------------------------------------------------------ 3. Droits, toujours pour le restaurant courant
create or replace function public.fid_moi() returns uuid
language sql stable security definer set search_path = public as $$
  select id from fid_clients where owner_id = public.fid_etab() and user_id = auth.uid();
$$;
create or replace function public.fid_is_gerant() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(auth.uid() is not null and public.mon_etablissement() = public.fid_etab() and public.est_admin(), false);
$$;
create or replace function public.fid_is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(current_setting('fid.pont', true) = 'on', false)      -- appel de la caisse, déjà contrôlé par elle
    or exists (select 1 from fid_comptoirs where user_id = auth.uid() and owner_id = public.fid_etab())
    or coalesce(auth.uid() is not null and public.mon_etablissement() = public.fid_etab() and public.acces_appli('caisse'), false);
$$;

-- ------------------------------------------------------------------ 4. Vues internes (le seul endroit où le restaurant est filtré)
create or replace view fid.abonnements as select id, client_id, stripe_customer_id, stripe_subscription_id, statut, debut, fin_periode, resilie_le, created_at, resiliation_demandee_le, execution_immediate, cgv_acceptees_le
  from public.fid_abonnements where owner_id = (select public.fid_etab()) with check option;
create or replace view fid.annonces as select id, titre, texte, groupe, groupe_libelle, clients, appareils, envoye_le
  from public.fid_annonces where owner_id = (select public.fid_etab()) with check option;
create or replace view fid.annulations as select id, client_id, quoi, detail, annule_par, annule_le
  from public.fid_annulations where owner_id = (select public.fid_etab()) with check option;
create or replace view fid.bons_ticket as select code_hash, montant, ref, cree_le, expire_le, utilise_le, client_id, points, annule_le
  from public.fid_bons_ticket where owner_id = (select public.fid_etab()) with check option;
create or replace view fid.cadeaux as select id, libelle, cout_points, actif, description
  from public.fid_cadeaux where owner_id = (select public.fid_etab()) with check option;
create or replace view fid.cafes_abonnement as select id, client_id, jour, boisson, servi_par, servi_le
  from public.fid_cafes_abonnement where owner_id = (select public.fid_etab()) with check option;
create or replace view fid.changements_statut as select id, client_id, ancien, nouveau, sens, points, cree_le, vu
  from public.fid_changements_statut where owner_id = (select public.fid_etab()) with check option;
create or replace view fid.clients as select id, user_id, prenom, nom, email, telephone, date_naissance, qr_token, statut, cgu_acceptees_le, consent_sms_promo, consent_sms_promo_le, derniere_visite, created_at, code_parrainage, parrain_id, parrainage_recompense, consent_push_promo, consent_push_promo_le
  from public.fid_clients where owner_id = (select public.fid_etab()) with check option;
create or replace view fid.mouvements_points as select id, client_id, points, motif, montant_eur, saisi_par, created_at, libelle
  from public.fid_mouvements_points where owner_id = (select public.fid_etab()) with check option;
create or replace view fid.notifications_envoyees as select id, client_id, mode, texte, appareils, envoye_le
  from public.fid_notifications_envoyees where owner_id = (select public.fid_etab()) with check option;
create or replace view fid.pre_inscriptions as select id, telephone, jeton, cree_le, cree_par, relance_le
  from public.fid_pre_inscriptions where owner_id = (select public.fid_etab()) with check option;
create or replace view fid.proximite_statut as select client_id, statut_vise, depuis, notifie_le
  from public.fid_proximite_statut where owner_id = (select public.fid_etab()) with check option;
create or replace view fid.push_abonnements as select id, client_id, endpoint, p256dh, auth, cree_le
  from public.fid_push_abonnements where owner_id = (select public.fid_etab()) with check option;
create or replace view fid.reglages as select 1 as id, programme_actif, points_par_euro, points_par_visite, abonnement_actif, abonnement_prix, abonnement_boissons, creneau1_debut, creneau1_fin, creneau2_actif, creneau2_debut, creneau2_fin, points_prorata_jour, anniversaire_actif, anniversaire_offre, email_contact, updated_at, alerte_points_avant_statut, happy_actif, happy_debut, happy_fin, happy_jours, happy_multiplicateur, parrainage_actif, parrainage_points_parrain, parrainage_points_filleul, relance_jours, relance_message, notif_auto_actif, notif_seuil_points, notif_delai_heures, nom, programme, adresse
  from public.fid_reglages where owner_id = (select public.fid_etab()) with check option;
create or replace view fid.reglages_prives as select 1 as id, appareil_maitre_empreinte, appareil_maitre_nom, appareil_maitre_depuis, gestion_maitre_seulement, code_verrou_empreinte, comptoir_user, comptoir_empreinte
  from public.fid_reglages_prives where owner_id = (select public.fid_etab()) with check option;
create or replace view fid.statuts as select id, nom, seuil, avantage, couleur, created_at
  from public.fid_statuts where owner_id = (select public.fid_etab()) with check option;

-- ------------------------------------------------------------------ 5. Fonctions internes
create or replace function fid.tel_normalise(t text)
returns text
language sql immutable as $$
  select case
    when t is null or btrim(t) = '' then null
    else (
      select case
        when d like '0033%' then '0' || substr(d, 5)
        when d like '33%' and length(d) = 11 then '0' || substr(d, 3)
        else d end
      from (select regexp_replace(t, '[^0-9]', '', 'g') as d) x)
  end
$$;

create or replace function fid.points_cumules(p_client uuid)
returns bigint
language sql stable security definer set search_path = fid, public, extensions as $$
  select coalesce(sum(points) filter (where points > 0), 0) from fid.mouvements_points where client_id = p_client;
$$;

create or replace function fid.statut_pour(p_points bigint)
returns text
language sql stable security definer set search_path = fid, public, extensions as $$
  select coalesce(
    (select nom from fid.statuts where seuil <= p_points order by seuil desc limit 1),
    (select nom from fid.statuts order by seuil asc limit 1),
    'Membre');
$$;

create or replace function fid.membres_groupe(p_groupe text, p_statut text DEFAULT NULL::text)
returns TABLE(client_id uuid)
language sql stable security definer set search_path = fid, public, extensions as $$
  with auj as (select (now() at time zone 'Europe/Paris')::date as d),
  venues as (
    select client_id, jour from fid.cafes_abonnement
    union
    select client_id, (created_at at time zone 'Europe/Paris')::date from fid.mouvements_points where motif in ('achat','visite')
  ),
  abonnes as (
    select distinct a.client_id from fid.abonnements a, auj
     where a.statut = 'actif' and a.fin_periode >= auj.d
  )
  select c.id from fid.clients c, auj
   where case p_groupe
     when 'tous'        then true
     when 'abonnes'     then c.id in (select client_id from abonnes)
     when 'non_abonnes' then c.id not in (select client_id from abonnes)
     when 'statut'      then c.statut = p_statut
     when 'anniv_mois'  then extract(month from c.date_naissance) = extract(month from auj.d)
     when 'nouveaux'    then c.created_at > now() - interval '30 days'
     when 'inactifs'    then coalesce((select max(v.jour) from venues v where v.client_id = c.id), c.created_at::date)
                             < auj.d - (select relance_jours from fid.reglages where id = 1)
     else false end;
$$;

create or replace function fid.destinataires_annonce(p_groupe text, p_statut text DEFAULT NULL::text)
returns TABLE(client_id uuid)
language sql stable security definer set search_path = fid, public, extensions as $$
  select g.client_id from fid.membres_groupe(p_groupe, p_statut) g
    join fid.clients c on c.id = g.client_id
   where c.consent_push_promo
     and exists (select 1 from fid.push_abonnements a where a.client_id = c.id);
$$;

-- Les déclencheurs travaillent toujours pour le restaurant de la ligne touchée, puis remettent le contexte d'avant
-- (pas de « set search_path » ici : PostgreSQL annulerait le réglage à la sortie. Les fonctions qui l'appellent en ont un : elles
--  rendent donc toujours le contexte d'avant en se terminant, même en cas d'erreur.)
create or replace function fid.contexte(p_owner uuid) returns text
language plpgsql as $$
declare avant text := coalesce(current_setting('fid.etab', true), '');
begin perform set_config('fid.etab', coalesce(p_owner::text, ''), true); return avant; end $$;

create or replace function fid.maj_statut_client() returns trigger
language plpgsql security definer set search_path = fid, public as $$
declare c uuid := case when tg_op = 'DELETE' then old.client_id else new.client_id end; o uuid := case when tg_op = 'DELETE' then old.owner_id else new.owner_id end; avant text;
begin
  avant := fid.contexte(o);
  update fid.clients set statut = fid.statut_pour(fid.points_cumules(c)) where id = c;
  perform set_config('fid.etab', avant, true);
  return null;
end $$;
create or replace function fid.journaliser_statut() returns trigger
language plpgsql security definer set search_path = fid, public as $$
declare v_anc int; v_nouv int; v_sens text; avant text;
begin
  if coalesce(current_setting('fds.silence', true), '') = 'on' or new.statut is not distinct from old.statut then return null; end if;
  avant := fid.contexte(new.owner_id);
  select seuil into v_anc from fid.statuts where nom = old.statut;
  select seuil into v_nouv from fid.statuts where nom = new.statut;
  v_sens := case when v_anc is null or v_nouv is null then 'renommage' when v_nouv > v_anc then 'hausse' else 'baisse' end;
  if v_sens <> 'renommage' then
    insert into public.fid_changements_statut (owner_id, client_id, ancien, nouveau, sens, points)
    values (new.owner_id, new.id, old.statut, new.statut, v_sens, fid.points_cumules(new.id)); end if;
  perform set_config('fid.etab', avant, true);
  return null;
end $$;
create or replace function fid.pre_inscription_terminee() returns trigger
language plpgsql security definer set search_path = fid, public as $$
begin
  delete from public.fid_pre_inscriptions where owner_id = new.owner_id and fid.tel_normalise(telephone) = fid.tel_normalise(new.telephone);
  return new;
end $$;

-- Fiche créée par le client lui-même : l'e-mail est celui de son compte, jamais celui qu'il tape
create or replace function fid.client_avant() returns trigger
language plpgsql security definer set search_path = fid, public as $$
declare avant text := fid.contexte(new.owner_id);
begin
  if new.user_id is not null and new.user_id = auth.uid() then
    select lower(email) into new.email from auth.users where id = new.user_id; end if;
  new.email := lower(trim(new.email));
  new.statut := fid.statut_pour(0);
  perform set_config('fid.etab', avant, true);
  return new;
end $$;
create or replace function fid.reglages_horodatage() returns trigger language plpgsql as $$ begin new.updated_at := now(); return new; end $$;
do $$ begin
  drop trigger if exists fid_client_avant on public.fid_clients;
  create trigger fid_client_avant before insert on public.fid_clients for each row execute function fid.client_avant();
  drop trigger if exists fid_maj_statut on public.fid_mouvements_points;
  create trigger fid_maj_statut after insert or delete or update on public.fid_mouvements_points for each row execute function fid.maj_statut_client();
  drop trigger if exists fid_journal_statut on public.fid_clients;
  create trigger fid_journal_statut after update of statut on public.fid_clients for each row execute function fid.journaliser_statut();
  drop trigger if exists fid_pre_inscription_terminee on public.fid_clients;
  create trigger fid_pre_inscription_terminee after insert or update of telephone on public.fid_clients for each row when (new.telephone is not null) execute function fid.pre_inscription_terminee();
  drop trigger if exists fid_reglages_horodatage on public.fid_reglages;
  create trigger fid_reglages_horodatage before update on public.fid_reglages for each row execute function fid.reglages_horodatage();
end $$;

-- ------------------------------------------------------------------ 6. Fonctions appelées par l'appli (mêmes règles qu'avant)
create or replace function public.fid_alertes_statuts()
returns TABLE(type text, client_id uuid, prenom text, nom text, telephone text, ancien text, nouveau text, points bigint, manque bigint, quand timestamp with time zone, vu boolean, alerte_id bigint, notif boolean, sms_ok boolean, prevenu_le timestamp with time zone)
language plpgsql stable security definer set search_path = fid, public, extensions as $$
#variable_conflict use_column
declare v_marge int;
begin
  if not public.fid_is_gerant() then raise exception 'Réservé au gérant'; end if;
  select greatest(alerte_points_avant_statut, notif_seuil_points) into v_marge from fid.reglages where id = 1;

  return query
  select 'changement'::text, cs.client_id, c.prenom, c.nom, c.telephone,
         cs.ancien, cs.nouveau, cs.points, null::bigint, cs.cree_le, cs.vu, cs.id,
         exists (select 1 from fid.push_abonnements a where a.client_id = c.id),
         (c.consent_sms_promo and c.telephone is not null), null::timestamptz
    from fid.changements_statut cs join fid.clients c on c.id = cs.client_id
   where cs.cree_le > now() - interval '60 days'
  union all
  select 'bientot'::text, x.id, x.prenom, x.nom, x.telephone,
         x.statut, s.nom, x.cumul, s.seuil - x.cumul, null::timestamptz, null::boolean, null::bigint,
         exists (select 1 from fid.push_abonnements a where a.client_id = x.id),
         (x.consent_sms_promo and x.telephone is not null),
         (select p.notifie_le from fid.proximite_statut p where p.client_id = x.id and p.statut_vise = s.nom)
    from (select c.id, c.prenom, c.nom, c.telephone, c.statut, c.consent_sms_promo, fid.points_cumules(c.id) as cumul
            from fid.clients c) x
    cross join lateral (select nom, seuil from fid.statuts st
                         where st.seuil > x.cumul order by st.seuil asc limit 1) s
   where s.seuil - x.cumul <= v_marge;
end; $$;

create or replace function public.fid_annuler_derniere_operation(p_qr text)
returns text
language plpgsql security definer set search_path = fid, public, extensions as $$
declare v_client uuid; v_op json; v_quand timestamptz; v_parr int;
begin
  if not public.fid_is_staff() then raise exception 'Accès réservé à l''équipe'; end if;
  v_op := public.fid_derniere_operation(p_qr);
  if v_op is null then return 'Rien à annuler (15 minutes maximum)'; end if;
  select id into v_client from fid.clients where qr_token = p_qr;
  v_quand := (v_op->>'quand')::timestamptz;
  perform set_config('fds.silence', 'on', true);   -- pas d'alerte de statut pour une correction
  if v_op->>'type' = 'cafe' then
    delete from fid.cafes_abonnement where client_id = v_client and servi_le = v_quand;
  else
    -- annule aussi les points de parrainage donnés lors du même achat (filleul et parrain)
    v_parr := (select count(*) from fid.mouvements_points where client_id = v_client and created_at = v_quand and motif = 'parrainage');
    if v_parr > 0 then
      delete from fid.mouvements_points
       where created_at = v_quand and motif = 'parrainage' and client_id <> v_client
         and libelle = 'Parrainage de ' || (select prenom from fid.clients where id = v_client);
      update fid.clients set parrainage_recompense = false where id = v_client;
    end if;
    delete from fid.mouvements_points where client_id = v_client and created_at = v_quand;
  end if;
  perform set_config('fds.silence', 'off', true);
  insert into fid.annulations (client_id, quoi, detail, annule_par) values (v_client, v_op->>'type', v_op->>'texte', auth.uid());
  return 'OK';
end; $$;

create or replace function public.fid_apercu_annonce(p_groupe text, p_statut text DEFAULT NULL::text)
returns json
language plpgsql stable security definer set search_path = fid, public, extensions as $$
begin
  if not public.fid_is_gerant() then raise exception 'Réservé au gérant'; end if;
  return json_build_object(
    'membres', (select count(*) from fid.membres_groupe(p_groupe, p_statut)),
    'destinataires', (select count(*) from fid.destinataires_annonce(p_groupe, p_statut)),
    'derniere_annonce', (select max(envoye_le) from fid.annonces));
end; $$;

create or replace function public.fid_appliquer_parrainage(p_code text)
returns text
language plpgsql security definer set search_path = fid, public, extensions as $$
declare v_parrain uuid; r fid.reglages;
begin
  select * into r from fid.reglages where id = 1;
  if not r.parrainage_actif then return 'Le parrainage est en pause'; end if;
  if public.fid_moi() is null then return 'Non connecté'; end if;
  if exists (select 1 from fid.clients where id = public.fid_moi() and parrain_id is not null) then return 'Tu as déjà un parrain'; end if;
  if exists (select 1 from fid.mouvements_points where client_id = public.fid_moi() and motif = 'achat') then
    return 'Le code doit être saisi avant le premier achat';
  end if;
  select id into v_parrain from fid.clients where code_parrainage = upper(trim(p_code));
  if v_parrain is null then return 'Code inconnu'; end if;
  if v_parrain = public.fid_moi() then return 'Tu ne peux pas te parrainer toi-même'; end if;
  update fid.clients set parrain_id = v_parrain where id = public.fid_moi();
  return 'OK';
end;
$$;

create or replace function public.fid_choisir_annonces(p_oui boolean)
returns void
language sql security definer set search_path = fid, public, extensions as $$
  update fid.clients set consent_push_promo = p_oui, consent_push_promo_le = case when p_oui then now() end
   where id = public.fid_moi();
$$;

create or replace function public.fid_clients_a_relancer()
returns TABLE(id uuid, prenom text, nom text, telephone text, derniere_venue date)
language plpgsql stable security definer set search_path = fid, public, extensions as $$
#variable_conflict use_column
declare v_jours int;
begin
  if not public.fid_is_gerant() then raise exception 'Réservé au gérant'; end if;
  select relance_jours into v_jours from fid.reglages where id = 1;
  return query
  with venues as (
    select client_id, jour from fid.cafes_abonnement
    union
    select client_id, (created_at at time zone 'Europe/Paris')::date from fid.mouvements_points where motif = 'achat'
  )
  select c.id, c.prenom, c.nom, c.telephone, max(v.jour)
    from fid.clients c left join venues v on v.client_id = c.id
   where c.consent_sms_promo and c.telephone is not null and c.telephone <> ''
   group by c.id, c.prenom, c.nom, c.telephone
  having max(v.jour) is null or max(v.jour) < (now() at time zone 'Europe/Paris')::date - v_jours
   order by max(v.jour) nulls first;
end;
$$;

create or replace function public.fid_crediter_achat(p_qr text, p_montant numeric)
returns integer
language plpgsql security definer set search_path = fid, public, extensions as $$
declare
  v_client uuid; v_parrain uuid; v_deja boolean; v_points int; v_bonus int := 0; r fid.reglages;
  v_now timestamp := now() at time zone 'Europe/Paris';
begin
  if not public.fid_is_staff() then raise exception 'Accès réservé à l''équipe'; end if;
  if p_montant is null or p_montant <= 0 or p_montant > 10000 then raise exception 'Montant invalide'; end if;
  select * into r from fid.reglages where id = 1;
  if not r.programme_actif then raise exception 'Programme en pause'; end if;
  select id, parrain_id, parrainage_recompense into v_client, v_parrain, v_deja from fid.clients where qr_token = p_qr;
  if v_client is null then raise exception 'Carte inconnue'; end if;

  v_points := floor(p_montant * r.points_par_euro)::int;
  insert into fid.mouvements_points (client_id, points, motif, montant_eur, saisi_par)
  values (v_client, v_points, 'achat', p_montant, auth.uid());

  if r.happy_actif and extract(isodow from v_now)::int = any(r.happy_jours)
     and v_now::time >= r.happy_debut and v_now::time < r.happy_fin then
    v_bonus := floor(v_points * (r.happy_multiplicateur - 1))::int;
    if v_bonus > 0 then
      insert into fid.mouvements_points (client_id, points, motif, libelle, saisi_par)
      values (v_client, v_bonus, 'happy_hour', 'Happy hour ×' || trim(to_char(r.happy_multiplicateur, 'FM90.##')), auth.uid());
      v_points := v_points + v_bonus;
    end if;
  end if;

  if r.points_par_visite > 0 and not exists (
      select 1 from fid.mouvements_points where client_id = v_client and motif = 'visite'
         and (created_at at time zone 'Europe/Paris')::date = v_now::date) then
    insert into fid.mouvements_points (client_id, points, motif, saisi_par)
    values (v_client, r.points_par_visite, 'visite', auth.uid());
    v_points := v_points + r.points_par_visite;
  end if;

  if r.parrainage_actif and v_parrain is not null and not v_deja then
    if r.parrainage_points_filleul > 0 then
      insert into fid.mouvements_points (client_id, points, motif, libelle, saisi_par)
      values (v_client, r.parrainage_points_filleul, 'parrainage', 'Bienvenue (parrainage)', auth.uid());
      v_points := v_points + r.parrainage_points_filleul;
    end if;
    if r.parrainage_points_parrain > 0 then
      insert into fid.mouvements_points (client_id, points, motif, libelle, saisi_par)
      select v_parrain, r.parrainage_points_parrain, 'parrainage', 'Parrainage de ' || prenom, auth.uid()
        from fid.clients where id = v_client;
    end if;
    update fid.clients set parrainage_recompense = true where id = v_client;
  end if;

  update fid.clients set derniere_visite = now() where id = v_client;
  return v_points;
end;
$$;

create or replace function public.fid_creer_client_rapide(p_tel text)
returns json
language plpgsql security definer set search_path = fid, public, extensions as $$
declare
  v_tel text := fid.tel_normalise(p_tel);
  c fid.clients;
  p fid.pre_inscriptions;
begin
  if not (public.fid_is_staff() or public.fid_is_gerant()) then
    raise exception 'Réservé à l''équipe';
  end if;
  if v_tel is null or v_tel !~ '^0[1-9][0-9]{8}$' then
    return json_build_object('ok', false, 'message', 'Numéro invalide (10 chiffres, ex. 06 12 34 56 78).');
  end if;
  select * into c from fid.clients where fid.tel_normalise(telephone) = v_tel limit 1;
  if c.id is not null then
    return json_build_object('ok', true, 'etat', 'existe', 'client_id', c.id,
      'prenom', c.prenom, 'nom', c.nom, 'qr', c.qr_token);
  end if;
  select * into p from fid.pre_inscriptions where fid.tel_normalise(telephone) = v_tel;
  if p.id is not null then
    return json_build_object('ok', true, 'etat', 'en_attente', 'jeton', p.jeton, 'telephone', v_tel, 'cree_le', p.cree_le);
  end if;
  insert into fid.pre_inscriptions (telephone, cree_par) values (v_tel, auth.uid()) returning * into p;
  return json_build_object('ok', true, 'etat', 'cree', 'jeton', p.jeton, 'telephone', v_tel);
end $$;

create or replace function public.fid_derniere_operation(p_qr text)
returns json
language plpgsql stable security definer set search_path = fid, public, extensions as $$
declare v_client uuid; v_mvt timestamptz; v_cafe timestamptz; v_pts int; v_eur numeric; v_motifs text; v_boisson text;
begin
  if not public.fid_is_staff() then raise exception 'Accès réservé à l''équipe'; end if;
  select id into v_client from fid.clients where qr_token = p_qr;
  if v_client is null then return null; end if;
  select max(created_at) into v_mvt from fid.mouvements_points
   where client_id = v_client and motif in ('achat','visite','happy_hour','parrainage','cadeau') and created_at > now() - interval '15 minutes';
  select max(servi_le) into v_cafe from fid.cafes_abonnement where client_id = v_client and servi_le > now() - interval '15 minutes';
  if v_mvt is null and v_cafe is null then return null; end if;
  if v_cafe is not null and (v_mvt is null or v_cafe > v_mvt) then
    select boisson into v_boisson from fid.cafes_abonnement where client_id = v_client and servi_le = v_cafe;
    return json_build_object('type', 'cafe', 'quand', v_cafe, 'texte', 'Café de l''abonnement (' || v_boisson || ')');
  end if;
  select sum(points), max(montant_eur), string_agg(distinct motif, ',') into v_pts, v_eur, v_motifs
    from fid.mouvements_points where client_id = v_client and created_at = v_mvt;
  return json_build_object('type', 'points', 'quand', v_mvt,
    'texte', case when v_motifs like '%cadeau%' then 'Cadeau échangé (' || v_pts || ' pts)'
                  else 'Achat' || coalesce(' de ' || replace(to_char(v_eur, 'FM99990.00'), '.', ',') || ' €', '') || ' (+' || v_pts || ' pts)' end);
end; $$;

create or replace function public.fid_dossiers_a_completer()
returns TABLE(id uuid, telephone text, jeton text, cree_le timestamp with time zone, relance_le timestamp with time zone)
language plpgsql stable security definer set search_path = fid, public, extensions as $$
#variable_conflict use_column
begin
  if not public.fid_is_gerant() then raise exception 'Réservé au gérant'; end if;
  return query
    select p.id, p.telephone, p.jeton, p.cree_le, p.relance_le
    from fid.pre_inscriptions p
    where p.cree_le < now() - interval '2 days'
    order by p.relance_le nulls first, p.cree_le;
end $$;

create or replace function public.fid_enregistrer_push(p_endpoint text, p_p256dh text, p_auth text)
returns void
language plpgsql security definer set search_path = fid, public, extensions as $$
begin
  if not exists (select 1 from fid.clients where id = public.fid_moi()) then raise exception 'Pas de carte'; end if;
  delete from fid.push_abonnements where endpoint = p_endpoint;
  insert into fid.push_abonnements (client_id, endpoint, p256dh, auth) values (public.fid_moi(), p_endpoint, p_p256dh, p_auth);
end; $$;

create or replace function public.fid_enregistrer_statuts(p_statuts jsonb)
returns void
language plpgsql security definer set search_path = fid, public, extensions as $$
declare x jsonb;
begin
  if not public.fid_is_gerant() then raise exception 'Réservé au gérant'; end if;
  if jsonb_array_length(p_statuts) = 0 then raise exception 'Il faut au moins un statut'; end if;
  if not exists (select 1 from jsonb_array_elements(p_statuts) e where (e->>'seuil')::int = 0) then
    raise exception 'Le premier statut doit commencer à 0 point';
  end if;
  perform set_config('fds.silence', 'on', true);
  delete from fid.statuts
   where id not in (select (e->>'id')::int from jsonb_array_elements(p_statuts) e where e ? 'id' and e->>'id' is not null);
  update fid.statuts set nom = '~' || id || '~' || nom, seuil = 1000000 + id
   where id in (select (e->>'id')::int from jsonb_array_elements(p_statuts) e where e->>'id' is not null);
  for x in select * from jsonb_array_elements(p_statuts) loop
    if x->>'id' is not null then
      update fid.statuts set nom = x->>'nom', seuil = (x->>'seuil')::int, avantage = nullif(x->>'avantage','')
       where id = (x->>'id')::int;
    else
      insert into fid.statuts (nom, seuil, avantage) values (x->>'nom', (x->>'seuil')::int, nullif(x->>'avantage',''));
    end if;
  end loop;
  update fid.clients c set statut = fid.statut_pour(fid.points_cumules(c.id)) where c.id is not null;
  perform set_config('fds.silence', 'off', true);
end;
$$;

create or replace function public.fid_etat_notif_client(p_client uuid)
returns json
language plpgsql stable security definer set search_path = fid, public, extensions as $$
begin
  if not public.fid_is_gerant() then raise exception 'Réservé au gérant'; end if;
  return json_build_object(
    'notif', exists (select 1 from fid.push_abonnements where client_id = p_client),
    'annonces', coalesce((select consent_push_promo from fid.clients where id = p_client), false),
    'derniere', (select max(envoye_le) from fid.notifications_envoyees where client_id = p_client));
end; $$;

create or replace function public.fid_historique_client(p_client uuid)
returns TABLE(quand timestamp with time zone, quoi text, detail text, points integer)
language plpgsql stable security definer set search_path = fid, public, extensions as $$
#variable_conflict use_column
begin
  if not public.fid_is_gerant() then raise exception 'Réservé au gérant'; end if;
  return query
  select * from (
    select m.created_at, m.motif,
           coalesce(m.libelle, case when m.montant_eur is not null then to_char(m.montant_eur, 'FM999990.00') || ' €' else '' end),
           m.points
      from fid.mouvements_points m where m.client_id = p_client
    union all
    select ca.servi_le, 'cafe_abonnement', ca.boisson, 0
      from fid.cafes_abonnement ca where ca.client_id = p_client
  ) h order by 1 desc limit 50;
end;
$$;

create or replace function public.fid_liste_clients()
returns TABLE(id uuid, prenom text, nom text, email text, telephone text, date_naissance date, statut text, consent_sms_promo boolean, inscrit_le timestamp with time zone, points bigint, abonnement text, abonnement_fin date, nb_venues bigint, derniere_venue date, cafes_ce_mois bigint, depense_totale numeric)
language plpgsql stable security definer set search_path = fid, public, extensions as $$
#variable_conflict use_column
begin
  if not public.fid_is_gerant() then
    raise exception 'Réservé au gérant';
  end if;

  return query
  with venues as (
    select client_id, jour from cafes_abonnement
    union
    select client_id, (created_at at time zone 'Europe/Paris')::date
      from mouvements_points where motif in ('achat','visite')
  ),
  dernier_abo as (
    select distinct on (client_id) client_id, statut, fin_periode
    from abonnements order by client_id, created_at desc
  )
  select c.id, c.prenom, c.nom, c.email, c.telephone,
         c.date_naissance, c.statut, c.consent_sms_promo, c.created_at,
         coalesce((select sum(m.points) from mouvements_points m where m.client_id = c.id), 0)::bigint,
         case when a.statut = 'actif'
                   and a.fin_periode >= (now() at time zone 'Europe/Paris')::date then 'actif'
              when a.statut is null then 'aucun'
              else a.statut end,
         a.fin_periode,
         (select count(*) from venues v where v.client_id = c.id),
         (select max(v.jour) from venues v where v.client_id = c.id),
         (select count(*) from cafes_abonnement ca where ca.client_id = c.id
            and date_trunc('month', ca.jour) = date_trunc('month', (now() at time zone 'Europe/Paris')::date)),
         coalesce((select sum(m.montant_eur) from mouvements_points m
                    where m.client_id = c.id and m.motif = 'achat'), 0)
  from clients c
  left join dernier_abo a on a.client_id = c.id
  order by c.prenom;
end;
$$;

create or replace function public.fid_liste_groupe_annonce(p_groupe text, p_statut text DEFAULT NULL::text)
returns TABLE(client_id uuid, prenom text, nom text, statut text, notif boolean, annonces boolean)
language plpgsql stable security definer set search_path = fid, public, extensions as $$
#variable_conflict use_column
begin
  if not public.fid_is_gerant() then raise exception 'Réservé au gérant'; end if;
  return query
    select c.id, c.prenom, c.nom, c.statut,
           exists (select 1 from fid.push_abonnements a where a.client_id = c.id),
           c.consent_push_promo
      from fid.membres_groupe(p_groupe, p_statut) g join fid.clients c on c.id = g.client_id
     order by c.prenom, c.nom;
end; $$;

create or replace function public.fid_marquer_dossier_relance(p_id uuid)
returns void
language plpgsql security definer set search_path = fid, public, extensions as $$
begin
  if not public.fid_is_gerant() then raise exception 'Réservé au gérant'; end if;
  update fid.pre_inscriptions set relance_le = now() where id = p_id;
end $$;

create or replace function public.fid_marquer_prevenu(p_client uuid, p_statut text)
returns void
language plpgsql security definer set search_path = fid, public, extensions as $$
begin
  if not public.fid_is_gerant() then raise exception 'Réservé au gérant'; end if;
  insert into fid.proximite_statut (client_id, statut_vise, depuis, notifie_le) values (p_client, p_statut, now(), now())
  on conflict (client_id) do update set statut_vise = excluded.statut_vise, notifie_le = now();
end; $$;

create or replace function public.fid_pre_inscription_infos(p_jeton text)
returns json
language sql stable security definer set search_path = fid, public, extensions as $$
  select coalesce(
    (select json_build_object('ok', true, 'telephone', telephone) from fid.pre_inscriptions where jeton = p_jeton),
    json_build_object('ok', false, 'message', 'Lien expiré ou déjà utilisé.'));
$$;

create or replace function public.fid_statistiques()
returns json
language plpgsql stable security definer set search_path = fid, public, extensions as $$
declare r fid.reglages; v json;
begin
  if not public.fid_is_gerant() then raise exception 'Réservé au gérant'; end if;
  select * into r from fid.reglages where id = 1;
  with venues as (
    select client_id, jour from fid.cafes_abonnement
    union
    select client_id, (created_at at time zone 'Europe/Paris')::date from fid.mouvements_points where motif = 'achat'
  ),
  achats as (select * from fid.mouvements_points where motif = 'achat'),
  abonnes as (
    select distinct client_id from fid.abonnements
     where statut = 'actif' and (now() at time zone 'Europe/Paris')::date between debut and fin_periode
  ),
  derniere as (select client_id, max(jour) as d from venues group by client_id)
  select json_build_object(
    'clients',            (select count(*) from fid.clients),
    'nouveaux_30j',       (select count(*) from fid.clients where created_at > now() - interval '30 days'),
    'abonnes',            (select count(*) from abonnes),
    'ca_abonnement_mois', (select count(*) from abonnes) * r.abonnement_prix,
    'visites_30j',        (select count(*) from venues where jour > (now() at time zone 'Europe/Paris')::date - 30),
    'achats_30j',         (select count(*) from achats where created_at > now() - interval '30 days'),
    'ca_membres_30j',     (select coalesce(sum(montant_eur), 0) from achats where created_at > now() - interval '30 days'),
    'panier_moyen_30j',   (select coalesce(round(avg(montant_eur), 2), 0) from achats where created_at > now() - interval '30 days'),
    'points_gagnes_30j',  (select coalesce(sum(points), 0) from fid.mouvements_points where points > 0 and created_at > now() - interval '30 days'),
    'points_utilises_30j',(select coalesce(-sum(points), 0) from fid.mouvements_points where points < 0 and created_at > now() - interval '30 days'),
    'cadeaux_30j',        (select count(*) from fid.mouvements_points where motif = 'cadeau' and created_at > now() - interval '30 days'),
    'cafes_30j',          (select count(*) from fid.cafes_abonnement where jour > (now() at time zone 'Europe/Paris')::date - 30),
    'parrainages',        (select count(*) from fid.clients where parrain_id is not null),
    'inactifs',           (select count(*) from fid.clients c left join derniere d on d.client_id = c.id
                            where d.d is null or d.d < (now() at time zone 'Europe/Paris')::date - r.relance_jours),
    'top',                (select coalesce(json_agg(t), '[]') from (
                             select c.prenom, c.nom, sum(a.montant_eur) as depense, count(*) as achats
                               from achats a join fid.clients c on c.id = a.client_id
                              where a.created_at > now() - interval '90 days'
                              group by c.id, c.prenom, c.nom order by depense desc limit 5) t),
    'semaines',           (select coalesce(json_agg(w order by w.debut), '[]') from (
                             select g::date as debut,
                                    (select count(*) from venues v where v.jour >= g::date and v.jour < g::date + 7) as visites,
                                    (select coalesce(sum(montant_eur), 0) from achats a
                                      where (a.created_at at time zone 'Europe/Paris')::date >= g::date
                                        and (a.created_at at time zone 'Europe/Paris')::date < g::date + 7) as ca
                               from generate_series(date_trunc('week', now() at time zone 'Europe/Paris') - interval '7 weeks',
                                                    date_trunc('week', now() at time zone 'Europe/Paris'), interval '1 week') g) w)
  ) into v;
  return v;
end;
$$;

create or replace function public.fid_supprimer_dossier_a_completer(p_id uuid)
returns void
language plpgsql security definer set search_path = fid, public, extensions as $$
begin
  if not public.fid_is_gerant() then raise exception 'Réservé au gérant'; end if;
  delete from fid.pre_inscriptions where id = p_id;
end $$;

create or replace function public.fid_supprimer_push(p_endpoint text)
returns void
language sql security definer set search_path = fid, public, extensions as $$
  delete from fid.push_abonnements where endpoint = p_endpoint and client_id = public.fid_moi();
$$;

create or replace function public.fid_utiliser_cadeau(p_qr text, p_cadeau integer)
returns text
language plpgsql security definer set search_path = fid, public, extensions as $$
declare v_client uuid; v_solde bigint; c fid.cadeaux;
begin
  if not public.fid_is_staff() then raise exception 'Accès réservé à l''équipe'; end if;
  select id into v_client from fid.clients where qr_token = p_qr;
  if v_client is null then return 'Carte inconnue'; end if;
  select * into c from fid.cadeaux where id = p_cadeau and actif;
  if c.id is null then return 'Cadeau indisponible'; end if;
  perform 1 from fid.clients where id = v_client for update;
  select coalesce(sum(points), 0) into v_solde from fid.mouvements_points where client_id = v_client;
  if v_solde < c.cout_points then return 'Pas assez de points (' || v_solde || ' / ' || c.cout_points || ')'; end if;
  insert into fid.mouvements_points (client_id, points, motif, libelle, saisi_par)
  values (v_client, -c.cout_points, 'cadeau', c.libelle, auth.uid());
  return 'OK';
end;
$$;

create or replace function public.fid_valider_cafe(p_qr text, p_boisson text)
returns text
language plpgsql security definer set search_path = fid, public, extensions as $$
declare
  v_client uuid;
  v_now    timestamp := now() at time zone 'Europe/Paris';
  v_heure  time := v_now::time;
  r fid.reglages;
begin
  if not public.fid_is_staff() then raise exception 'Accès réservé à l''équipe'; end if;
  select * into r from fid.reglages where id = 1;
  if not r.abonnement_actif then return 'Abonnement café en pause'; end if;
  if not (p_boisson = any(r.abonnement_boissons)) then return 'Boisson non incluse'; end if;

  select id into v_client from clients where qr_token = p_qr;
  if v_client is null then return 'Carte inconnue'; end if;

  if not exists (select 1 from abonnements
                 where client_id = v_client and statut = 'actif'
                   and v_now::date between debut and fin_periode) then
    return 'Pas d''abonnement actif';
  end if;

  if not ((v_heure >= r.creneau1_debut and v_heure < r.creneau1_fin)
       or (r.creneau2_actif and v_heure >= r.creneau2_debut and v_heure < r.creneau2_fin)) then
    return 'Hors créneau (' || to_char(r.creneau1_debut,'HH24"h"MI') || '–' || to_char(r.creneau1_fin,'HH24"h"MI')
           || case when r.creneau2_actif then ' / ' || to_char(r.creneau2_debut,'HH24"h"MI') || '–' || to_char(r.creneau2_fin,'HH24"h"MI') else '' end || ')';
  end if;

  begin
    insert into cafes_abonnement (client_id, jour, boisson, servi_par)
    values (v_client, v_now::date, p_boisson, auth.uid());
  exception when unique_violation then
    return 'Café du jour déjà pris';
  end;

  update clients set derniere_visite = now() where id = v_client;
  return 'OK';
end;
$$;

-- Nom, adresse et réglages publics du programme (avant connexion)
create or replace function public.fid_public() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('code', code, 'nom', nom, 'programme', programme, 'adresse', adresse, 'email', email_contact, 'actif', programme_actif)
  from fid_reglages where owner_id = public.fid_etab();
$$;

-- Première ouverture sur un téléphone : relie la carte créée au comptoir ou à la caisse au compte du client.
-- Seulement si l'adresse vient d'être prouvée par un lien reçu par e-mail (jamais par un simple mot de passe).
create or replace function public.fid_relier_carte() returns boolean
language plpgsql security definer set search_path = public as $$
declare m text; prouve boolean;
begin
  if auth.uid() is null or public.fid_moi() is not null then return false; end if;
  select coalesce(bool_or(x->>'method' in ('otp', 'magiclink', 'email/signup', 'recovery')), false) into prouve
    from jsonb_array_elements(coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb->'amr', '[]'::jsonb)) x;
  if not prouve then return false; end if;
  select lower(email) into m from auth.users where id = auth.uid();
  update fid_clients set user_id = auth.uid() where owner_id = public.fid_etab() and user_id is null and lower(email) = m;
  return found;
end $$;

-- Le client supprime sa carte ; son compte part avec, sauf s'il sert ailleurs (salarié, gérant, carte d'un autre restaurant)
create or replace function public.fid_supprimer_mon_compte() returns text
language plpgsql security definer set search_path = public, auth as $$
declare c uuid := public.fid_moi(); u uuid := auth.uid();
begin
  if u is null then return 'Non connecté'; end if;
  if c is null then return 'Aucune carte à supprimer'; end if;
  if exists (select 1 from fid_abonnements where client_id = c and statut in ('actif', 'impaye') and resiliation_demandee_le is null
      and fin_periode >= (now() at time zone 'Europe/Paris')::date) then
    return 'Résilie d''abord ton abonnement café'; end if;
  delete from fid_clients where id = c;      -- points, cafés et notifications suivent (cascade)
  if exists (select 1 from auth.users where id = u and raw_app_meta_data ? 'fidele')
     and not exists (select 1 from fid_clients where user_id = u) and not exists (select 1 from employees where user_id = u)
     and not exists (select 1 from etablissements where owner_id = u) then
    delete from auth.users where id = u; end if;
  return 'OK';
end $$;

-- Ouvre le programme pour un restaurant (gérant) et le relie tout de suite à sa caisse
create or replace function public.fid_ouvrir_programme(p_code text, p_nom text, p_programme text, p_adresse text default '') returns json
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); v_code text := lower(trim(coalesce(p_code, '')));
begin
  if o is null or not public.est_admin() then raise exception 'Réservé au gérant'; end if;
  if v_code !~ '^[a-z0-9-]{3,40}$' then raise exception 'Adresse du programme : 3 à 40 lettres minuscules, chiffres ou tirets.'; end if;
  if exists (select 1 from fid_reglages where code = v_code and owner_id <> o) then raise exception 'Cette adresse est déjà prise.'; end if;
  perform fid.installer(o, v_code, p_nom, p_programme, p_adresse);
  return (select json_build_object('code', code, 'nom', nom, 'programme', programme) from fid_reglages where owner_id = o);
end $$;
create or replace function fid.installer(p_owner uuid, p_code text, p_nom text, p_programme text, p_adresse text) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into fid_reglages (owner_id, code, nom, programme, adresse)
  values (p_owner, p_code, coalesce(nullif(left(trim(p_nom), 60), ''), 'Le restaurant'), coalesce(nullif(left(trim(p_programme), 60), ''), 'Les Fidèles'), left(coalesce(trim(p_adresse), ''), 160))
  on conflict (owner_id) do nothing;
  insert into fid_reglages_prives (owner_id) values (p_owner) on conflict do nothing;
  if not exists (select 1 from fid_statuts where owner_id = p_owner) then
    insert into fid_statuts (owner_id, nom, seuil) values (p_owner, 'Habitué', 0), (p_owner, 'Fidèle', 300), (p_owner, 'Pilier', 1000); end if;
  insert into caisse_fidelite (owner_id, url, cle_api, code, locale) values (p_owner, 'locale', 'locale', 'locale', true) on conflict (owner_id) do nothing;
end $$;

-- ------------------------------------------------------------------ 7. Réservé aux fonctions serveur (service_role)
create or replace function public.fid_demarrer_abonnement(p_client uuid, p_customer text, p_subscription text, p_execution_immediate boolean)
returns void
language plpgsql security definer set search_path = fid, public, extensions as $$
declare v_auj date := (now() at time zone 'Europe/Paris')::date; v_pts int; v_jours int;
begin
  perform fid.contexte((select owner_id from public.fid_clients where id = p_client));
  if exists (select 1 from fid.abonnements where stripe_subscription_id = p_subscription) then return; end if;
  insert into fid.abonnements (client_id, stripe_customer_id, stripe_subscription_id, statut, debut, fin_periode,
                                  execution_immediate, cgv_acceptees_le)
  -- sans demande expresse, le service ne démarre qu'après le délai de rétractation de 14 jours (art. L221-25)
  values (p_client, p_customer, p_subscription, 'actif', case when p_execution_immediate then v_auj else v_auj + 14 end,
          (date_trunc('month', v_auj) + interval '1 month - 1 day')::date, p_execution_immediate, now());
  -- Points pour les jours déjà écoulés du mois (CGV art. 4)
  select points_prorata_jour into v_pts from fid.reglages where id = 1;
  v_jours := extract(day from v_auj)::int - 1;
  if coalesce(v_pts, 0) > 0 and v_jours > 0 then
    insert into fid.mouvements_points (client_id, points, motif, libelle)
    values (p_client, v_pts * v_jours, 'prorata_abonnement', v_jours || ' jour' || case when v_jours > 1 then 's' else '' end || ' déjà écoulé' || case when v_jours > 1 then 's' else '' end);
  end if;
end; $$;

create or replace function public.fid_destinataires(p_owner uuid, p_groupe text, p_statut text default null) returns table (client_id uuid)
language plpgsql security definer set search_path = fid, public as $$
begin
  perform fid.contexte(p_owner);
  return query select d.client_id from fid.destinataires_annonce(p_groupe, p_statut) d;
end $$;
create or replace function fid.preparer_notifs_auto()
returns TABLE(client_id uuid, prenom text, statut_vise text, manque bigint)
language plpgsql security definer set search_path = fid, public, extensions as $$
#variable_conflict use_column
declare v_actif boolean; v_seuil int; v_delai int; v_heure int;
begin
  select notif_auto_actif, notif_seuil_points, notif_delai_heures into v_actif, v_seuil, v_delai
    from fid.reglages where id = 1;
  drop table if exists _proches;
  create temp table _proches on commit drop as
    select x.id, x.prenom, s.nom as vise, (s.seuil - x.cumul)::bigint as manque
      from (select c.id, c.prenom, fid.points_cumules(c.id) as cumul from fid.clients c) x
      cross join lateral (select nom, seuil from fid.statuts st where st.seuil > x.cumul order by st.seuil limit 1) s
     where s.seuil - x.cumul <= v_seuil;
  delete from fid.proximite_statut p
   where not exists (select 1 from _proches q where q.id = p.client_id and q.vise = p.statut_vise);
  insert into fid.proximite_statut (client_id, statut_vise, depuis)
    select id, vise, now() from _proches on conflict (client_id) do nothing;

  -- envois seulement entre 10 h et 20 h (heure de Paris)
  v_heure := extract(hour from now() at time zone 'Europe/Paris');
  if not v_actif or v_heure < 10 or v_heure >= 20 then return; end if;

  return query
    select q.id, q.prenom, q.vise, q.manque
      from _proches q join fid.proximite_statut p on p.client_id = q.id
     where p.notifie_le is null
       and p.depuis <= now() - make_interval(hours => v_delai)
       and exists (select 1 from fid.push_abonnements a where a.client_id = q.id);
end; $$;

create or replace function public.fid_notifs_auto() returns table (owner_id uuid, client_id uuid, prenom text, statut_vise text, manque bigint)
language plpgsql security definer set search_path = fid, public as $$
#variable_conflict use_column
declare o uuid;
begin
  for o in select r.owner_id from public.fid_reglages r loop
    perform fid.contexte(o);
    return query select o, n.client_id, n.prenom, n.statut_vise, n.manque from fid.preparer_notifs_auto() n;
  end loop;
end $$;

-- ------------------------------------------------------------------ 8. Liaison directe avec la caisse (plus de détour par internet)
alter table public.caisse_fidelite add column if not exists locale boolean not null default false;
create or replace function fid.pont_caisse_jeton(p_qr text) returns text language sql immutable as $$
  select lower(substring(coalesce(p_qr, '') from '([0-9a-fA-F]{32})')); $$;
create or replace function fid.caisse_ping()
returns json
language plpgsql security definer set search_path = fid, public, extensions as $$
declare r reglages;
begin
  select * into r from reglages where id = 1;
  return json_build_object('ok', true, 'programme_actif', r.programme_actif, 'points_par_euro', r.points_par_euro,
    'points_par_visite', r.points_par_visite, 'abonnement_actif', r.abonnement_actif, 'clients', (select count(*) from clients));
end $$;

create or replace function fid.caisse_fiche(p_qr text)
returns json
language plpgsql security definer set search_path = fid, public, extensions as $$
declare r reglages; c clients; solde bigint; maintenant timestamp := now() at time zone 'Europe/Paris'; h time := (now() at time zone 'Europe/Paris')::time;
  prochain statuts;
begin
  select * into r from reglages where id = 1;
  select * into c from clients where qr_token = pont_caisse_jeton(p_qr);
  if c.id is null then return json_build_object('ok', false, 'message', 'Carte inconnue.'); end if;
  select coalesce(sum(points), 0) into solde from mouvements_points where client_id = c.id;
  select * into prochain from statuts where seuil > points_cumules(c.id) order by seuil limit 1;
  return json_build_object('ok', true, 'jeton', c.qr_token, 'prenom', c.prenom, 'initiale', left(coalesce(c.nom, ''), 1),
    'statut', c.statut, 'points', solde,
    'prochain_statut', prochain.nom, 'manque', case when prochain.id is not null then prochain.seuil - points_cumules(c.id) end,
    'programme_actif', r.programme_actif, 'points_par_euro', r.points_par_euro,
    'abonnement', json_build_object(
      'actif', exists (select 1 from abonnements where client_id = c.id and statut = 'actif' and maintenant::date between debut and fin_periode),
      'cafe_pris', exists (select 1 from cafes_abonnement where client_id = c.id and jour = maintenant::date),
      'boissons', r.abonnement_boissons,
      'creneau', (h >= r.creneau1_debut and h < r.creneau1_fin) or (r.creneau2_actif and h >= r.creneau2_debut and h < r.creneau2_fin),
      'creneaux', to_char(r.creneau1_debut, 'HH24"h"MI') || '–' || to_char(r.creneau1_fin, 'HH24"h"MI')
        || case when r.creneau2_actif then ' / ' || to_char(r.creneau2_debut, 'HH24"h"MI') || '–' || to_char(r.creneau2_fin, 'HH24"h"MI') else '' end),
    'anniversaire', case when r.anniversaire_actif and c.date_naissance is not null
        and to_char(c.date_naissance, 'MMDD') = to_char(maintenant, 'MMDD') then coalesce(r.anniversaire_offre, 'Anniversaire') end,
    'cadeaux', (select coalesce(json_agg(json_build_object('id', id, 'libelle', libelle, 'cout', cout_points, 'possible', cout_points <= solde) order by cout_points), '[]'::json)
      from cadeaux where actif));
end $$;

create or replace function fid.caisse_crediter(p_qr text, p_montant numeric, p_ref text)
returns json
language plpgsql security definer set search_path = fid, public, extensions as $$
declare j text := pont_caisse_jeton(p_qr); pts int; cid uuid;
begin
  pts := public.fid_crediter_achat(j, p_montant);
  select id into cid from clients where qr_token = j;
  update mouvements_points set libelle = left('Caisse · ' || coalesce(p_ref, ''), 80)
    where client_id = cid and motif = 'achat' and libelle is null and created_at >= now();
  return json_build_object('ok', true, 'points', pts, 'solde', (select coalesce(sum(points), 0) from mouvements_points where client_id = cid),
    'statut', (select statut from clients where id = cid));
end $$;

create or replace function fid.caisse_crediter_une_fois(p_qr text, p_montant numeric, p_ref text)
returns json
language plpgsql security definer set search_path = fid, public, extensions as $$
declare cid uuid; deja int; etiquette text := left('Caisse · ' || coalesce(p_ref, ''), 80);
begin
  if coalesce(trim(p_ref), '') = '' then raise exception 'Numéro de ticket manquant.'; end if;
  select id into cid from clients where qr_token = pont_caisse_jeton(p_qr);
  if cid is null then raise exception 'Carte inconnue.'; end if;
  perform pg_advisory_xact_lock(hashtext(cid::text || etiquette));   -- deux envois au même instant passent l'un après l'autre
  select points into deja from mouvements_points where client_id = cid and motif = 'achat' and libelle = etiquette order by created_at limit 1;
  if found then
    return json_build_object('ok', true, 'deja', true, 'points', deja, 'solde', (select coalesce(sum(points), 0) from mouvements_points where client_id = cid),
      'statut', (select statut from clients where id = cid));
  end if;
  return caisse_crediter(p_qr, p_montant, p_ref);
end $$;

create or replace function fid.caisse_debiter(p_qr text, p_points integer, p_ref text)
returns json
language plpgsql security definer set search_path = fid, public, extensions as $$
declare u uuid; cid uuid;
begin
  select id into cid from clients where qr_token = pont_caisse_jeton(p_qr);
  if cid is null then return json_build_object('ok', false, 'message', 'Carte inconnue.'); end if;
  if coalesce(p_points, 0) <= 0 then return json_build_object('ok', true, 'points', 0); end if;
  insert into mouvements_points (client_id, points, motif, libelle, saisi_par) values (cid, -p_points, 'correction', left('Avoir caisse · ' || coalesce(p_ref, ''), 80), u);
  return json_build_object('ok', true, 'points', -p_points);
end $$;

create or replace function fid.caisse_cafe(p_qr text, p_boisson text)
returns text
language plpgsql security definer set search_path = fid, public, extensions as $$
begin
  return public.fid_valider_cafe(pont_caisse_jeton(p_qr), p_boisson);
end $$;

create or replace function fid.caisse_cadeau(p_qr text, p_cadeau integer)
returns text
language plpgsql security definer set search_path = fid, public, extensions as $$
begin
  return public.fid_utiliser_cadeau(pont_caisse_jeton(p_qr), p_cadeau);
end $$;

create or replace function fid.caisse_bon_creer(p_hash text, p_montant numeric, p_ref text, p_jours integer)
returns json
language plpgsql security definer set search_path = fid, public, extensions as $$
begin
  if coalesce(p_hash, '') !~ '^[0-9a-f]{64}$' then raise exception 'Bon invalide.'; end if;
  if coalesce(p_montant, 0) <= 0 then raise exception 'Montant invalide.'; end if;
  insert into bons_ticket (code_hash, montant, ref, expire_le)
  values (p_hash, p_montant, left(coalesce(p_ref, ''), 60), now() + make_interval(days => greatest(1, least(30, coalesce(p_jours, 7)))))
  on conflict (code_hash) do nothing;
  return json_build_object('ok', true, 'expire_le', (select expire_le from bons_ticket where code_hash = p_hash));
end $$;

create or replace function fid.caisse_bon_annuler(p_hash text, p_ref text)
returns json
language plpgsql security definer set search_path = fid, public, extensions as $$
declare u uuid; b bons_ticket;
begin
  select * into b from bons_ticket where code_hash = p_hash for update;
  if b.code_hash is null or b.annule_le is not null then return json_build_object('ok', true, 'points', 0); end if;
  update bons_ticket set annule_le = now() where code_hash = p_hash;
  if b.utilise_le is not null and coalesce(b.points, 0) > 0 and b.client_id is not null then
    insert into mouvements_points (client_id, points, motif, libelle, saisi_par)
    values (b.client_id, -b.points, 'correction', left('Avoir caisse · ' || coalesce(p_ref, b.ref), 80), u);
    return json_build_object('ok', true, 'points', -b.points);
  end if;
  return json_build_object('ok', true, 'points', 0);
end $$;

create or replace function fid.caisse_chercher(p_texte text)
returns json
language plpgsql security definer set search_path = fid, public, extensions as $$
declare t text := lower(trim(coalesce(p_texte, ''))); chiffres text := regexp_replace(coalesce(p_texte, ''), '\D', '', 'g');
begin
  if char_length(t) < 3 then return '[]'::json; end if;
  return coalesce((select json_agg(json_build_object('jeton', c.qr_token, 'prenom', c.prenom, 'nom', coalesce(c.nom, ''),
      'tel_fin', right(regexp_replace(coalesce(c.telephone, ''), '\D', '', 'g'), 2), 'statut', c.statut) order by c.prenom, c.nom)
    from (select * from clients c
          where (char_length(chiffres) >= 6 and regexp_replace(coalesce(c.telephone, ''), '\D', '', 'g') like '%' || right(chiffres, 9))
             or (char_length(chiffres) < 6 and (lower(c.prenom || ' ' || coalesce(c.nom, '')) like '%' || t || '%'
                                              or lower(coalesce(c.nom, '') || ' ' || c.prenom) like '%' || t || '%'))
          order by c.prenom, c.nom limit 8) c), '[]'::json);
end $$;

-- Carte créée par l'équipe ou depuis le ticket : consentements cochés par le client, pas de doublon
create or replace function fid.creer_carte(d jsonb) returns json
language plpgsql security definer set search_path = fid, public as $$
declare v_prenom text := left(trim(coalesce(d->>'prenom', '')), 40); v_email text := lower(left(trim(coalesce(d->>'email', '')), 120));
  v_tel text := nullif(left(regexp_replace(coalesce(d->>'telephone', ''), '[^0-9+]', '', 'g'), 20), ''); v_naiss date; v_sms boolean; c public.fid_clients;
begin
  if v_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' then return json_build_object('ok', false, 'message', 'Adresse e-mail invalide.'); end if;
  select * into c from public.fid_clients where owner_id = public.fid_etab() and lower(email) = v_email;
  if c.id is not null then return json_build_object('ok', true, 'deja', true, 'prenom', c.prenom, 'qr', c.qr_token, 'email', v_email,
    'message', c.prenom || ' a déjà une carte : elle est ajoutée.'); end if;
  if v_prenom = '' then return json_build_object('ok', false, 'message', 'Le prénom est obligatoire.'); end if;
  if not coalesce((d->>'majeur')::boolean, false) then return json_build_object('ok', false, 'message', 'Le programme est réservé aux personnes majeures.'); end if;
  if not coalesce((d->>'cgu')::boolean, false) then return json_build_object('ok', false, 'message', 'Le client doit accepter le règlement du programme.'); end if;
  if coalesce(d->>'date_naissance', '') ~ '^\d{4}-\d{2}-\d{2}$' then v_naiss := (d->>'date_naissance')::date; end if;
  if v_tel is not null and exists (select 1 from fid.clients where fid.tel_normalise(telephone) = fid.tel_normalise(v_tel)) then
    return json_build_object('ok', false, 'message', 'Ce numéro est déjà relié à une autre carte.'); end if;
  v_sms := coalesce((d->>'consent_sms')::boolean, false) and v_tel is not null;
  insert into public.fid_clients (prenom, nom, email, telephone, date_naissance, cgu_acceptees_le, consent_sms_promo, consent_sms_promo_le)
  values (v_prenom, nullif(left(trim(coalesce(d->>'nom', '')), 40), ''), v_email, v_tel, v_naiss, now(), v_sms, case when v_sms then now() end)
  returning * into c;
  return json_build_object('ok', true, 'deja', false, 'prenom', c.prenom, 'qr', c.qr_token, 'email', v_email, 'message', 'Carte de ' || c.prenom || ' créée.');
end $$;

create or replace function fid.pont(p_owner uuid, p_fonction text, c jsonb) returns jsonb
language plpgsql security definer set search_path = fid, public as $$
declare avant text; r jsonb;
begin
  if not exists (select 1 from public.fid_reglages where owner_id = p_owner) then raise exception 'Le programme de fidélité n''est pas ouvert.'; end if;
  avant := fid.contexte(p_owner); perform set_config('fid.pont', 'on', true);
  r := case p_fonction
    when 'caisse_ping' then fid.caisse_ping()::jsonb
    when 'caisse_fiche' then fid.caisse_fiche(c->>'p_qr')::jsonb
    when 'caisse_chercher' then fid.caisse_chercher(c->>'p_texte')::jsonb
    when 'caisse_crediter' then fid.caisse_crediter(c->>'p_qr', (c->>'p_montant')::numeric, c->>'p_ref')::jsonb
    when 'caisse_crediter_une_fois' then fid.caisse_crediter_une_fois(c->>'p_qr', (c->>'p_montant')::numeric, c->>'p_ref')::jsonb
    when 'caisse_debiter' then fid.caisse_debiter(c->>'p_qr', (c->>'p_points')::int, c->>'p_ref')::jsonb
    when 'caisse_cafe' then to_jsonb(fid.caisse_cafe(c->>'p_qr', c->>'p_boisson'))
    when 'caisse_cadeau' then to_jsonb(fid.caisse_cadeau(c->>'p_qr', (c->>'p_cadeau')::int))
    when 'caisse_bon_creer' then fid.caisse_bon_creer(c->>'p_hash', (c->>'p_montant')::numeric, c->>'p_ref', (c->>'p_jours')::int)::jsonb
    when 'caisse_bon_annuler' then fid.caisse_bon_annuler(c->>'p_hash', c->>'p_ref')::jsonb
    when 'creer_carte' then fid.creer_carte(c)::jsonb end;
  if r is null then raise exception 'Fonction fidélité inconnue (%).', p_fonction; end if;
  perform set_config('fid.pont', '', true); perform fid.contexte(nullif(avant, '')::uuid);
  return r;                                                             -- en cas d'erreur, la base remet elle-même le contexte
end $$;

-- Même porte d'entrée pour la caisse : directe si le programme est sur la base commune, par internet sinon (retour arrière possible)
create or replace function public.caisse_fidelite_appel(p_owner uuid, p_fonction text, p_corps jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare l caisse_fidelite; rep extensions.http_response; res jsonb;
begin
  select * into l from caisse_fidelite where owner_id = p_owner and actif;
  if l.owner_id is null or l.url = '' or l.cle_api = '' or l.code = '' then
    raise exception 'FIDELITE: La liaison avec l''appli fidélité n''est pas configurée (espace gérant › Réglages).'; end if;
  if l.locale then
    begin return fid.pont(p_owner, p_fonction, coalesce(p_corps, '{}'::jsonb));
    exception when others then raise exception 'FIDELITE: %', sqlerrm; end;
  end if;
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', coalesce(nullif(current_setting('caisse.delai_fidelite', true), ''), '2000'));
  begin
    rep := extensions.http(('POST', rtrim(l.url, '/') || '/rest/v1/rpc/' || p_fonction,
      array[extensions.http_header('apikey', l.cle_api)], 'application/json',
      (coalesce(p_corps, '{}'::jsonb) || jsonb_build_object('p_code', l.code))::text)::extensions.http_request);
  exception when others then
    raise exception 'FIDELITE: Appli fidélité injoignable (%).', sqlerrm;
  end;
  begin res := rep.content::jsonb; exception when others then res := to_jsonb(rep.content); end;
  if rep.status >= 300 then raise exception 'FIDELITE: %', coalesce(res->>'message', 'erreur ' || rep.status); end if;
  return res;
end $$;

create or replace function public.caisse_fidelite_etat() returns json
language plpgsql security definer set search_path = public as $$
declare proprio uuid := public.mon_etablissement(); l caisse_fidelite;
begin
  if proprio is null or not public.peut_gerer() then raise exception 'Accès refusé.'; end if;
  select * into l from caisse_fidelite where owner_id = proprio;
  return json_build_object('url', case when l.locale then '' else coalesce(l.url, '') end, 'cle_api', coalesce(l.cle_api, '') <> '', 'code', coalesce(l.code, '') <> '',
    'actif', coalesce(l.actif, false), 'locale', coalesce(l.locale, false),
    'erreurs_7j', (select count(*) from caisse_fidelite_ops where owner_id = proprio and statut = 'erreur' and cree_le > now() - interval '7 days'));
end $$;

-- Nouveau fidèle depuis la caisse (caisse_v21.sql) : directement dans la base ; la caisse envoie ensuite l'e-mail (« email » dans la réponse)
do $$ begin
  if to_regprocedure('public.caisse_client_creer(text,text,uuid,jsonb)') is not null and to_regprocedure('public.caisse_client_creer_distant(text,text,uuid,jsonb)') is null then
    alter function public.caisse_client_creer(text, text, uuid, jsonb) rename to caisse_client_creer_distant; end if;
end $$;
create or replace function public.caisse_client_creer(p_token text, p_op text, p_commande uuid, p_donnees jsonb) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; res jsonb; r jsonb;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not exists (select 1 from caisse_fidelite where owner_id = x.owner and actif and locale) then
    return caisse_client_creer_distant(p_token, p_op, p_commande, p_donnees); end if;
  if p_commande is not null and not exists (select 1 from caisse_commandes where id = p_commande and owner_id = x.owner and statut = 'ouverte') then
    raise exception 'Commande introuvable ou déjà réglée.'; end if;
  res := caisse_fidelite_appel(x.owner, 'creer_carte', p_donnees);
  if not coalesce((res->>'ok')::boolean, false) then raise exception 'FIDELITE: %', res->>'message'; end if;
  perform caisse_journaliser(x.owner, 'fidele_cree', format('Carte fidélité %s : %s', case when (res->>'deja')::boolean then 'existante ajoutée' else 'créée' end, res->>'prenom'),
    x.employe_nom, x.appareil_nom, '{}'::jsonb);
  r := jsonb_build_object('message', res->>'message', 'email', case when not (res->>'deja')::boolean then res->>'email' end,
    'etab', (select code from fid_reglages where owner_id = x.owner));
  if p_commande is null then return r::json; end if;
  return (caisse_client_scanner(p_token, p_op, p_commande, res->>'qr')::jsonb || r)::json;
end $$;

-- QR « points de ce repas » imprimé sur la note : le code du ticket (80 bits au hasard) sert de preuve d'achat
create or replace function public.fid_bon(p_bon text, p_donnees jsonb default null) returns json
language plpgsql security definer set search_path = fid, public, extensions as $$
declare b public.fid_bons_ticket; r public.fid_reglages; c json; cid uuid; pts int; v text := lower(trim(coalesce(p_bon, ''))); etat text;
begin
  if v !~ '^[0-9a-f]{20}$' then return json_build_object('ok', false, 'etat', 'inconnu', 'message', 'Ce QR code n''est pas reconnu. Vérifiez que vous avez bien scanné le QR de votre note.'); end if;
  select * into b from public.fid_bons_ticket where code_hash = encode(digest(v, 'sha256'), 'hex') for update;
  etat := case when b.code_hash is null then 'inconnu' when b.annule_le is not null then 'annule' when b.utilise_le is not null then 'utilise' when b.expire_le < now() then 'expire' else 'ok' end;
  if etat <> 'ok' then return json_build_object('ok', false, 'etat', etat, 'message', case etat
    when 'inconnu' then 'Ce QR code n''est pas reconnu. Vérifiez que vous avez bien scanné le QR de votre note.'
    when 'annule' then 'Ce ticket a été annulé : il ne donne pas de points.' when 'utilise' then 'Les points de ce ticket ont déjà été crédités.'
    else 'Ce QR code a expiré. Pensez à scanner votre carte à la caisse lors de votre prochaine visite !' end); end if;
  select * into r from public.fid_reglages where owner_id = b.owner_id;
  if not r.programme_actif then return json_build_object('ok', false, 'etat', 'ferme', 'message', 'Le programme de fidélité est en pause pour le moment.'); end if;
  if p_donnees is null then return json_build_object('ok', true, 'etat', 'ok', 'montant', b.montant, 'expire_le', b.expire_le, 'points_par_euro', r.points_par_euro, 'etab', r.code); end if;
  perform fid.contexte(b.owner_id); perform set_config('fid.pont', 'on', true);
  c := fid.creer_carte(p_donnees);
  if not (c->>'ok')::boolean then
    perform set_config('fid.pont', '', true); perform fid.contexte(null);
    return json_build_object('ok', false, 'message', c->>'message'); end if;
  select id into cid from fid.clients where qr_token = c->>'qr';
  pts := public.fid_crediter_achat(c->>'qr', b.montant);
  update fid.mouvements_points set libelle = left('QR ticket · ' || b.ref, 80) where client_id = cid and motif = 'achat' and libelle is null and created_at >= now();
  update public.fid_bons_ticket set utilise_le = now(), client_id = cid, points = coalesce(pts, 0) where code_hash = b.code_hash;
  perform set_config('fid.pont', '', true); perform fid.contexte(null);
  -- même réponse pour une carte nouvelle ou existante : on ne révèle pas si l'e-mail était déjà client
  return json_build_object('ok', true, 'points', coalesce(pts, 0), 'etab', r.code);
end $$;

-- ------------------------------------------------------------------ 9. Règles d'accès (navigateur)
create or replace view public.fid_soldes_points with (security_invoker = true) as
  select client_id, coalesce(sum(points), 0) as solde from public.fid_mouvements_points group by client_id;
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public' and tablename like 'fid\_%' loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
  for t in select sequencename from pg_sequences where schemaname = 'public' and sequencename like 'fid\_%' loop
    execute format('revoke all on sequence public.%I from public, anon, authenticated', t); execute format('grant all on sequence public.%I to service_role', t);
  end loop;
  revoke all on public.fid_soldes_points from public, anon; grant select on public.fid_soldes_points to authenticated;
  for t in select policyname || '|' || tablename from pg_policies where schemaname = 'public' and tablename like 'fid\_%' loop
    execute format('drop policy %I on public.%I', split_part(t, '|', 1), split_part(t, '|', 2)); end loop;
  -- lecture par le client (ses lignes) ou l'équipe
  foreach t in array array['fid_mouvements_points', 'fid_abonnements'] loop
    execute format('create policy lecture on public.%I for select to authenticated using (owner_id = (select public.fid_etab()) and (client_id = (select public.fid_moi()) or (select public.fid_is_staff())))', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
grant select, update on public.fid_reglages, public.fid_reglages_prives to authenticated;
create policy lecture on public.fid_reglages for select to authenticated using (owner_id = (select public.fid_etab()));
create policy gerant on public.fid_reglages for update to authenticated using (owner_id = (select public.fid_etab()) and (select public.fid_is_gerant())) with check (owner_id = (select public.fid_etab()));
create policy gerant on public.fid_reglages_prives for all to authenticated using (owner_id = (select public.fid_etab()) and (select public.fid_is_gerant())) with check (owner_id = (select public.fid_etab()));
revoke update on public.fid_reglages from authenticated;                -- l'adresse et le propriétaire ne se changent pas d'ici
do $$ begin execute (select 'grant update (' || string_agg(quote_ident(column_name), ', ') || ') on public.fid_reglages to authenticated' from information_schema.columns
  where table_schema = 'public' and table_name = 'fid_reglages' and column_name not in ('owner_id', 'code', 'updated_at')); end $$;
grant select on public.fid_statuts to authenticated;
create policy lecture on public.fid_statuts for select to authenticated using (owner_id = (select public.fid_etab()));
grant select, insert (libelle, cout_points, actif, description), update (libelle, cout_points, actif, description), delete on public.fid_cadeaux to authenticated;
grant usage on sequence public.fid_cadeaux_id_seq to authenticated;
create policy lecture on public.fid_cadeaux for select to authenticated using (owner_id = (select public.fid_etab()));
create policy gerant on public.fid_cadeaux for all to authenticated using (owner_id = (select public.fid_etab()) and (select public.fid_is_gerant())) with check (owner_id = (select public.fid_etab()) and (select public.fid_is_gerant()));
grant select, insert (user_id, email, prenom, nom, telephone, date_naissance, cgu_acceptees_le, consent_sms_promo, consent_sms_promo_le),
  update (prenom, nom, telephone, date_naissance, consent_sms_promo, consent_sms_promo_le) on public.fid_clients to authenticated;
create policy lecture on public.fid_clients for select to authenticated using (owner_id = (select public.fid_etab()) and (user_id = (select auth.uid()) or (select public.fid_is_staff())));
create policy creation on public.fid_clients for insert to authenticated with check (owner_id = (select public.fid_etab()) and user_id = (select auth.uid()));
create policy modification on public.fid_clients for update to authenticated using (owner_id = (select public.fid_etab()) and user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, update (vu) on public.fid_changements_statut to authenticated;
create policy lecture on public.fid_changements_statut for select to authenticated using (owner_id = (select public.fid_etab()) and (client_id = (select public.fid_moi()) or (select public.fid_is_gerant())));
create policy gerant on public.fid_changements_statut for update to authenticated using (owner_id = (select public.fid_etab()) and (select public.fid_is_gerant())) with check (owner_id = (select public.fid_etab()));
grant select on public.fid_annonces to authenticated;
create policy gerant on public.fid_annonces for select to authenticated using (owner_id = (select public.fid_etab()) and (select public.fid_is_gerant()));

-- Fonctions : rien par défaut, puis seulement ce qu'il faut
do $$ declare f record; begin
  for f in select p.oid::regprocedure::text as s, n.nspname, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'fid' or (n.nspname = 'public' and p.proname like 'fid\_%') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.s);
    if f.nspname = 'public' then
      execute format('grant execute on function %s to service_role', f.s);
      if f.proname not in ('fid_demarrer_abonnement', 'fid_destinataires', 'fid_notifs_auto') then execute format('grant execute on function %s to authenticated', f.s); end if;
      if f.proname in ('fid_public', 'fid_pre_inscription_infos', 'fid_bon', 'fid_etab') then execute format('grant execute on function %s to anon', f.s); end if;
    end if;
  end loop;
end $$;
grant usage on schema fid to service_role;
grant execute on function fid.tel_normalise(text) to authenticated, service_role;    -- index du téléphone
revoke all on function public.caisse_fidelite_appel(uuid, text, jsonb) from public, anon, authenticated;
do $$ begin if to_regprocedure('public.caisse_client_creer_distant(text,text,uuid,jsonb)') is not null then
  revoke all on function public.caisse_client_creer_distant(text, text, uuid, jsonb) from public, anon, authenticated; end if; end $$;
revoke all on function public.caisse_client_creer(text, text, uuid, jsonb) from public;
grant execute on function public.caisse_client_creer(text, text, uuid, jsonb) to anon, authenticated;

-- RGPD : numéro noté au comptoir et jamais complété, effacé après 30 jours
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobname) from cron.job where jobname = 'fid-purge';
    perform cron.schedule('fid-purge', '0 3 * * *', $c$delete from public.fid_pre_inscriptions where cree_le < now() - interval '30 days'$c$);
  end if;
end $$;

select 'Les Fidèles v1 : base commune, plusieurs restaurants' as resultat;
