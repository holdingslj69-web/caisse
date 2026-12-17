-- Suite pour restaurateurs · 0001 · Socle commun
-- À appliquer sur un projet Supabase DE TEST (région UE). Ne pas appliquer en production sans relecture.
-- Principes : organisation_id + etablissement_id partout, RLS sur toutes les tables,
-- suppression logique (supprime_le), journal d'audit, aucun DELETE accordé aux utilisateurs.

-- gen_random_uuid() et sha256() sont natifs (PostgreSQL 13+ / 11+) : aucune extension requise.
create schema if not exists app;

-- ---------------------------------------------------------------- types
do $$ begin
  create type app.role_membre as enum ('gerant','directeur','manager','salarie');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------- organisations et établissements
create table if not exists public.organisations (
  id uuid primary key default gen_random_uuid(),
  raison_sociale text not null default '',
  siren text, tva_intra text, adresse text,
  cree_le timestamptz not null default now(),
  modifie_le timestamptz not null default now(),
  supprime_le timestamptz
);

create table if not exists public.etablissements (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id),
  nom text not null default '',
  adresse text, code_postal_ville text, siret text, telephone text, email text,
  fuseau text not null default 'Europe/Paris',
  convention text not null default 'HCR',
  horaires jsonb not null default '{}'::jsonb,
  reglages jsonb not null default '{}'::jsonb,          -- alertes, assistant IA, apparence…
  caisse_certifiee boolean not null default false,      -- NF525 / LNE : faux tant que non certifiée
  caisse_certificat text,
  cree_le timestamptz not null default now(),
  modifie_le timestamptz not null default now(),
  supprime_le timestamptz
);

-- ---------------------------------------------------------------- membres et droits
create table if not exists public.membres (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id),
  etablissement_id uuid not null references public.etablissements(id),
  utilisateur_id uuid not null,                         -- auth.users(id)
  role app.role_membre not null default 'salarie',
  salarie_id uuid,
  actif boolean not null default true,
  cree_le timestamptz not null default now(),
  modifie_le timestamptz not null default now(),
  supprime_le timestamptz,
  unique (etablissement_id, utilisateur_id)
);

create table if not exists public.permissions (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id),
  etablissement_id uuid not null references public.etablissements(id),
  role app.role_membre not null default 'salarie',
  module text not null default '',
  lire boolean not null default false,
  modifier boolean not null default false,
  valider boolean not null default false,
  cree_le timestamptz not null default now(),
  modifie_le timestamptz not null default now(),
  supprime_le timestamptz,
  unique (etablissement_id, role, module)
);

create table if not exists public.modules_actifs (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id),
  etablissement_id uuid not null references public.etablissements(id),
  module text not null default '',
  actif boolean not null default true,
  essai_jusquau date,
  cree_le timestamptz not null default now(),
  modifie_le timestamptz not null default now(),
  supprime_le timestamptz,
  unique (etablissement_id, module)
);

create table if not exists public.abonnements (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id),
  etablissement_id uuid not null references public.etablissements(id),
  offre text not null default 'suite-tout-inclus',
  prix_ht_centimes integer not null default 3900,       -- 39 € HT / mois / établissement
  statut text not null default 'essai',
  stripe_client_id text, stripe_abonnement_id text,
  stripe_mode text not null default 'test' check (stripe_mode = 'test'),  -- mode test uniquement à ce stade
  prochaine_echeance date,
  cree_le timestamptz not null default now(),
  modifie_le timestamptz not null default now(),
  supprime_le timestamptz
);

-- ---------------------------------------------------------------- référentiels partagés
create table if not exists public.salaries (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id),
  etablissement_id uuid not null references public.etablissements(id),
  nom text not null default '',
  poste text not null default 'Salle',
  couleur text not null default '#7a1f33',
  contrat_heures numeric not null default 35,
  taux_horaire numeric not null default 0,
  type_contrat text, categorie text, entree_le date, fin_cdd date,
  mineur boolean not null default false,
  code_pointage_hash text,                              -- code à 4 chiffres haché ; ni biométrie ni géolocalisation
  actif boolean not null default true,
  exemple boolean not null default false,
  cree_le timestamptz not null default now(),
  modifie_le timestamptz not null default now(),
  supprime_le timestamptz
);

create table if not exists public.fournisseurs (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id),
  etablissement_id uuid not null references public.etablissements(id),
  nom text not null default '', siret text, email_commande text, telephone text,
  jours_livraison text[] not null default '{}', delai_jours integer not null default 1,
  cree_le timestamptz not null default now(),
  modifie_le timestamptz not null default now(),
  supprime_le timestamptz
);

create table if not exists public.unites (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id),
  etablissement_id uuid not null references public.etablissements(id),
  code text not null default 'u', libelle text not null default 'unité',
  base text, facteur numeric not null default 1,         -- ex. bouteille = 75 cl, verre = 12,5 cl
  cree_le timestamptz not null default now(),
  modifie_le timestamptz not null default now(),
  supprime_le timestamptz
);

-- Catalogue unique : un produit acheté, un vin (détaillé dans `vins`), une boisson, un plat.
create table if not exists public.articles (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id),
  etablissement_id uuid not null references public.etablissements(id),
  type text not null default 'produit' check (type in ('produit','vin','boisson','plat','autre')),
  nom text not null default '',
  categorie text not null default '',
  unite text not null default 'u',
  taux_tva numeric not null default 10,
  prix_achat_ht numeric, prix_vente_ttc numeric,
  fournisseur_id uuid references public.fournisseurs(id),
  zone_stock text, vendu_en_caisse boolean not null default false,
  actif boolean not null default true,
  cree_le timestamptz not null default now(),
  modifie_le timestamptz not null default now(),
  supprime_le timestamptz
);

create table if not exists public.clients (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id),
  etablissement_id uuid not null references public.etablissements(id),
  nom text not null default '', email text, telephone text,
  consentement_marketing boolean not null default false,
  consentement_le timestamptz, origine text,
  allergies text,
  cree_le timestamptz not null default now(),
  modifie_le timestamptz not null default now(),
  supprime_le timestamptz
);

-- Ventes : remontées de la caisse intégrée, du connecteur Chift, d'un ticket Z photographié ou d'un fichier.
create table if not exists public.ventes (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id),
  etablissement_id uuid not null references public.etablissements(id),
  jour date not null default current_date,
  article_id uuid references public.articles(id),
  libelle text not null default '',
  quantite numeric not null default 1,
  montant_ttc numeric not null default 0,
  montant_ht numeric not null default 0,
  taux_tva numeric not null default 10,
  source text not null default 'caisse' check (source in ('caisse','chift','ticket_z','import')),
  ticket_id uuid,
  cree_le timestamptz not null default now(),
  modifie_le timestamptz not null default now(),
  supprime_le timestamptz
);

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id),
  etablissement_id uuid not null references public.etablissements(id),
  module text not null default '',
  nature text not null default 'autre',                 -- facture, ticket_z, etiquette_vin, contrat, justificatif…
  chemin_stockage text, nom_fichier text,
  conserver_jusquau date,
  cree_le timestamptz not null default now(),
  modifie_le timestamptz not null default now(),
  supprime_le timestamptz
);

-- File d'échanges entre modules : un module écrit, les autres traitent.
create table if not exists public.evenements (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id),
  etablissement_id uuid not null references public.etablissements(id),
  type text not null default '',                        -- ex. caisse.ticket, carte.publiee, facture.validee
  source text not null default '',                      -- module émetteur
  charge jsonb not null default '{}'::jsonb,
  traite_par text[] not null default '{}',
  cree_le timestamptz not null default now(),
  modifie_le timestamptz not null default now(),
  supprime_le timestamptz
);

create table if not exists public.journal_audit (
  id bigserial primary key,
  organisation_id uuid not null references public.organisations(id),
  etablissement_id uuid not null references public.etablissements(id),
  utilisateur_id uuid,
  table_nom text not null default '',
  ligne_id uuid,
  action text not null default '',
  avant jsonb, apres jsonb,
  cree_le timestamptz not null default now()
);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id),
  etablissement_id uuid not null references public.etablissements(id),
  utilisateur_id uuid,
  niveau text not null default 'info' check (niveau in ('info','alerte')),
  module text not null default '', titre text not null default '', detail text,
  lue_le timestamptz,
  cree_le timestamptz not null default now(),
  modifie_le timestamptz not null default now(),
  supprime_le timestamptz
);

create table if not exists public.indicateurs (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id),
  etablissement_id uuid not null references public.etablissements(id),
  utilisateur_id uuid,
  liste text[] not null default array['ca','masse_salariale','food_cost','note_google'],
  cree_le timestamptz not null default now(),
  modifie_le timestamptz not null default now(),
  supprime_le timestamptz
);

-- Propositions de l'IA et remontées automatiques en attente d'un geste humain.
create table if not exists public.a_valider (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id),
  etablissement_id uuid not null references public.etablissements(id),
  module text not null default '',
  titre text not null default '', detail text,
  charge jsonb not null default '{}'::jsonb,
  propose_par text not null default 'ia' check (propose_par in ('ia','auto')),
  statut text not null default 'en_attente' check (statut in ('en_attente','valide','refuse')),
  valide_par uuid, valide_le timestamptz,
  cree_le timestamptz not null default now(),
  modifie_le timestamptz not null default now(),
  supprime_le timestamptz
);

-- ---------------------------------------------------------------- fonctions de droits
create or replace function app.uid() returns uuid language sql stable as $$ select auth.uid() $$;

create or replace function app.role_dans(etab uuid) returns app.role_membre
language sql stable security definer set search_path = public, app as $$
  select m.role from public.membres m
  where m.etablissement_id = etab and m.utilisateur_id = auth.uid() and m.actif and m.supprime_le is null
$$;

create or replace function app.est_membre(etab uuid) returns boolean
language sql stable security definer set search_path = public, app as $$ select app.role_dans(etab) is not null $$;

create or replace function app.est_membre_org(org uuid) returns boolean
language sql stable security definer set search_path = public, app as $$
  select exists(select 1 from public.membres m where m.organisation_id = org and m.utilisateur_id = auth.uid() and m.actif and m.supprime_le is null)
$$;

create or replace function app.au_moins(etab uuid, mini app.role_membre) returns boolean
language sql stable security definer set search_path = public, app as $$
  -- ordre de l'enum : gerant < directeur < manager < salarie ; « au moins directeur » = gerant ou directeur
  select coalesce(app.role_dans(etab) <= mini, false)
$$;

-- Le gérant a tous les droits ; les autres rôles suivent la table permissions.
create or replace function app.peut(etab uuid, mod text, action text) returns boolean
language sql stable security definer set search_path = public, app as $$
  select case
    when app.role_dans(etab) is null then false
    when app.role_dans(etab) = 'gerant' then true
    else coalesce((
      select case action when 'lire' then p.lire when 'modifier' then p.modifier when 'valider' then p.valider else false end
      from public.permissions p
      where p.etablissement_id = etab and p.role = app.role_dans(etab) and p.module = mod and p.supprime_le is null
    ), false)
  end
$$;

-- ---------------------------------------------------------------- déclencheurs communs
create or replace function app.horodater() returns trigger language plpgsql as $$
begin new.modifie_le := now(); return new; end $$;

-- L'organisation d'une ligne est toujours celle de son établissement (empêche les incohérences).
create or replace function app.coherence_org() returns trigger
language plpgsql security definer set search_path = public, app as $$
declare o uuid;
begin
  select organisation_id into o from public.etablissements where id = new.etablissement_id;
  if o is null then raise exception 'établissement inconnu'; end if;
  new.organisation_id := o;
  if tg_op = 'UPDATE' and new.etablissement_id <> old.etablissement_id then
    raise exception 'une ligne ne change pas d''établissement';
  end if;
  return new;
end $$;

create or replace function app.auditer() returns trigger
language plpgsql security definer set search_path = public, app as $$
begin
  insert into public.journal_audit(organisation_id, etablissement_id, utilisateur_id, table_nom, ligne_id, action, avant, apres)
  values (new.organisation_id, new.etablissement_id, auth.uid(), tg_table_name, new.id, lower(tg_op),
          case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new));
  return new;
end $$;

-- Pose RLS + politiques standard sur une table de module. Aucune politique DELETE : on supprime logiquement.
create or replace function app.proteger(t regclass, mod text, audit boolean default false) returns void
language plpgsql as $$
declare n text := (select relname from pg_class where oid = t);
begin
  execute format('alter table %s enable row level security', t);
  execute format('drop policy if exists lire on %s', t);
  execute format('drop policy if exists ajouter on %s', t);
  execute format('drop policy if exists modifier on %s', t);
  execute format('create policy lire on %s for select to authenticated using (app.peut(etablissement_id, %L, ''lire''))', t, mod);
  execute format('create policy ajouter on %s for insert to authenticated with check (app.peut(etablissement_id, %L, ''modifier''))', t, mod);
  execute format('create policy modifier on %s for update to authenticated using (app.peut(etablissement_id, %L, ''modifier'')) with check (app.peut(etablissement_id, %L, ''modifier''))', t, mod, mod);
  execute format('drop trigger if exists t_org on %s', t);
  execute format('create trigger t_org before insert or update on %s for each row execute function app.coherence_org()', t);
  if exists (select 1 from information_schema.columns where table_schema='public' and table_name=n and column_name='modifie_le') then
    execute format('drop trigger if exists t_horo on %s', t);
    execute format('create trigger t_horo before update on %s for each row execute function app.horodater()', t);
  end if;
  if audit then
    execute format('drop trigger if exists t_audit on %s', t);
    execute format('create trigger t_audit after insert or update on %s for each row execute function app.auditer()', t);
  end if;
end $$;

-- ---------------------------------------------------------------- RLS du socle
alter table public.organisations enable row level security;
create policy lire on public.organisations for select to authenticated using (app.est_membre_org(id));
create policy modifier on public.organisations for update to authenticated
  using (exists(select 1 from public.etablissements e where e.organisation_id = organisations.id and app.role_dans(e.id) = 'gerant'))
  with check (exists(select 1 from public.etablissements e where e.organisation_id = organisations.id and app.role_dans(e.id) = 'gerant'));

alter table public.etablissements enable row level security;
create policy lire on public.etablissements for select to authenticated using (app.est_membre(id));
create policy modifier on public.etablissements for update to authenticated using (app.au_moins(id,'directeur')) with check (app.au_moins(id,'directeur'));
create trigger t_horo before update on public.etablissements for each row execute function app.horodater();
-- la certification de caisse ne se coche pas depuis l'appli : elle est posée par l'éditeur (service_role)
create or replace function app.garde_certif() returns trigger language plpgsql as $$
begin
  if new.caisse_certifiee is distinct from old.caisse_certifiee and current_user not in ('postgres','service_role','supabase_admin') then
    raise exception 'la certification de caisse ne peut pas être modifiée depuis l''application';
  end if; return new;
end $$;
create trigger t_certif before update on public.etablissements for each row execute function app.garde_certif();

-- membres : chacun voit sa ligne ; directeur et gérant voient l'équipe ; seul le gérant modifie.
select app.proteger('public.membres', 'equipe', true);
drop policy lire on public.membres; drop policy ajouter on public.membres; drop policy modifier on public.membres;
create policy lire on public.membres for select to authenticated using (utilisateur_id = auth.uid() or app.au_moins(etablissement_id,'directeur'));
create policy ajouter on public.membres for insert to authenticated with check (app.role_dans(etablissement_id) = 'gerant');
create policy modifier on public.membres for update to authenticated using (app.role_dans(etablissement_id) = 'gerant') with check (app.role_dans(etablissement_id) = 'gerant');

select app.proteger('public.permissions', 'equipe', true);
drop policy lire on public.permissions; drop policy ajouter on public.permissions; drop policy modifier on public.permissions;
create policy lire on public.permissions for select to authenticated using (app.est_membre(etablissement_id));
create policy ajouter on public.permissions for insert to authenticated with check (app.role_dans(etablissement_id) = 'gerant');
create policy modifier on public.permissions for update to authenticated using (app.role_dans(etablissement_id) = 'gerant') with check (app.role_dans(etablissement_id) = 'gerant');

select app.proteger('public.modules_actifs', 'reglages', true);
drop policy lire on public.modules_actifs; drop policy ajouter on public.modules_actifs; drop policy modifier on public.modules_actifs;
create policy lire on public.modules_actifs for select to authenticated using (app.est_membre(etablissement_id));
create policy ajouter on public.modules_actifs for insert to authenticated with check (app.au_moins(etablissement_id,'directeur'));
create policy modifier on public.modules_actifs for update to authenticated using (app.au_moins(etablissement_id,'directeur')) with check (app.au_moins(etablissement_id,'directeur'));

-- abonnement : lecture gérant ; écriture uniquement par le webhook Stripe (service_role)
select app.proteger('public.abonnements', 'abonnement');
drop policy lire on public.abonnements; drop policy ajouter on public.abonnements; drop policy modifier on public.abonnements;
create policy lire on public.abonnements for select to authenticated using (app.role_dans(etablissement_id) = 'gerant');

-- salariés : l'équipe (taux horaires) pour qui a le droit, sa propre fiche pour le salarié
select app.proteger('public.salaries', 'equipe', true);
drop policy lire on public.salaries;
create policy lire on public.salaries for select to authenticated using (
  app.peut(etablissement_id, 'equipe', 'lire')
  or exists(select 1 from public.membres m where m.salarie_id = salaries.id and m.utilisateur_id = auth.uid() and m.actif));

select app.proteger('public.fournisseurs', 'achats');
select app.proteger('public.unites', 'achats');
select app.proteger('public.articles', 'catalogue');
select app.proteger('public.clients', 'clients', true);
select app.proteger('public.ventes', 'ventes');
select app.proteger('public.documents', 'documents');
select app.proteger('public.evenements', 'socle');
select app.proteger('public.notifications', 'socle');
select app.proteger('public.indicateurs', 'socle');
select app.proteger('public.a_valider', 'accueil');

-- journal d'audit : lecture gérant uniquement, écriture par déclencheur uniquement
alter table public.journal_audit enable row level security;
create policy lire on public.journal_audit for select to authenticated using (app.role_dans(etablissement_id) = 'gerant');

-- ---------------------------------------------------------------- création d'un compte client
create or replace function app.permissions_par_defaut(etab uuid) returns void
language plpgsql security definer set search_path = public, app as $$
declare org uuid; m text; r app.role_membre;
  mods text[] := array['accueil','caisse','planning','equipe','factures','achats','stock','commandes','cave','hygiene','reservations','carte',
                       'devis','fideles','clients','macom','avis','compta','reglages','catalogue','ventes','documents','socle'];
begin
  select organisation_id into org from public.etablissements where id = etab;
  foreach m in array mods loop
    foreach r in array array['directeur','manager','salarie']::app.role_membre[] loop
      insert into public.permissions(organisation_id, etablissement_id, role, module, lire, modifier, valider)
      values (org, etab, r, m,
        case when r = 'salarie' then m in ('accueil','planning','caisse','hygiene','reservations','carte','socle','catalogue') else true end,
        case when r = 'directeur' then m not in ('reglages') when r = 'manager' then m not in ('reglages','equipe','compta') else m in ('caisse','hygiene','reservations') end,
        case when r = 'directeur' then m not in ('reglages','equipe') else false end)
      on conflict do nothing;
    end loop;
  end loop;
end $$;

create or replace function app.modules_par_defaut(etab uuid) returns void
language plpgsql security definer set search_path = public, app as $$
declare org uuid; m text;
begin
  select organisation_id into org from public.etablissements where id = etab;
  foreach m in array array['caisse','planning','factures','stock','commandes','cave','hygiene','reservations','carte','devis','fideles','macom','avis','compta'] loop
    insert into public.modules_actifs(organisation_id, etablissement_id, module, actif) values (org, etab, m, true) on conflict do nothing;
  end loop;
end $$;

-- Premier établissement : l'utilisateur connecté en devient gérant.
create or replace function app.creer_compte(raison text, nom_etab text) returns uuid
language plpgsql security definer set search_path = public, app as $$
declare org uuid; etab uuid;
begin
  if auth.uid() is null then raise exception 'connexion requise'; end if;
  insert into public.organisations(raison_sociale) values (raison) returning id into org;
  insert into public.etablissements(organisation_id, nom) values (org, nom_etab) returning id into etab;
  insert into public.membres(organisation_id, etablissement_id, utilisateur_id, role) values (org, etab, auth.uid(), 'gerant');
  perform app.permissions_par_defaut(etab);
  perform app.modules_par_defaut(etab);
  insert into public.abonnements(organisation_id, etablissement_id) values (org, etab);
  return etab;
end $$;

-- Établissement supplémentaire dans la même organisation (gérant uniquement).
create or replace function app.ajouter_etablissement(org uuid, nom_etab text) returns uuid
language plpgsql security definer set search_path = public, app as $$
declare etab uuid;
begin
  if not exists(select 1 from public.membres m where m.organisation_id = org and m.utilisateur_id = auth.uid() and m.role = 'gerant' and m.actif) then
    raise exception 'réservé au gérant';
  end if;
  insert into public.etablissements(organisation_id, nom) values (org, nom_etab) returning id into etab;
  insert into public.membres(organisation_id, etablissement_id, utilisateur_id, role) values (org, etab, auth.uid(), 'gerant');
  perform app.permissions_par_defaut(etab);
  perform app.modules_par_defaut(etab);
  insert into public.abonnements(organisation_id, etablissement_id) values (org, etab);
  return etab;
end $$;

-- RGPD : export complet d'un établissement (gérant), en JSON.
create or replace function app.exporter_etablissement(etab uuid) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare t record; res jsonb := '{}'::jsonb; part jsonb;
begin
  if app.role_dans(etab) is distinct from 'gerant' then raise exception 'réservé au gérant'; end if;
  for t in select c.table_name from information_schema.columns c join information_schema.tables x using (table_schema, table_name)
           where c.table_schema = 'public' and c.column_name = 'etablissement_id' and x.table_type = 'BASE TABLE' order by 1 loop
    execute format('select coalesce(jsonb_agg(to_jsonb(r)), ''[]'') from public.%I r where r.etablissement_id = $1', t.table_name) into part using etab;
    res := res || jsonb_build_object(t.table_name, part);
  end loop;
  return res;
end $$;

-- RGPD : demande de suppression. Marque tout supprimé tout de suite ; la purge définitive est faite
-- par une tâche serveur après le délai légal de conservation (caisse 6 ans, factures 10 ans).
create or replace function app.demander_suppression_etablissement(etab uuid) returns void
language plpgsql security definer set search_path = public, app as $$
declare t record;
begin
  if app.role_dans(etab) is distinct from 'gerant' then raise exception 'réservé au gérant'; end if;
  for t in select c.table_name from information_schema.columns c
           where c.table_schema = 'public' and c.column_name = 'supprime_le'
             and exists(select 1 from information_schema.columns d where d.table_schema='public' and d.table_name=c.table_name and d.column_name='etablissement_id')
             and c.table_name not like 'caisse\_%' loop
    execute format('update public.%I set supprime_le = now() where etablissement_id = $1 and supprime_le is null', t.table_name) using etab;
  end loop;
  update public.etablissements set supprime_le = now() where id = etab;
end $$;

-- ---------------------------------------------------------------- droits SQL
grant usage on schema app to authenticated;
grant execute on all functions in schema app to authenticated;
revoke all on all tables in schema public from anon;
grant select, insert, update on all tables in schema public to authenticated;
grant usage on all sequences in schema public to authenticated;
revoke insert, update on public.journal_audit from authenticated;
revoke insert, update on public.abonnements from authenticated;
