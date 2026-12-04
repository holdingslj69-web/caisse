-- =====================================================================
-- Caisse du Bistrot — v1
-- À coller dans Supabase > SQL Editor > Run, dans le MÊME projet que Schedule
-- (la caisse réutilise l'équipe de Schedule et ses codes pointeuse).
-- Ré-exécutable sans risque.
--
-- Conformité (article 286, I, 3° bis du CGI — conditions ISCA) :
--  • Inaltérabilité : tickets, clôtures et journal ne peuvent être ni modifiés
--    ni supprimés (triggers), une erreur se corrige par un avoir.
--  • Sécurisation : chaque enregistrement est chaîné au précédent (SHA-256) et
--    signé (HMAC-SHA256, clé secrète inaccessible depuis l'appli).
--  • Conservation : clôtures journalières, mensuelles et annuelles automatiques,
--    avec grand total perpétuel.
--  • Archivage : export signé d'une période (fonction caisse_archive).
-- =====================================================================

create extension if not exists pgcrypto;

-- ------------------------------------------------------------------ Paramètres
create table if not exists public.caisse_parametres (
  owner_id uuid primary key default public.mon_etablissement() references auth.users(id) on delete cascade,
  enseigne text not null default 'Le Bistrot' check (char_length(enseigne) <= 60),
  raison_sociale text not null default '' check (char_length(raison_sociale) <= 80),
  forme_capital text not null default '' check (char_length(forme_capital) <= 80),
  adresse text not null default '' check (char_length(adresse) <= 80),
  code_postal_ville text not null default '' check (char_length(code_postal_ville) <= 60),
  telephone text not null default '' check (char_length(telephone) <= 20),
  siret text not null default '' check (siret ~ '^([0-9]{14})?$'),
  rcs text not null default '' check (char_length(rcs) <= 60),
  naf text not null default '' check (char_length(naf) <= 10),
  tva_intra text not null default '' check (tva_intra ~ '^(FR[0-9A-Z]{2}[0-9]{9})?$'),
  pied_ticket text not null default 'Prix nets, service compris. Merci et à bientôt !' check (char_length(pied_ticket) <= 200),
  heure_bascule int not null default 5 check (heure_bascule between 0 and 10),
  note_auto boolean not null default true,          -- note imprimée d'office à partir de 25 € TTC
  imprimantes jsonb not null default '{}'::jsonb,   -- {"ticket":"192.168.1.50","cuisine":"…","bar":"…","https":true}
  updated_at timestamptz not null default now()
);

-- ------------------------------------------------------------------ Carte
create table if not exists public.caisse_categories (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  nom text not null check (char_length(nom) between 1 and 30),
  couleur text not null default '#2f6f4f' check (couleur ~ '^#[0-9a-fA-F]{6}$'),
  ordre int not null default 0,
  actif boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.caisse_articles (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  categorie_id uuid references public.caisse_categories(id) on delete set null,
  nom text not null check (char_length(nom) between 1 and 40),
  prix numeric(10,2) not null check (prix >= 0 and prix < 100000),
  tva numeric(4,2) not null default 10 check (tva in (0, 2.1, 5.5, 10, 20)),
  destination text not null default 'cuisine' check (destination in ('cuisine', 'bar', 'aucune')),
  couleur text check (couleur is null or couleur ~ '^#[0-9a-fA-F]{6}$'),
  ordre int not null default 0,
  actif boolean not null default true,
  ref_externe text check (char_length(ref_externe) <= 60),   -- lien futur avec Brigade
  created_at timestamptz not null default now()
);
create index if not exists caisse_articles_owner on public.caisse_articles (owner_id, categorie_id);

create table if not exists public.caisse_tables (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  nom text not null check (char_length(nom) between 1 and 12),
  salle text not null default 'Salle' check (char_length(salle) between 1 and 20),
  places int not null default 2 check (places between 1 and 40),
  ordre int not null default 0,
  actif boolean not null default true,
  created_at timestamptz not null default now()
);

-- ------------------------------------------------------------------ Appareils autorisés (iPad maître, téléphones)
create table if not exists public.caisse_appareils (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  nom text not null default 'iPad' check (char_length(nom) <= 30),
  token_hash text not null unique,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  derniere_utilisation timestamptz
);

-- Sessions serveur (après code PIN) — jamais lisibles depuis l'appli
create table if not exists public.caisse_sessions (
  id uuid primary key default gen_random_uuid(),
  appareil_id uuid not null references public.caisse_appareils(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  token_hash text not null unique,
  expire_le timestamptz not null
);

-- ------------------------------------------------------------------ Commandes en cours (données de travail)
create table if not exists public.caisse_commandes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  table_id uuid references public.caisse_tables(id) on delete set null,
  libelle text not null default '' check (char_length(libelle) <= 30),
  couverts int not null default 0 check (couverts between 0 and 99),
  statut text not null default 'ouverte' check (statut in ('ouverte', 'payee', 'abandonnee')),
  employee_id uuid references public.employees(id) on delete set null,
  appareil_id uuid references public.caisse_appareils(id) on delete set null,
  ouverte_le timestamptz not null default now(),
  fermee_le timestamptz,
  ticket_id uuid
);
create unique index if not exists caisse_une_commande_par_table on public.caisse_commandes (table_id) where statut = 'ouverte' and table_id is not null;
create index if not exists caisse_commandes_owner on public.caisse_commandes (owner_id, statut);

create table if not exists public.caisse_lignes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  commande_id uuid not null references public.caisse_commandes(id) on delete cascade,
  article_id uuid references public.caisse_articles(id) on delete set null,
  libelle text not null check (char_length(libelle) between 1 and 40),
  prix numeric(10,2) not null check (prix >= 0),
  tva numeric(4,2) not null check (tva in (0, 2.1, 5.5, 10, 20)),
  destination text not null default 'aucune',
  quantite int not null default 1 check (quantite between 1 and 999),
  remise numeric(5,2) not null default 0 check (remise between 0 and 100),
  note text not null default '' check (char_length(note) <= 60),
  statut text not null default 'active' check (statut in ('active', 'annulee')),
  motif text not null default '' check (char_length(motif) <= 80),
  employee_id uuid references public.employees(id) on delete set null,
  envoye_le timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists caisse_lignes_commande on public.caisse_lignes (commande_id);

-- ------------------------------------------------------------------ Données fiscales (inaltérables)
create table if not exists public.caisse_secrets (
  owner_id uuid primary key references auth.users(id) on delete restrict,
  cle bytea not null
);

create table if not exists public.caisse_compteurs (
  owner_id uuid primary key references auth.users(id) on delete restrict,
  ticket_num bigint not null default 0,
  ticket_hash text not null default '',
  cumul numeric(14,2) not null default 0,       -- grand total perpétuel (net)
  cumul_abs numeric(14,2) not null default 0,   -- grand total perpétuel en valeur absolue
  journal_num bigint not null default 0,
  journal_hash text not null default '',
  cloture_num bigint not null default 0,
  cloture_hash text not null default ''
);

create table if not exists public.caisse_tickets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete restrict,
  numero bigint not null,
  type text not null check (type in ('vente', 'avoir')),
  jour date not null,
  cree_le timestamptz not null,
  appareil_nom text not null default '',
  employee_id uuid,
  employe_nom text not null default '',
  commande_id uuid,
  table_nom text not null default '',
  couverts int not null default 0,
  lignes jsonb not null,
  total_ttc numeric(12,2) not null,
  total_ht numeric(12,2) not null,
  total_tva numeric(12,2) not null,
  detail_tva jsonb not null,
  reglements jsonb not null,
  rendu numeric(12,2) not null default 0,
  ticket_origine uuid,
  motif text not null default '',
  cumul numeric(14,2) not null,
  cumul_abs numeric(14,2) not null,
  hash_precedent text not null,
  hash text not null,
  signature text not null,
  unique (owner_id, numero)
);
create index if not exists caisse_tickets_jour on public.caisse_tickets (owner_id, jour);

create table if not exists public.caisse_journal (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete restrict,
  numero bigint not null,
  cree_le timestamptz not null,
  code text not null,
  libelle text not null,
  employe_nom text not null default '',
  appareil_nom text not null default '',
  donnees jsonb not null default '{}'::jsonb,
  hash_precedent text not null,
  hash text not null,
  signature text not null,
  unique (owner_id, numero)
);

create table if not exists public.caisse_clotures (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete restrict,
  numero bigint not null,
  type text not null check (type in ('jour', 'mois', 'annee')),
  debut date not null,
  fin date not null,
  cree_le timestamptz not null,
  totaux jsonb not null,
  cumul numeric(14,2) not null,
  cumul_abs numeric(14,2) not null,
  hash_precedent text not null,
  hash text not null,
  signature text not null,
  unique (owner_id, numero),
  unique (owner_id, type, debut)
);

-- Inaltérabilité : aucune modification, aucune suppression, même par erreur
create or replace function public.caisse_interdit() returns trigger language plpgsql as $$
begin
  raise exception 'Donnée fiscale inaltérable : modification ou suppression interdite (corriger par un avoir).';
end $$;
do $$ declare t text; begin
  foreach t in array array['caisse_tickets', 'caisse_journal', 'caisse_clotures'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_inalterable', t);
    execute format('create trigger %I before update or delete on public.%I for each row execute function public.caisse_interdit()', t || '_inalterable', t);
    execute format('drop trigger if exists %I on public.%I', t || '_pas_de_vidage', t);
    execute format('create trigger %I before truncate on public.%I for each statement execute function public.caisse_interdit()', t || '_pas_de_vidage', t);
  end loop;
end $$;

-- ------------------------------------------------------------------ Droits d'accès
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.caisse_parametres, public.caisse_categories, public.caisse_articles, public.caisse_tables to authenticated;
grant select, update, delete on public.caisse_appareils to authenticated;
grant select on public.caisse_commandes, public.caisse_lignes, public.caisse_tickets, public.caisse_journal, public.caisse_clotures to authenticated;
revoke all on public.caisse_parametres, public.caisse_categories, public.caisse_articles, public.caisse_tables, public.caisse_appareils,
  public.caisse_sessions, public.caisse_commandes, public.caisse_lignes, public.caisse_secrets, public.caisse_compteurs,
  public.caisse_tickets, public.caisse_journal, public.caisse_clotures from anon;
revoke all on public.caisse_sessions, public.caisse_secrets, public.caisse_compteurs from authenticated;

do $$ declare t text; begin
  foreach t in array array['caisse_parametres', 'caisse_categories', 'caisse_articles', 'caisse_tables', 'caisse_appareils',
    'caisse_sessions', 'caisse_commandes', 'caisse_lignes', 'caisse_secrets', 'caisse_compteurs',
    'caisse_tickets', 'caisse_journal', 'caisse_clotures'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
  -- Carte, tables, paramètres : lecture par les responsables, modification par les administrateurs
  foreach t in array array['caisse_parametres', 'caisse_categories', 'caisse_articles', 'caisse_tables'] loop
    execute format('drop policy if exists %I on public.%I', t || '_lecture', t);
    execute format('create policy %I on public.%I for select to authenticated using (owner_id = public.mon_etablissement() and public.peut_gerer())', t || '_lecture', t);
    execute format('drop policy if exists %I on public.%I', t || '_ecriture', t);
    execute format('create policy %I on public.%I for all to authenticated using (owner_id = public.mon_etablissement() and public.est_admin()) with check (owner_id = public.mon_etablissement() and public.est_admin())', t || '_ecriture', t);
  end loop;
  execute 'drop policy if exists caisse_appareils_admin on public.caisse_appareils';
  execute 'create policy caisse_appareils_admin on public.caisse_appareils for all to authenticated using (owner_id = public.mon_etablissement() and public.est_admin()) with check (owner_id = public.mon_etablissement() and public.est_admin())';
  -- Ventes et données fiscales : lecture seule pour les responsables
  foreach t in array array['caisse_commandes', 'caisse_lignes', 'caisse_tickets', 'caisse_journal', 'caisse_clotures'] loop
    execute format('drop policy if exists %I on public.%I', t || '_lecture', t);
    execute format('create policy %I on public.%I for select to authenticated using (owner_id = public.mon_etablissement() and public.peut_gerer())', t || '_lecture', t);
  end loop;
end $$;

-- ------------------------------------------------------------------ Outils internes
create or replace function public.caisse_jour(p_owner uuid, p_ts timestamptz) returns date
language sql stable security definer set search_path = public as $$
  select ((p_ts at time zone 'Europe/Paris') - make_interval(hours => coalesce(
    (select heure_bascule from caisse_parametres where owner_id = p_owner), 5)))::date;
$$;

create or replace function public.caisse_horodatage(p_ts timestamptz) returns text
language sql immutable as $$ select to_char(p_ts at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'); $$;

create or replace function public.caisse_sha(p text) returns text
language sql immutable set search_path = public, extensions as $$ select encode(digest(convert_to(p, 'UTF8'), 'sha256'), 'hex'); $$;

create or replace function public.caisse_signer(p_owner uuid, p text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare k bytea;
begin
  select cle into k from caisse_secrets where owner_id = p_owner;
  if k is null then
    insert into caisse_secrets (owner_id, cle) values (p_owner, gen_random_bytes(32)) on conflict do nothing;
    select cle into k from caisse_secrets where owner_id = p_owner;
  end if;
  return encode(hmac(convert_to(p, 'UTF8'), k, 'sha256'), 'hex');
end $$;

create or replace function public.caisse_compteurs_verrou(p_owner uuid) returns public.caisse_compteurs
language plpgsql security definer set search_path = public as $$
declare c caisse_compteurs;
begin
  insert into caisse_compteurs (owner_id) values (p_owner) on conflict do nothing;
  select * into c from caisse_compteurs where owner_id = p_owner for update;
  return c;
end $$;

-- Texte canonique de chaque enregistrement (base du chaînage et de la signature)
create or replace function public.caisse_texte_ticket(t public.caisse_tickets) returns text
language sql immutable as $$
  select concat_ws('|', 'TICKET', t.owner_id, t.numero, t.type, public.caisse_horodatage(t.cree_le), t.jour, t.employe_nom,
    t.table_nom, t.couverts, t.lignes::text, t.total_ttc, t.total_ht, t.total_tva, t.detail_tva::text, t.reglements::text,
    t.rendu, coalesce(t.ticket_origine::text, ''), t.motif, t.cumul, t.cumul_abs, t.hash_precedent);
$$;
create or replace function public.caisse_texte_journal(j public.caisse_journal) returns text
language sql immutable as $$
  select concat_ws('|', 'JET', j.owner_id, j.numero, public.caisse_horodatage(j.cree_le), j.code, j.libelle, j.employe_nom,
    j.appareil_nom, j.donnees::text, j.hash_precedent);
$$;
create or replace function public.caisse_texte_cloture(c public.caisse_clotures) returns text
language sql immutable as $$
  select concat_ws('|', 'CLOTURE', c.owner_id, c.numero, c.type, c.debut, c.fin, public.caisse_horodatage(c.cree_le),
    c.totaux::text, c.cumul, c.cumul_abs, c.hash_precedent);
$$;

-- Journal des événements techniques (JET)
create or replace function public.caisse_journaliser(p_owner uuid, p_code text, p_libelle text, p_employe text default '',
  p_appareil text default '', p_donnees jsonb default '{}'::jsonb) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare c caisse_compteurs; j caisse_journal;
begin
  c := caisse_compteurs_verrou(p_owner);
  j.id := gen_random_uuid(); j.owner_id := p_owner; j.numero := c.journal_num + 1; j.cree_le := clock_timestamp();
  j.code := p_code; j.libelle := left(p_libelle, 200); j.employe_nom := coalesce(p_employe, ''); j.appareil_nom := coalesce(p_appareil, '');
  j.donnees := coalesce(p_donnees, '{}'::jsonb); j.hash_precedent := c.journal_hash;
  j.hash := caisse_sha(caisse_texte_journal(j));
  j.signature := caisse_signer(p_owner, j.hash);
  insert into caisse_journal select j.*;
  update caisse_compteurs set journal_num = j.numero, journal_hash = j.hash where owner_id = p_owner;
end $$;

-- Totaux d'une période (rapport X, clôtures Z)
create or replace function public.caisse_totaux(p_owner uuid, p_debut date, p_fin date) returns jsonb
language sql stable security definer set search_path = public as $$
  with t as (select * from caisse_tickets where owner_id = p_owner and jour between p_debut and p_fin),
  tva as (
    select (d->>'taux')::numeric taux, sum((d->>'ht')::numeric) ht, sum((d->>'tva')::numeric) tva, sum((d->>'ttc')::numeric) ttc
    from t, jsonb_array_elements(t.detail_tva) d group by 1),
  reg as (
    select r->>'mode' mode, sum((r->>'montant')::numeric) montant from t, jsonb_array_elements(t.reglements) r group by 1)
  select jsonb_build_object(
    'nb_tickets', (select count(*) from t),
    'nb_ventes', (select count(*) from t where type = 'vente'),
    'nb_avoirs', (select count(*) from t where type = 'avoir'),
    'total_ttc', (select coalesce(sum(total_ttc), 0) from t),
    'total_ht', (select coalesce(sum(total_ht), 0) from t),
    'total_tva', (select coalesce(sum(total_tva), 0) from t),
    'avoirs_ttc', (select coalesce(sum(total_ttc), 0) from t where type = 'avoir'),
    'couverts', (select coalesce(sum(couverts), 0) from t where type = 'vente'),
    'premier_ticket', (select min(numero) from t), 'dernier_ticket', (select max(numero) from t),
    'tva', (select coalesce(jsonb_agg(jsonb_build_object('taux', taux, 'ht', ht, 'tva', tva, 'ttc', ttc) order by taux), '[]'::jsonb) from tva),
    'reglements', (select coalesce(jsonb_object_agg(mode, montant - case when mode = 'especes' then (select coalesce(sum(rendu), 0) from t) else 0 end), '{}'::jsonb) from reg));
$$;

create or replace function public.caisse_creer_cloture(p_owner uuid, p_type text, p_debut date, p_fin date) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare c caisse_compteurs; z caisse_clotures; dernier caisse_tickets;
begin
  if exists (select 1 from caisse_clotures where owner_id = p_owner and type = p_type and debut = p_debut) then return; end if;
  c := caisse_compteurs_verrou(p_owner);
  select * into dernier from caisse_tickets where owner_id = p_owner and jour <= p_fin order by numero desc limit 1;
  z.id := gen_random_uuid(); z.owner_id := p_owner; z.numero := c.cloture_num + 1; z.type := p_type;
  z.debut := p_debut; z.fin := p_fin; z.cree_le := clock_timestamp();
  z.totaux := caisse_totaux(p_owner, p_debut, p_fin);
  z.cumul := coalesce(dernier.cumul, 0); z.cumul_abs := coalesce(dernier.cumul_abs, 0);
  z.hash_precedent := c.cloture_hash;
  z.hash := caisse_sha(caisse_texte_cloture(z));
  z.signature := caisse_signer(p_owner, z.hash);
  insert into caisse_clotures select z.*;
  update caisse_compteurs set cloture_num = z.numero, cloture_hash = z.hash where owner_id = p_owner;
  perform caisse_journaliser(p_owner, 'cloture_' || p_type,
    format('Clôture %s n°%s du %s au %s', case p_type when 'jour' then 'journalière' when 'mois' then 'mensuelle' else 'annuelle' end,
      z.numero, to_char(p_debut, 'DD/MM/YYYY'), to_char(p_fin, 'DD/MM/YYYY')), '', '', jsonb_build_object('cloture', z.id));
end $$;

-- Clôture automatiquement toutes les journées, mois et années terminés (avant tout nouveau ticket)
create or replace function public.caisse_clotures_auto(p_owner uuid, p_jour date) returns int
language plpgsql security definer set search_path = public as $$
declare d date; n int := 0;
begin
  for d in select distinct jour from caisse_tickets t where owner_id = p_owner and jour < p_jour
      and not exists (select 1 from caisse_clotures z where z.owner_id = p_owner and z.type = 'jour' and z.debut = t.jour) order by 1 loop
    perform caisse_creer_cloture(p_owner, 'jour', d, d); n := n + 1;
  end loop;
  for d in select distinct date_trunc('month', jour)::date from caisse_tickets t where owner_id = p_owner
      and (date_trunc('month', jour) + interval '1 month')::date <= p_jour
      and not exists (select 1 from caisse_clotures z where z.owner_id = p_owner and z.type = 'mois' and z.debut = date_trunc('month', t.jour)::date) order by 1 loop
    perform caisse_creer_cloture(p_owner, 'mois', d, (d + interval '1 month' - interval '1 day')::date); n := n + 1;
  end loop;
  for d in select distinct date_trunc('year', jour)::date from caisse_tickets t where owner_id = p_owner
      and (date_trunc('year', jour) + interval '1 year')::date <= p_jour
      and not exists (select 1 from caisse_clotures z where z.owner_id = p_owner and z.type = 'annee' and z.debut = date_trunc('year', t.jour)::date) order by 1 loop
    perform caisse_creer_cloture(p_owner, 'annee', d, (d + interval '1 year' - interval '1 day')::date); n := n + 1;
  end loop;
  return n;
end $$;

-- Création d'un ticket (vente ou avoir) : numérotation continue, totaux, chaînage, signature
create or replace function public.caisse_creer_ticket(p_owner uuid, p_type text, p_lignes jsonb, p_reglements jsonb, p_rendu numeric,
  p_employee uuid, p_employe text, p_appareil text, p_commande uuid, p_table text, p_couverts int,
  p_origine uuid default null, p_motif text default '') returns public.caisse_tickets
language plpgsql security definer set search_path = public, extensions as $$
declare c caisse_compteurs; t caisse_tickets; maintenant timestamptz := clock_timestamp();
begin
  perform caisse_clotures_auto(p_owner, caisse_jour(p_owner, maintenant));
  c := caisse_compteurs_verrou(p_owner);
  t.id := gen_random_uuid(); t.owner_id := p_owner; t.numero := c.ticket_num + 1; t.type := p_type;
  t.cree_le := maintenant; t.jour := caisse_jour(p_owner, maintenant);
  t.appareil_nom := coalesce(p_appareil, ''); t.employee_id := p_employee; t.employe_nom := coalesce(p_employe, '');
  t.commande_id := p_commande; t.table_nom := coalesce(p_table, ''); t.couverts := coalesce(p_couverts, 0);
  t.lignes := p_lignes;
  select coalesce(sum((l->>'montant')::numeric), 0) into t.total_ttc from jsonb_array_elements(p_lignes) l;
  select coalesce(jsonb_agg(jsonb_build_object('taux', taux, 'ttc', ttc, 'ht', round(ttc / (1 + taux / 100), 2),
           'tva', ttc - round(ttc / (1 + taux / 100), 2)) order by taux), '[]'::jsonb)
    into t.detail_tva
    from (select (l->>'tva')::numeric taux, sum((l->>'montant')::numeric) ttc from jsonb_array_elements(p_lignes) l group by 1) x;
  select coalesce(sum((d->>'ht')::numeric), 0), coalesce(sum((d->>'tva')::numeric), 0) into t.total_ht, t.total_tva
    from jsonb_array_elements(t.detail_tva) d;
  t.reglements := p_reglements; t.rendu := coalesce(p_rendu, 0);
  t.ticket_origine := p_origine; t.motif := coalesce(p_motif, '');
  t.cumul := c.cumul + t.total_ttc; t.cumul_abs := c.cumul_abs + abs(t.total_ttc);
  t.hash_precedent := c.ticket_hash;
  t.hash := caisse_sha(caisse_texte_ticket(t));
  t.signature := caisse_signer(p_owner, t.hash);
  insert into caisse_tickets select t.*;
  update caisse_compteurs set ticket_num = t.numero, ticket_hash = t.hash, cumul = t.cumul, cumul_abs = t.cumul_abs where owner_id = p_owner;
  return t;
end $$;

create or replace function public.caisse_ticket_json(t public.caisse_tickets, p_duplicata int default 0) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('id', t.id, 'numero', t.numero, 'type', t.type, 'date', t.cree_le, 'jour', t.jour,
    'serveur', t.employe_nom, 'appareil', t.appareil_nom, 'table', t.table_nom, 'couverts', t.couverts, 'lignes', t.lignes,
    'total_ttc', t.total_ttc, 'total_ht', t.total_ht, 'total_tva', t.total_tva, 'tva', t.detail_tva,
    'reglements', t.reglements, 'rendu', t.rendu, 'motif', t.motif,
    'origine', (select numero from caisse_tickets o where o.id = t.ticket_origine),
    'empreinte', left(t.signature, 8), 'duplicata', p_duplicata,
    'avoir_fait', exists (select 1 from caisse_tickets a where a.ticket_origine = t.id));
$$;

-- ------------------------------------------------------------------ Contexte du terminal (appareil + serveur identifié)
create or replace function public.caisse_appareil(p_token text) returns public.caisse_appareils
language sql stable security definer set search_path = public, extensions as $$
  select * from caisse_appareils where token_hash = caisse_sha(coalesce(p_token, '')) and active limit 1;
$$;

create or replace function public.caisse_ctx(p_token text, p_op text,
  out owner uuid, out appareil_id uuid, out appareil_nom text, out employee_id uuid, out employe_nom text, out niveau text)
language plpgsql security definer set search_path = public, extensions as $$
#variable_conflict use_column
declare a caisse_appareils; s caisse_sessions; e employees;
begin
  a := caisse_appareil(p_token);
  if a.id is null then raise exception 'APPAREIL: Cet appareil n''est plus autorisé comme caisse.'; end if;
  select * into s from caisse_sessions where token_hash = caisse_sha(coalesce(p_op, '')) and appareil_id = a.id and expire_le > now();
  if s.id is null then raise exception 'SESSION: Session terminée, tape ton code.'; end if;
  select * into e from employees where id = s.employee_id and active and employees.owner_id = a.owner_id;
  if e.id is null then raise exception 'SESSION: Session terminée, tape ton code.'; end if;
  owner := a.owner_id; appareil_id := a.id; appareil_nom := a.nom; employee_id := e.id;
  employe_nom := trim(e.first_name || ' ' || left(e.last_name, 1)); niveau := e.access_level;
end $$;

-- ------------------------------------------------------------------ Terminal : démarrage et identification
create or replace function public.caisse_init(p_token text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare a caisse_appareils; p caisse_parametres;
begin
  a := caisse_appareil(p_token);
  if a.id is null then return null; end if;
  update caisse_appareils set derniere_utilisation = now() where id = a.id;
  select * into p from caisse_parametres where owner_id = a.owner_id;
  return json_build_object(
    'appareil', a.nom,
    'parametres', json_build_object('enseigne', coalesce(p.enseigne, 'Le Bistrot'), 'raison_sociale', coalesce(p.raison_sociale, ''),
      'forme_capital', coalesce(p.forme_capital, ''), 'adresse', coalesce(p.adresse, ''), 'code_postal_ville', coalesce(p.code_postal_ville, ''),
      'telephone', coalesce(p.telephone, ''), 'siret', coalesce(p.siret, ''), 'rcs', coalesce(p.rcs, ''), 'naf', coalesce(p.naf, ''),
      'tva_intra', coalesce(p.tva_intra, ''), 'pied_ticket', coalesce(p.pied_ticket, ''), 'note_auto', coalesce(p.note_auto, true),
      'imprimantes', coalesce(p.imprimantes, '{}'::jsonb)),
    'equipe', (select coalesce(json_agg(json_build_object('id', e.id, 'prenom', e.first_name, 'initiale', left(e.last_name, 1),
        'couleur', e.color, 'code_defini', e.pin_hash is not null) order by e.first_name), '[]'::json)
      from employees e where e.owner_id = a.owner_id and e.active),
    'categories', (select coalesce(json_agg(json_build_object('id', c.id, 'nom', c.nom, 'couleur', c.couleur) order by c.ordre, c.nom), '[]'::json)
      from caisse_categories c where c.owner_id = a.owner_id and c.actif),
    'articles', (select coalesce(json_agg(json_build_object('id', x.id, 'categorie', x.categorie_id, 'nom', x.nom, 'prix', x.prix, 'tva', x.tva,
        'destination', x.destination, 'couleur', x.couleur) order by x.ordre, x.nom), '[]'::json)
      from caisse_articles x where x.owner_id = a.owner_id and x.actif),
    'tables', (select coalesce(json_agg(json_build_object('id', t.id, 'nom', t.nom, 'salle', t.salle, 'places', t.places) order by t.salle, t.ordre, t.nom), '[]'::json)
      from caisse_tables t where t.owner_id = a.owner_id and t.actif));
end $$;

create or replace function public.caisse_identifier(p_token text, p_employee uuid, p_pin text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare a caisse_appareils; e employees; jeton text := encode(gen_random_bytes(24), 'hex');
begin
  a := caisse_appareil(p_token);
  if a.id is null then return json_build_object('ok', false, 'message', 'Cet appareil n''est plus autorisé comme caisse.'); end if;
  select * into e from employees where id = p_employee and owner_id = a.owner_id and active;
  if e.id is null then return json_build_object('ok', false, 'message', 'Salarié introuvable.'); end if;
  if e.pin_hash is null then return json_build_object('ok', false, 'message', 'Crée d''abord ton code dans ton espace Schedule (onglet Compte).'); end if;
  if e.pin_bloque_jusqu is not null and e.pin_bloque_jusqu > now() then
    return json_build_object('ok', false, 'message', 'Trop d''erreurs : réessaie dans quelques minutes.');
  end if;
  if crypt(coalesce(p_pin, ''), e.pin_hash) <> e.pin_hash then
    update employees set
      pin_bloque_jusqu = case when pin_tries + 1 >= 5 then now() + interval '15 minutes' else null end,
      pin_tries = case when pin_tries + 1 >= 5 then 0 else pin_tries + 1 end
    where id = e.id;
    return json_build_object('ok', false, 'message', 'Code incorrect.');
  end if;
  update employees set pin_tries = 0, pin_bloque_jusqu = null where id = e.id;
  delete from caisse_sessions where expire_le < now() or (appareil_id = a.id and employee_id = e.id);
  insert into caisse_sessions (appareil_id, employee_id, token_hash, expire_le) values (a.id, e.id, caisse_sha(jeton), now() + interval '14 hours');
  perform caisse_journaliser(a.owner_id, 'connexion', 'Connexion à la caisse', trim(e.first_name || ' ' || left(e.last_name, 1)), a.nom);
  return json_build_object('ok', true, 'op', jeton, 'prenom', e.first_name, 'niveau', e.access_level,
    'responsable', e.access_level in ('manager', 'admin'));
end $$;

create or replace function public.caisse_deconnecter(p_token text, p_op text) returns void
language sql security definer set search_path = public, extensions as $$
  delete from caisse_sessions where token_hash = caisse_sha(coalesce(p_op, ''));
$$;

-- ------------------------------------------------------------------ Terminal : commandes
create or replace function public.caisse_commande_json(p_commande uuid) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('id', c.id, 'table_id', c.table_id, 'table', coalesce(tb.nom, ''), 'libelle', c.libelle, 'couverts', c.couverts,
    'ouverte_le', c.ouverte_le, 'serveur', coalesce(e.first_name, ''),
    'lignes', (select coalesce(json_agg(json_build_object('id', l.id, 'article', l.article_id, 'libelle', l.libelle, 'prix', l.prix, 'tva', l.tva,
        'destination', l.destination, 'quantite', l.quantite, 'remise', l.remise, 'note', l.note, 'envoye', l.envoye_le is not null,
        'montant', round(l.prix * l.quantite * (1 - l.remise / 100), 2)) order by l.created_at), '[]'::json)
      from caisse_lignes l where l.commande_id = c.id and l.statut = 'active'),
    'total', (select coalesce(sum(round(l.prix * l.quantite * (1 - l.remise / 100), 2)), 0) from caisse_lignes l where l.commande_id = c.id and l.statut = 'active'))
  from caisse_commandes c left join caisse_tables tb on tb.id = c.table_id left join employees e on e.id = c.employee_id
  where c.id = p_commande;
$$;

create or replace function public.caisse_etat(p_token text, p_op text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  return json_build_object('commandes', (select coalesce(json_agg(caisse_commande_json(c.id) order by c.ouverte_le), '[]'::json)
    from caisse_commandes c where c.owner_id = x.owner and c.statut = 'ouverte'));
end $$;

create or replace function public.caisse_commande_ouvrir(p_token text, p_op text, p_table uuid, p_libelle text, p_couverts int) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; cid uuid;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if p_table is not null then
    if not exists (select 1 from caisse_tables where id = p_table and owner_id = x.owner) then raise exception 'Table introuvable.'; end if;
    select id into cid from caisse_commandes where table_id = p_table and statut = 'ouverte';
  end if;
  if cid is null then
    insert into caisse_commandes (owner_id, table_id, libelle, couverts, employee_id, appareil_id)
    values (x.owner, p_table, left(coalesce(trim(p_libelle), ''), 30), greatest(0, least(99, coalesce(p_couverts, 0))), x.employee_id, x.appareil_id)
    returning id into cid;
  end if;
  return caisse_commande_json(cid);
end $$;

create or replace function public.caisse_commande_maj(p_token text, p_op text, p_commande uuid, p_table uuid, p_libelle text, p_couverts int) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; c caisse_commandes;
begin
  select * into x from caisse_ctx(p_token, p_op);
  select * into c from caisse_commandes where id = p_commande and owner_id = x.owner and statut = 'ouverte';
  if c.id is null then raise exception 'Commande introuvable ou déjà réglée.'; end if;
  if p_table is not null and p_table is distinct from c.table_id then
    if not exists (select 1 from caisse_tables where id = p_table and owner_id = x.owner) then raise exception 'Table introuvable.'; end if;
    if exists (select 1 from caisse_commandes where table_id = p_table and statut = 'ouverte') then raise exception 'Cette table a déjà une commande en cours.'; end if;
  end if;
  update caisse_commandes set table_id = p_table, libelle = left(coalesce(trim(p_libelle), ''), 30),
    couverts = greatest(0, least(99, coalesce(p_couverts, 0))) where id = c.id;
  return caisse_commande_json(c.id);
end $$;

-- Ajout d'articles : prix et TVA repris de la carte (jamais du téléphone)
create or replace function public.caisse_ajouter(p_token text, p_op text, p_commande uuid, p_lignes jsonb) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; l jsonb; art caisse_articles; n int := 0;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not exists (select 1 from caisse_commandes where id = p_commande and owner_id = x.owner and statut = 'ouverte') then
    raise exception 'Commande introuvable ou déjà réglée.'; end if;
  for l in select * from jsonb_array_elements(coalesce(p_lignes, '[]'::jsonb)) loop
    select * into art from caisse_articles where id = (l->>'article')::uuid and owner_id = x.owner and actif;
    if art.id is null then raise exception 'Article introuvable (la carte a peut-être changé, recharge la caisse).'; end if;
    insert into caisse_lignes (owner_id, commande_id, article_id, libelle, prix, tva, destination, quantite, note, employee_id)
    values (x.owner, p_commande, art.id, art.nom, art.prix, art.tva, art.destination,
      greatest(1, least(999, coalesce((l->>'quantite')::int, 1))), left(coalesce(l->>'note', ''), 60), x.employee_id);
    n := n + 1;
  end loop;
  if n > 50 then raise exception 'Trop d''articles d''un coup.'; end if;
  return caisse_commande_json(p_commande);
end $$;

-- Quantité, remise (offert = 100 %), note
create or replace function public.caisse_ligne_maj(p_token text, p_op text, p_ligne uuid, p_quantite int, p_remise numeric, p_note text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; l caisse_lignes; qte int := greatest(1, least(999, coalesce(p_quantite, 1))); rem numeric := greatest(0, least(100, coalesce(p_remise, 0)));
begin
  select * into x from caisse_ctx(p_token, p_op);
  select l2.* into l from caisse_lignes l2 join caisse_commandes c on c.id = l2.commande_id
    where l2.id = p_ligne and l2.owner_id = x.owner and l2.statut = 'active' and c.statut = 'ouverte';
  if l.id is null then raise exception 'Ligne introuvable.'; end if;
  if l.envoye_le is not null and qte < l.quantite then
    raise exception 'Article déjà envoyé : utilise « Annuler » pour retirer une quantité envoyée.'; end if;
  if rem <> l.remise then
    perform caisse_journaliser(x.owner, case when rem = 100 then 'offert' else 'remise' end,
      format('%s : %s %% sur %s × %s (%s €)', case when rem = 100 then 'Offert' else 'Remise' end, rem, l.quantite, l.libelle, l.prix),
      x.employe_nom, x.appareil_nom, jsonb_build_object('ligne', l.id, 'commande', l.commande_id, 'avant', l.remise, 'apres', rem));
  end if;
  update caisse_lignes set quantite = qte, remise = rem, note = left(coalesce(p_note, ''), 60) where id = l.id;
  return caisse_commande_json(l.commande_id);
end $$;

-- Annulation d'une ligne : tracée dans le journal si elle était déjà partie en cuisine/bar
create or replace function public.caisse_ligne_annuler(p_token text, p_op text, p_ligne uuid, p_quantite int, p_motif text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; l caisse_lignes; qte int;
begin
  select * into x from caisse_ctx(p_token, p_op);
  select l2.* into l from caisse_lignes l2 join caisse_commandes c on c.id = l2.commande_id
    where l2.id = p_ligne and l2.owner_id = x.owner and l2.statut = 'active' and c.statut = 'ouverte';
  if l.id is null then raise exception 'Ligne introuvable.'; end if;
  qte := greatest(1, least(l.quantite, coalesce(p_quantite, l.quantite)));
  perform caisse_journaliser(x.owner, case when l.envoye_le is null then 'suppression_ligne' else 'annulation_ligne' end,
    format('%s %s × %s (%s €)%s', case when l.envoye_le is null then 'Suppression' else 'Annulation après envoi' end, qte, l.libelle, l.prix,
      case when coalesce(trim(p_motif), '') <> '' then ' — ' || trim(p_motif) else '' end),
    x.employe_nom, x.appareil_nom, jsonb_build_object('ligne', l.id, 'commande', l.commande_id, 'quantite', qte, 'montant', round(l.prix * qte, 2)));
  if qte < l.quantite then
    update caisse_lignes set quantite = quantite - qte where id = l.id;
    insert into caisse_lignes (owner_id, commande_id, article_id, libelle, prix, tva, destination, quantite, remise, note, statut, motif, employee_id, envoye_le)
    values (l.owner_id, l.commande_id, l.article_id, l.libelle, l.prix, l.tva, l.destination, qte, l.remise, l.note, 'annulee', left(coalesce(p_motif, ''), 80), x.employee_id, l.envoye_le);
  else
    update caisse_lignes set statut = 'annulee', motif = left(coalesce(p_motif, ''), 80) where id = l.id;
  end if;
  return json_build_object('commande', caisse_commande_json(l.commande_id), 'annulation_envoyee', l.envoye_le is not null,
    'bon', json_build_object('destination', l.destination, 'libelle', l.libelle, 'quantite', qte));
end $$;

-- Envoi en cuisine / au bar : renvoie les bons à imprimer
create or replace function public.caisse_envoyer(p_token text, p_op text, p_commande uuid) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; c caisse_commandes; bons json; maintenant timestamptz := now();
begin
  select * into x from caisse_ctx(p_token, p_op);
  select * into c from caisse_commandes where id = p_commande and owner_id = x.owner and statut = 'ouverte';
  if c.id is null then raise exception 'Commande introuvable ou déjà réglée.'; end if;
  select coalesce(json_object_agg(destination, lignes), '{}'::json) into bons from (
    select destination, json_agg(json_build_object('libelle', libelle, 'quantite', quantite, 'note', note) order by created_at) lignes
    from caisse_lignes where commande_id = c.id and statut = 'active' and envoye_le is null and destination <> 'aucune' group by destination) g;
  update caisse_lignes set envoye_le = maintenant where commande_id = c.id and statut = 'active' and envoye_le is null;
  return json_build_object('bons', bons, 'table', coalesce((select nom from caisse_tables where id = c.table_id), c.libelle),
    'couverts', c.couverts, 'serveur', x.employe_nom, 'heure', maintenant, 'commande', caisse_commande_json(c.id));
end $$;

create or replace function public.caisse_commande_abandonner(p_token text, p_op text, p_commande uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if exists (select 1 from caisse_lignes where commande_id = p_commande and statut = 'active') then
    raise exception 'La commande contient encore des articles : annule-les d''abord.'; end if;
  update caisse_commandes set statut = 'abandonnee', fermee_le = now() where id = p_commande and owner_id = x.owner and statut = 'ouverte';
end $$;

-- Encaissement : crée le ticket fiscal (inaltérable) et clôt la commande
create or replace function public.caisse_encaisser(p_token text, p_op text, p_commande uuid, p_reglements jsonb) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; c caisse_commandes; lignes jsonb; total numeric; paye numeric; especes numeric; rendu numeric := 0; regs jsonb; t caisse_tickets;
begin
  select * into x from caisse_ctx(p_token, p_op);
  select * into c from caisse_commandes where id = p_commande and owner_id = x.owner and statut = 'ouverte' for update;
  if c.id is null then raise exception 'Commande introuvable ou déjà réglée.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('libelle', libelle, 'quantite', quantite, 'prix', prix, 'remise', remise, 'tva', tva,
      'montant', round(prix * quantite * (1 - remise / 100), 2)) order by created_at), '[]'::jsonb)
    into lignes from caisse_lignes where commande_id = c.id and statut = 'active';
  if jsonb_array_length(lignes) = 0 then raise exception 'Rien à encaisser.'; end if;
  select sum((l->>'montant')::numeric) into total from jsonb_array_elements(lignes) l;
  -- Règlements : modes autorisés, montants positifs
  select coalesce(jsonb_agg(jsonb_build_object('mode', r->>'mode', 'montant', round((r->>'montant')::numeric, 2))), '[]'::jsonb)
    into regs from jsonb_array_elements(coalesce(p_reglements, '[]'::jsonb)) r where (r->>'montant')::numeric > 0;
  if exists (select 1 from jsonb_array_elements(regs) r where r->>'mode' not in ('especes', 'cb', 'titre_resto', 'cheque', 'autre')) then
    raise exception 'Moyen de paiement inconnu.'; end if;
  select coalesce(sum((r->>'montant')::numeric), 0), coalesce(sum((r->>'montant')::numeric) filter (where r->>'mode' = 'especes'), 0)
    into paye, especes from jsonb_array_elements(regs) r;
  if paye < total then raise exception 'Il manque % € pour solder la note.', to_char(total - paye, 'FM999990.00'); end if;
  if paye > total then
    if paye - total > especes then raise exception 'Seules les espèces peuvent dépasser le montant (rendu monnaie).'; end if;
    rendu := paye - total;
  end if;
  t := caisse_creer_ticket(x.owner, 'vente', lignes, regs, rendu, x.employee_id, x.employe_nom, x.appareil_nom, c.id,
    coalesce((select nom from caisse_tables where id = c.table_id), c.libelle), c.couverts);
  update caisse_commandes set statut = 'payee', fermee_le = now(), ticket_id = t.id where id = c.id;
  update caisse_lignes set envoye_le = coalesce(envoye_le, now()) where commande_id = c.id and statut = 'active';
  return caisse_ticket_json(t);
end $$;

-- Réimpression : chaque duplicata est numéroté et tracé
create or replace function public.caisse_ticket(p_token text, p_op text, p_ticket uuid, p_duplicata boolean) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; t caisse_tickets; n int := 0;
begin
  select * into x from caisse_ctx(p_token, p_op);
  select * into t from caisse_tickets where id = p_ticket and owner_id = x.owner;
  if t.id is null then raise exception 'Ticket introuvable.'; end if;
  if p_duplicata then
    select count(*) + 1 into n from caisse_journal where owner_id = x.owner and code = 'duplicata' and donnees->>'ticket' = t.id::text;
    perform caisse_journaliser(x.owner, 'duplicata', format('Duplicata n°%s du ticket n°%s', n, t.numero), x.employe_nom, x.appareil_nom,
      jsonb_build_object('ticket', t.id, 'numero', t.numero));
  end if;
  return caisse_ticket_json(t, n);
end $$;

create or replace function public.caisse_tickets_jour(p_token text, p_op text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; j date;
begin
  select * into x from caisse_ctx(p_token, p_op);
  j := caisse_jour(x.owner, now());
  return (select coalesce(json_agg(json_build_object('id', id, 'numero', numero, 'type', type, 'date', cree_le, 'table', table_nom,
      'serveur', employe_nom, 'total', total_ttc, 'modes', (select string_agg(distinct r->>'mode', ',') from jsonb_array_elements(reglements) r),
      'avoir_fait', exists (select 1 from caisse_tickets a where a.ticket_origine = t.id)) order by numero desc), '[]'::json)
    from caisse_tickets t where owner_id = x.owner and jour = j);
end $$;

-- Avoir (annulation d'un ticket) : réservé aux responsables, ticket négatif chaîné
create or replace function public.caisse_avoir_interne(p_owner uuid, p_ticket uuid, p_motif text, p_mode text,
  p_employee uuid, p_employe text, p_appareil text) returns public.caisse_tickets
language plpgsql security definer set search_path = public, extensions as $$
declare o caisse_tickets; lignes jsonb; t caisse_tickets;
begin
  if coalesce(trim(p_motif), '') = '' then raise exception 'Indique le motif de l''annulation.'; end if;
  if p_mode not in ('especes', 'cb', 'titre_resto', 'cheque', 'autre') then raise exception 'Moyen de remboursement inconnu.'; end if;
  select * into o from caisse_tickets where id = p_ticket and owner_id = p_owner for update;
  if o.id is null or o.type <> 'vente' then raise exception 'Ticket introuvable.'; end if;
  if exists (select 1 from caisse_tickets where ticket_origine = o.id) then raise exception 'Ce ticket a déjà été annulé.'; end if;
  select jsonb_agg(l || jsonb_build_object('quantite', -(l->>'quantite')::int, 'montant', -(l->>'montant')::numeric))
    into lignes from jsonb_array_elements(o.lignes) l;
  t := caisse_creer_ticket(p_owner, 'avoir', lignes, jsonb_build_array(jsonb_build_object('mode', p_mode, 'montant', -o.total_ttc)), 0,
    p_employee, p_employe, p_appareil, o.commande_id, o.table_nom, 0, o.id, left(trim(p_motif), 120));
  perform caisse_journaliser(p_owner, 'avoir', format('Avoir n°%s annulant le ticket n°%s (%s €) — %s', t.numero, o.numero, o.total_ttc, trim(p_motif)),
    p_employe, p_appareil, jsonb_build_object('ticket', o.id, 'avoir', t.id));
  return t;
end $$;

create or replace function public.caisse_avoir(p_token text, p_op text, p_ticket uuid, p_motif text, p_mode text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if x.niveau not in ('manager', 'admin') then raise exception 'Annulation réservée aux responsables.'; end if;
  return caisse_ticket_json(caisse_avoir_interne(x.owner, p_ticket, p_motif, p_mode, x.employee_id, x.employe_nom, x.appareil_nom));
end $$;

create or replace function public.caisse_tiroir(p_token text, p_op text, p_motif text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  perform caisse_journaliser(x.owner, 'ouverture_tiroir', 'Ouverture du tiroir sans vente' ||
    case when coalesce(trim(p_motif), '') <> '' then ' — ' || trim(p_motif) else '' end, x.employe_nom, x.appareil_nom);
end $$;

-- Lecture X (totaux de la journée en cours), réservée aux responsables
create or replace function public.caisse_rapport_x(p_token text, p_op text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; j date;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if x.niveau not in ('manager', 'admin') then raise exception 'Réservé aux responsables.'; end if;
  j := caisse_jour(x.owner, now());
  perform caisse_journaliser(x.owner, 'lecture_x', 'Édition du rapport X du ' || to_char(j, 'DD/MM/YYYY'), x.employe_nom, x.appareil_nom);
  return json_build_object('jour', j, 'totaux', caisse_totaux(x.owner, j, j),
    'cumul', (select cumul from caisse_compteurs where owner_id = x.owner));
end $$;

-- ------------------------------------------------------------------ Espace gérant
create or replace function public.caisse_creer_appareil(p_nom text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare jeton text := encode(gen_random_bytes(24), 'hex'); proprio uuid := public.mon_etablissement(); nom text := left(coalesce(nullif(trim(p_nom), ''), 'iPad'), 30);
begin
  if proprio is null or not public.est_admin() then raise exception 'Accès refusé.'; end if;
  insert into caisse_appareils (owner_id, nom, token_hash) values (proprio, nom, caisse_sha(jeton));
  perform caisse_journaliser(proprio, 'appareil', 'Appareil autorisé comme caisse : ' || nom);
  return jeton;
end $$;

-- Appairage d'un autre appareil (téléphone, iPad) avec un code à usage unique valable 15 minutes
create table if not exists public.caisse_appairages (
  code_hash text primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  nom text not null,
  expire_le timestamptz not null
);
alter table public.caisse_appairages enable row level security;
revoke all on public.caisse_appairages from anon, authenticated;

create or replace function public.caisse_code_appairage(p_nom text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := public.mon_etablissement(); alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; code text := ''; i int;
begin
  if proprio is null or not public.est_admin() then raise exception 'Accès refusé.'; end if;
  for i in 1..8 loop code := code || substr(alphabet, 1 + (get_byte(gen_random_bytes(1), 0) % 32), 1); end loop;
  delete from caisse_appairages where expire_le < now();
  insert into caisse_appairages (code_hash, owner_id, nom, expire_le)
  values (caisse_sha(code), proprio, left(coalesce(nullif(trim(p_nom), ''), 'Téléphone'), 30), now() + interval '15 minutes');
  return code;
end $$;

create or replace function public.caisse_appairer(p_code text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare ap caisse_appairages; jeton text := encode(gen_random_bytes(24), 'hex');
begin
  delete from caisse_appairages where code_hash = caisse_sha(upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')))
    and expire_le > now() returning * into ap;
  if ap.code_hash is null then return json_build_object('ok', false, 'message', 'Code invalide ou expiré.'); end if;
  insert into caisse_appareils (owner_id, nom, token_hash) values (ap.owner_id, ap.nom, caisse_sha(jeton));
  perform caisse_journaliser(ap.owner_id, 'appareil', 'Appareil autorisé comme caisse : ' || ap.nom);
  return json_build_object('ok', true, 'jeton', jeton, 'nom', ap.nom);
end $$;

create or replace function public.caisse_clotures_a_jour() returns int
language plpgsql security definer set search_path = public as $$
declare proprio uuid := public.mon_etablissement();
begin
  if proprio is null or not public.peut_gerer() then raise exception 'Accès refusé.'; end if;
  return caisse_clotures_auto(proprio, caisse_jour(proprio, now()));
end $$;

create or replace function public.caisse_rapport(p_debut date, p_fin date) returns json
language plpgsql security definer set search_path = public as $$
declare proprio uuid := public.mon_etablissement();
begin
  if proprio is null or not public.peut_gerer() then raise exception 'Accès refusé.'; end if;
  return json_build_object('totaux', caisse_totaux(proprio, p_debut, p_fin),
    'par_jour', (select coalesce(json_agg(json_build_object('jour', jour, 'ttc', ttc, 'nb', nb, 'couverts', cv) order by jour), '[]'::json) from (
      select jour, sum(total_ttc) ttc, count(*) filter (where type = 'vente') nb, sum(couverts) filter (where type = 'vente') cv
      from caisse_tickets where owner_id = proprio and jour between p_debut and p_fin group by jour) d),
    'par_article', (select coalesce(json_agg(json_build_object('libelle', libelle, 'quantite', q, 'ttc', ttc) order by ttc desc), '[]'::json) from (
      select l->>'libelle' libelle, sum((l->>'quantite')::int) q, sum((l->>'montant')::numeric) ttc
      from caisse_tickets t, jsonb_array_elements(t.lignes) l where owner_id = proprio and jour between p_debut and p_fin group by 1) a),
    'par_serveur', (select coalesce(json_agg(json_build_object('serveur', employe_nom, 'ttc', ttc, 'nb', nb) order by ttc desc), '[]'::json) from (
      select employe_nom, sum(total_ttc) ttc, count(*) nb from caisse_tickets where owner_id = proprio and jour between p_debut and p_fin group by 1) s),
    'cumul', (select cumul from caisse_compteurs where owner_id = proprio));
end $$;

create or replace function public.caisse_avoir_gerant(p_ticket uuid, p_motif text, p_mode text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := public.mon_etablissement(); nom text;
begin
  if proprio is null or not public.est_admin() then raise exception 'Accès refusé.'; end if;
  select coalesce((select trim(first_name || ' ' || left(last_name, 1)) from employees where user_id = auth.uid()), 'Gérant') into nom;
  return caisse_ticket_json(caisse_avoir_interne(proprio, p_ticket, p_motif, p_mode, public.mon_employe_id(), nom, 'Espace gérant'));
end $$;

-- Vérification complète de l'intégrité (chaînes + signatures + continuité des numéros)
create or replace function public.caisse_verifier() returns json
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := public.mon_etablissement(); prec text; attendu bigint; erreurs text[] := '{}'; n1 int := 0; n2 int := 0; n3 int := 0;
  t caisse_tickets; j caisse_journal; z caisse_clotures;
begin
  if proprio is null or not public.peut_gerer() then raise exception 'Accès refusé.'; end if;
  prec := ''; attendu := 1;
  for t in select * from caisse_tickets where owner_id = proprio order by numero loop
    n1 := n1 + 1;
    if t.numero <> attendu then erreurs := erreurs || format('Ticket n°%s : numérotation interrompue (attendu n°%s).', t.numero, attendu); end if;
    if t.hash_precedent <> prec or t.hash <> caisse_sha(caisse_texte_ticket(t)) or t.signature <> caisse_signer(proprio, t.hash) then
      erreurs := erreurs || format('Ticket n°%s : empreinte ou signature invalide.', t.numero); end if;
    prec := t.hash; attendu := t.numero + 1;
  end loop;
  prec := ''; attendu := 1;
  for j in select * from caisse_journal where owner_id = proprio order by numero loop
    n2 := n2 + 1;
    if j.numero <> attendu then erreurs := erreurs || format('Journal n°%s : numérotation interrompue.', j.numero); end if;
    if j.hash_precedent <> prec or j.hash <> caisse_sha(caisse_texte_journal(j)) or j.signature <> caisse_signer(proprio, j.hash) then
      erreurs := erreurs || format('Journal n°%s : empreinte ou signature invalide.', j.numero); end if;
    prec := j.hash; attendu := j.numero + 1;
  end loop;
  prec := ''; attendu := 1;
  for z in select * from caisse_clotures where owner_id = proprio order by numero loop
    n3 := n3 + 1;
    if z.numero <> attendu then erreurs := erreurs || format('Clôture n°%s : numérotation interrompue.', z.numero); end if;
    if z.hash_precedent <> prec or z.hash <> caisse_sha(caisse_texte_cloture(z)) or z.signature <> caisse_signer(proprio, z.hash) then
      erreurs := erreurs || format('Clôture n°%s : empreinte ou signature invalide.', z.numero); end if;
    prec := z.hash; attendu := z.numero + 1;
  end loop;
  perform caisse_journaliser(proprio, 'verification', format('Vérification d''intégrité : %s ticket(s), %s événement(s), %s clôture(s), %s anomalie(s)',
    n1, n2, n3, coalesce(array_length(erreurs, 1), 0)));
  return json_build_object('ok', coalesce(array_length(erreurs, 1), 0) = 0, 'tickets', n1, 'evenements', n2, 'clotures', n3, 'erreurs', to_json(erreurs));
end $$;

-- Archive fiscale signée d'une période (à conserver 6 ans)
create or replace function public.caisse_archive(p_debut date, p_fin date) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := public.mon_etablissement(); contenu jsonb; empreinte text;
begin
  if proprio is null or not public.est_admin() then raise exception 'Accès refusé.'; end if;
  if p_fin < p_debut then raise exception 'Période invalide.'; end if;
  contenu := jsonb_build_object(
    'logiciel', 'Caisse du Bistrot v1', 'etablissement', (select to_jsonb(p) - 'owner_id' - 'imprimantes' from caisse_parametres p where owner_id = proprio),
    'periode', jsonb_build_object('debut', p_debut, 'fin', p_fin), 'genere_le', now(),
    'tickets', (select coalesce(jsonb_agg(to_jsonb(t) - 'owner_id' order by numero), '[]'::jsonb) from caisse_tickets t where owner_id = proprio and jour between p_debut and p_fin),
    'clotures', (select coalesce(jsonb_agg(to_jsonb(z) - 'owner_id' order by numero), '[]'::jsonb) from caisse_clotures z where owner_id = proprio and debut between p_debut and p_fin),
    'journal', (select coalesce(jsonb_agg(to_jsonb(j) - 'owner_id' order by numero), '[]'::jsonb) from caisse_journal j where owner_id = proprio
      and caisse_jour(proprio, cree_le) between p_debut and p_fin));
  empreinte := caisse_sha(contenu::text);
  perform caisse_journaliser(proprio, 'archive', format('Archive du %s au %s', to_char(p_debut, 'DD/MM/YYYY'), to_char(p_fin, 'DD/MM/YYYY')),
    '', '', jsonb_build_object('empreinte', empreinte));
  return json_build_object('contenu', contenu, 'empreinte', empreinte, 'signature', caisse_signer(proprio, empreinte));
end $$;

-- Traçabilité des changements de prix et de TVA
create or replace function public.caisse_trace_article() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and (new.prix is distinct from old.prix or new.tva is distinct from old.tva) then
    perform caisse_journaliser(new.owner_id, 'modif_article', format('%s : %s € (TVA %s %%) → %s € (TVA %s %%)', new.nom, old.prix, old.tva, new.prix, new.tva),
      '', 'Espace gérant', jsonb_build_object('article', new.id));
  elsif tg_op = 'INSERT' then
    perform caisse_journaliser(new.owner_id, 'creation_article', format('Nouvel article : %s à %s € (TVA %s %%)', new.nom, new.prix, new.tva),
      '', 'Espace gérant', jsonb_build_object('article', new.id));
  end if;
  return new;
end $$;
drop trigger if exists caisse_articles_trace on public.caisse_articles;
create trigger caisse_articles_trace after insert or update on public.caisse_articles for each row execute function public.caisse_trace_article();

-- ------------------------------------------------------------------ Qui peut appeler quoi
do $$ declare f text; begin
  -- Fonctions internes : jamais appelables depuis l'appli
  foreach f in array array['caisse_jour(uuid,timestamptz)', 'caisse_signer(uuid,text)', 'caisse_compteurs_verrou(uuid)',
    'caisse_journaliser(uuid,text,text,text,text,jsonb)', 'caisse_totaux(uuid,date,date)', 'caisse_creer_cloture(uuid,text,date,date)',
    'caisse_clotures_auto(uuid,date)', 'caisse_creer_ticket(uuid,text,jsonb,jsonb,numeric,uuid,text,text,uuid,text,int,uuid,text)',
    'caisse_ticket_json(caisse_tickets,int)', 'caisse_appareil(text)', 'caisse_ctx(text,text)', 'caisse_commande_json(uuid)',
    'caisse_avoir_interne(uuid,uuid,text,text,uuid,text,text)', 'caisse_trace_article()', 'caisse_interdit()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  -- Terminal (appareil autorisé + code PIN)
  foreach f in array array['caisse_init(text)', 'caisse_identifier(text,uuid,text)', 'caisse_deconnecter(text,text)', 'caisse_etat(text,text)',
    'caisse_commande_ouvrir(text,text,uuid,text,int)', 'caisse_commande_maj(text,text,uuid,uuid,text,int)', 'caisse_ajouter(text,text,uuid,jsonb)',
    'caisse_ligne_maj(text,text,uuid,int,numeric,text)', 'caisse_ligne_annuler(text,text,uuid,int,text)', 'caisse_envoyer(text,text,uuid)',
    'caisse_commande_abandonner(text,text,uuid)', 'caisse_encaisser(text,text,uuid,jsonb)', 'caisse_ticket(text,text,uuid,boolean)',
    'caisse_tickets_jour(text,text)', 'caisse_avoir(text,text,uuid,text,text)', 'caisse_appairer(text)', 'caisse_tiroir(text,text,text)', 'caisse_rapport_x(text,text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
  -- Espace gérant (compte connecté)
  foreach f in array array['caisse_creer_appareil(text)', 'caisse_code_appairage(text)', 'caisse_clotures_a_jour()', 'caisse_rapport(date,date)',
    'caisse_avoir_gerant(uuid,text,text)', 'caisse_verifier()', 'caisse_archive(date,date)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
