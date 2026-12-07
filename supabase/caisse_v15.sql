-- =====================================================================
-- Caisse du Bistrot — v15 : renforcement fiscal (à exécuter APRÈS caisse_v12.sql et caisse_photos.sql, ré-exécutable)
-- Article 286-I-3° bis du CGI, BOI-TVA-DECLA-30-10-30 : inaltérabilité, sécurisation, conservation, archivage.
-- Voir docs/CONFORMITE-FISCALE.md. Ce script N'EST PAS une déclaration de conformité : le logiciel ne doit pas
-- être présenté comme conforme avant les tests et la validation juridique et technique.
--
--  1. Environnement (production / test) gravé une fois pour toutes : aucun test ne peut tourner en production.
--  2. Clé de signature : ni modifiable ni supprimable.
--  3. Lignes de note déjà payées : leurs données fiscales ne peuvent plus changer ni disparaître.
--  4. Changements des paramètres de l'établissement (raison sociale, SIRET, TVA…) inscrits au journal sécurisé.
--  5. Ouvertures et fermetures de caisse : empreinte SHA-256 inscrite au journal chaîné.
--  6. Archives fiscales stockées, chaînées, signées et inaltérables : une par mois (données complètes)
--     et une par an (récapitulatif des archives mensuelles), créées automatiquement avec les clôtures.
--  7. Vérification d'intégrité étendue aux archives.
--  8. Export complet pour l'administration fiscale.
-- =====================================================================

create extension if not exists pgcrypto;

-- ------------------------------------------------------------------ 1. Environnement
create table if not exists public.caisse_environnement (
  id int primary key default 1 check (id = 1),
  nom text not null check (nom in ('production', 'test')),
  cree_le timestamptz not null default now()
);
alter table public.caisse_environnement enable row level security;
revoke all on public.caisse_environnement from anon, authenticated;
-- La base qui reçoit ce script sans environnement défini est la PRODUCTION (les bases de test le déclarent avant).
insert into public.caisse_environnement (id, nom) values (1, 'production') on conflict (id) do nothing;

create or replace function public.caisse_interdit() returns trigger language plpgsql as $$
begin
  raise exception 'Donnée fiscale inaltérable : modification ou suppression interdite (corriger par un avoir).';
end $$;

create or replace function public.caisse_env() returns text
language sql stable security definer set search_path = public as $$ select nom from caisse_environnement where id = 1; $$;

-- Connu de la caisse : bandeau « MODE TEST » et mention sur les tickets d'une base de test
create or replace function public.caisse_environnement_info() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('environnement', coalesce(caisse_env(), 'production'), 'logiciel', 'Caisse du Bistrot', 'version', '15');
$$;

-- ------------------------------------------------------------------ 2 et inaltérabilité : environnement, clé de signature
do $$ declare t text; begin
  foreach t in array array['caisse_environnement', 'caisse_secrets'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_inalterable', t);
    execute format('create trigger %I before update or delete on public.%I for each row execute function public.caisse_interdit()', t || '_inalterable', t);
    execute format('drop trigger if exists %I on public.%I', t || '_pas_de_vidage', t);
    execute format('create trigger %I before truncate on public.%I for each statement execute function public.caisse_interdit()', t || '_pas_de_vidage', t);
  end loop;
  -- Les fermetures et ouvertures de caisse ne se vident pas non plus
  foreach t in array array['caisse_fermetures', 'caisse_ouvertures'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists %I on public.%I', t || '_pas_de_vidage', t);
      execute format('create trigger %I before truncate on public.%I for each statement execute function public.caisse_interdit()', t || '_pas_de_vidage', t);
    end if;
  end loop;
end $$;

-- ------------------------------------------------------------------ 3. Lignes payées
create or replace function public.caisse_lignes_payees() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if old.statut = 'payee' then raise exception 'Ligne déjà payée : suppression interdite (corriger par un avoir).'; end if;
    return old;
  end if;
  if old.statut = 'payee' and (new.statut, new.libelle, new.prix, new.tva, new.quantite, new.remise, new.ticket_id, new.article_id, new.commande_id, new.options)
       is distinct from (old.statut, old.libelle, old.prix, old.tva, old.quantite, old.remise, old.ticket_id, old.article_id, old.commande_id, old.options) then
    raise exception 'Ligne déjà payée : modification interdite (corriger par un avoir).';
  end if;
  return new;
end $$;
drop trigger if exists caisse_lignes_payees on public.caisse_lignes;
create trigger caisse_lignes_payees before update or delete on public.caisse_lignes for each row execute function public.caisse_lignes_payees();
drop trigger if exists caisse_lignes_pas_de_vidage on public.caisse_lignes;
create trigger caisse_lignes_pas_de_vidage before truncate on public.caisse_lignes for each statement execute function public.caisse_interdit();

-- ------------------------------------------------------------------ 4. Paramètres de l'établissement
create or replace function public.caisse_trace_parametres() returns trigger
language plpgsql security definer set search_path = public as $$
declare champs text[];
begin
  select array_agg(k order by k) into champs from jsonb_object_keys(to_jsonb(new)) k
    where k not in ('updated_at', 'imprimantes') and to_jsonb(new)->k is distinct from to_jsonb(old)->k;
  if champs is not null then
    perform caisse_journaliser(new.owner_id, 'parametres', 'Paramètres modifiés : ' || array_to_string(champs, ', '), '', 'Espace gérant',
      jsonb_build_object('avant', (select jsonb_object_agg(k, to_jsonb(old)->k) from unnest(champs) k),
                         'apres', (select jsonb_object_agg(k, to_jsonb(new)->k) from unnest(champs) k)));
  end if;
  return new;
end $$;
drop trigger if exists caisse_parametres_trace on public.caisse_parametres;
create trigger caisse_parametres_trace after update on public.caisse_parametres for each row execute function public.caisse_trace_parametres();

-- ------------------------------------------------------------------ 5. Ouvertures et fermetures : empreinte au journal chaîné
create or replace function public.caisse_empreinte_operation() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform caisse_journaliser(new.owner_id, 'empreinte_' || tg_argv[0],
    format('Empreinte de la %s n°%s', tg_argv[0], new.numero), new.employe_nom, new.appareil_nom,
    jsonb_build_object('id', new.id, 'sha256', caisse_sha(to_jsonb(new)::text)));
  return new;
end $$;
do $$ begin
  if to_regclass('public.caisse_fermetures') is not null then
    drop trigger if exists caisse_fermetures_empreinte on public.caisse_fermetures;
    create trigger caisse_fermetures_empreinte after insert on public.caisse_fermetures for each row execute function public.caisse_empreinte_operation('fermeture');
  end if;
  if to_regclass('public.caisse_ouvertures') is not null then
    drop trigger if exists caisse_ouvertures_empreinte on public.caisse_ouvertures;
    create trigger caisse_ouvertures_empreinte after insert on public.caisse_ouvertures for each row execute function public.caisse_empreinte_operation('ouverture');
  end if;
end $$;

-- ------------------------------------------------------------------ 6. Archives fiscales
create table if not exists public.caisse_archives (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete restrict,
  numero bigint not null,
  type text not null check (type in ('mois', 'annee', 'periode')),
  debut date not null,
  fin date not null,
  cree_le timestamptz not null,
  contenu text not null,            -- JSON exact archivé : sha256(contenu) = empreinte (vérifiable avec sha256sum)
  empreinte text not null,
  hash_precedent text not null,
  hash text not null,               -- sha256 du texte canonique (chaînage des archives)
  signature text not null,          -- HMAC-SHA256 du hash avec la clé de l'établissement
  unique (owner_id, numero)
);
create unique index if not exists caisse_archives_auto on public.caisse_archives (owner_id, type, debut) where type in ('mois', 'annee');
alter table public.caisse_archives enable row level security;
revoke all on public.caisse_archives from anon, authenticated;
grant select on public.caisse_archives to authenticated;
drop policy if exists caisse_archives_lecture on public.caisse_archives;
create policy caisse_archives_lecture on public.caisse_archives for select to authenticated
  using (owner_id = public.mon_etablissement() and public.peut_gerer());
drop trigger if exists caisse_archives_inalterable on public.caisse_archives;
create trigger caisse_archives_inalterable before update or delete on public.caisse_archives for each row execute function public.caisse_interdit();
drop trigger if exists caisse_archives_pas_de_vidage on public.caisse_archives;
create trigger caisse_archives_pas_de_vidage before truncate on public.caisse_archives for each statement execute function public.caisse_interdit();

alter table public.caisse_compteurs add column if not exists archive_num bigint not null default 0;
alter table public.caisse_compteurs add column if not exists archive_hash text not null default '';

create or replace function public.caisse_texte_archive(a public.caisse_archives) returns text
language sql immutable as $$
  select concat_ws('|', 'ARCHIVE', a.owner_id, a.numero, a.type, a.debut, a.fin, public.caisse_horodatage(a.cree_le), a.empreinte, a.hash_precedent);
$$;

-- Contenu d'une archive : toutes les données fiscales de la période, avec l'état des chaînes à cet instant
create or replace function public.caisse_contenu_archive(p_owner uuid, p_type text, p_debut date, p_fin date) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare r jsonb;
begin
  r := jsonb_build_object(
    'logiciel', 'Caisse du Bistrot', 'version', '15', 'environnement', coalesce(caisse_env(), 'production'),
    'type', p_type, 'periode', jsonb_build_object('debut', p_debut, 'fin', p_fin), 'genere_le', caisse_horodatage(clock_timestamp()),
    'etablissement', (select to_jsonb(p) - 'owner_id' - 'imprimantes' from caisse_parametres p where owner_id = p_owner),
    'clotures', (select coalesce(jsonb_agg(to_jsonb(z) - 'owner_id' order by numero), '[]'::jsonb) from caisse_clotures z
      where owner_id = p_owner and debut >= p_debut and fin <= p_fin));
  if p_type = 'annee' then
    -- archive annuelle : récapitulatif signé des archives mensuelles (qui contiennent le détail)
    r := r || jsonb_build_object('archives_mensuelles', (select coalesce(jsonb_agg(jsonb_build_object('numero', numero, 'debut', debut, 'fin', fin,
        'empreinte', empreinte, 'hash', hash, 'signature', signature) order by debut), '[]'::jsonb)
      from caisse_archives where owner_id = p_owner and type = 'mois' and debut >= p_debut and fin <= p_fin));
  else
    r := r || jsonb_build_object(
      'tickets', (select coalesce(jsonb_agg(to_jsonb(t) - 'owner_id' order by numero), '[]'::jsonb) from caisse_tickets t
        where owner_id = p_owner and jour between p_debut and p_fin),
      'journal', (select coalesce(jsonb_agg(to_jsonb(j) - 'owner_id' order by numero), '[]'::jsonb) from caisse_journal j
        where owner_id = p_owner and caisse_jour(p_owner, cree_le) between p_debut and p_fin),
      'fermetures', case when to_regclass('public.caisse_fermetures') is null then '[]'::jsonb else
        (select coalesce(jsonb_agg(to_jsonb(f) - 'owner_id' order by numero), '[]'::jsonb) from caisse_fermetures f where owner_id = p_owner and jour between p_debut and p_fin) end,
      'ouvertures', case when to_regclass('public.caisse_ouvertures') is null then '[]'::jsonb else
        (select coalesce(jsonb_agg(to_jsonb(o) - 'owner_id' order by numero), '[]'::jsonb) from caisse_ouvertures o where owner_id = p_owner and jour between p_debut and p_fin) end);
  end if;
  return r || jsonb_build_object('chaines', jsonb_build_object(
    'dernier_ticket', (select jsonb_build_object('numero', numero, 'hash', hash) from caisse_tickets where owner_id = p_owner and jour <= p_fin order by numero desc limit 1),
    'derniere_cloture', (select jsonb_build_object('numero', numero, 'hash', hash) from caisse_clotures where owner_id = p_owner and fin <= p_fin order by numero desc limit 1),
    'grand_total', (select jsonb_build_object('cumul', cumul, 'cumul_abs', cumul_abs) from caisse_tickets where owner_id = p_owner and jour <= p_fin order by numero desc limit 1)));
end $$;

create or replace function public.caisse_archiver(p_owner uuid, p_type text, p_debut date, p_fin date) returns public.caisse_archives
language plpgsql security definer set search_path = public, extensions as $$
declare c caisse_compteurs; a caisse_archives;
begin
  if p_type in ('mois', 'annee') then
    select * into a from caisse_archives where owner_id = p_owner and type = p_type and debut = p_debut;
    if a.id is not null then return a; end if;
  end if;
  c := caisse_compteurs_verrou(p_owner);
  a.id := gen_random_uuid(); a.owner_id := p_owner; a.numero := c.archive_num + 1; a.type := p_type;
  a.debut := p_debut; a.fin := p_fin; a.cree_le := clock_timestamp();
  a.contenu := caisse_contenu_archive_avec_notice(p_owner, p_type, p_debut, p_fin)::text;
  a.empreinte := caisse_sha(a.contenu);
  a.hash_precedent := c.archive_hash;
  a.hash := caisse_sha(caisse_texte_archive(a));
  a.signature := caisse_signer(p_owner, a.hash);
  insert into caisse_archives select a.*;
  update caisse_compteurs set archive_num = a.numero, archive_hash = a.hash where owner_id = p_owner;
  perform caisse_journaliser(p_owner, 'archive', format('Archive %s n°%s du %s au %s', case p_type when 'mois' then 'mensuelle' when 'annee' then 'annuelle' else 'de période' end,
    a.numero, to_char(p_debut, 'DD/MM/YYYY'), to_char(p_fin, 'DD/MM/YYYY')), '', '', jsonb_build_object('archive', a.id, 'empreinte', a.empreinte));
  return a;
end $$;

-- Archive automatique à chaque clôture mensuelle et annuelle
create or replace function public.caisse_archive_auto() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  if new.type in ('mois', 'annee') then perform caisse_archiver(new.owner_id, new.type, new.debut, new.fin); end if;
  return new;
end $$;
drop trigger if exists caisse_clotures_archive on public.caisse_clotures;
create trigger caisse_clotures_archive after insert on public.caisse_clotures for each row execute function public.caisse_archive_auto();

-- Archive d'une période choisie dans l'espace gérant : elle est désormais conservée elle aussi
create or replace function public.caisse_archive(p_debut date, p_fin date) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := public.mon_etablissement(); a caisse_archives;
begin
  if proprio is null or not public.est_admin() then raise exception 'Accès refusé.'; end if;
  if p_fin < p_debut then raise exception 'Période invalide.'; end if;
  a := caisse_archiver(proprio, 'periode', p_debut, p_fin);
  return caisse_archive_fichier(a.id);
end $$;

-- Fichier téléchargeable d'une archive (contenu exact + preuves)
create or replace function public.caisse_archive_fichier(p_archive uuid) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := public.mon_etablissement(); a caisse_archives;
begin
  if proprio is null or not public.peut_gerer() then raise exception 'Accès refusé.'; end if;
  select * into a from caisse_archives where id = p_archive and owner_id = proprio;
  if a.id is null then raise exception 'Archive introuvable.'; end if;
  return json_build_object('numero', a.numero, 'type', a.type, 'debut', a.debut, 'fin', a.fin, 'cree_le', caisse_horodatage(a.cree_le),
    'contenu', a.contenu, 'empreinte_sha256', a.empreinte, 'hash_precedent', a.hash_precedent, 'hash', a.hash, 'signature_hmac_sha256', a.signature,
    'verification', 'sha256(contenu) doit être égal à empreinte_sha256 ; la signature se vérifie avec caisse_verifier() dans la base.');
end $$;

create or replace function public.caisse_archives_liste() returns json
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := public.mon_etablissement();
begin
  if proprio is null or not public.peut_gerer() then raise exception 'Accès refusé.'; end if;
  return (select coalesce(json_agg(json_build_object('id', id, 'numero', numero, 'type', type, 'debut', debut, 'fin', fin,
      'cree_le', cree_le, 'empreinte', empreinte, 'taille', length(contenu)) order by numero desc), '[]'::json)
    from caisse_archives where owner_id = proprio);
end $$;

-- ------------------------------------------------------------------ 7. Vérification d'intégrité (tickets, journal, clôtures, archives)
create or replace function public.caisse_verifier_interne(proprio uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare prec text; attendu bigint; erreurs text[] := '{}'; n1 int := 0; n2 int := 0; n3 int := 0; n4 int := 0;
  t caisse_tickets; j caisse_journal; z caisse_clotures; a caisse_archives; cp caisse_compteurs;
begin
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
  prec := ''; attendu := 1;
  for a in select * from caisse_archives where owner_id = proprio order by numero loop
    n4 := n4 + 1;
    if a.numero <> attendu then erreurs := erreurs || format('Archive n°%s : numérotation interrompue.', a.numero); end if;
    if a.empreinte <> caisse_sha(a.contenu) then erreurs := erreurs || format('Archive n°%s : contenu altéré (empreinte différente).', a.numero); end if;
    if a.hash_precedent <> prec or a.hash <> caisse_sha(caisse_texte_archive(a)) or a.signature <> caisse_signer(proprio, a.hash) then
      erreurs := erreurs || format('Archive n°%s : chaînage ou signature invalide.', a.numero); end if;
    prec := a.hash; attendu := a.numero + 1;
  end loop;
  -- Les compteurs doivent pointer sur les derniers enregistrements
  select * into cp from caisse_compteurs where owner_id = proprio;
  if cp.owner_id is not null then
    if cp.ticket_num <> coalesce((select max(numero) from caisse_tickets where owner_id = proprio), 0) then erreurs := erreurs || 'Compteur de tickets incohérent.'::text; end if;
    if cp.journal_num <> coalesce((select max(numero) from caisse_journal where owner_id = proprio), 0) then erreurs := erreurs || 'Compteur du journal incohérent.'::text; end if;
  end if;
  return jsonb_build_object('ok', coalesce(array_length(erreurs, 1), 0) = 0, 'tickets', n1, 'evenements', n2, 'clotures', n3, 'archives', n4,
    'erreurs', to_jsonb(erreurs), 'environnement', coalesce(caisse_env(), 'production'), 'verifie_le', caisse_horodatage(clock_timestamp()));
end $$;

create or replace function public.caisse_verifier() returns json
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := public.mon_etablissement(); r jsonb;
begin
  if proprio is null or not public.peut_gerer() then raise exception 'Accès refusé.'; end if;
  r := caisse_verifier_interne(proprio);
  perform caisse_journaliser(proprio, 'verification', format('Vérification d''intégrité : %s ticket(s), %s événement(s), %s clôture(s), %s archive(s), %s anomalie(s)',
    r->>'tickets', r->>'evenements', r->>'clotures', r->>'archives', jsonb_array_length(r->'erreurs')));
  return r::json;
end $$;

-- ------------------------------------------------------------------ 8. Export complet pour l'administration fiscale
create or replace function public.caisse_export_fiscal(p_debut date, p_fin date) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := public.mon_etablissement(); r jsonb;
begin
  if proprio is null or not public.peut_gerer() then raise exception 'Accès refusé.'; end if;
  if p_fin < p_debut then raise exception 'Période invalide.'; end if;
  r := caisse_contenu_archive_avec_notice(proprio, 'periode', p_debut, p_fin) || jsonb_build_object(
    'archives', (select coalesce(jsonb_agg(jsonb_build_object('numero', numero, 'type', type, 'debut', debut, 'fin', fin, 'cree_le', cree_le,
        'empreinte', empreinte, 'hash_precedent', hash_precedent, 'hash', hash, 'signature', signature) order by numero), '[]'::jsonb)
      from caisse_archives where owner_id = proprio),
    'catalogue', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'nom', a.nom, 'prix', a.prix, 'tva', a.tva, 'actif', a.actif,
        'categorie', (select nom from caisse_categories k where k.id = a.categorie_id)) order by a.nom), '[]'::jsonb) from caisse_articles a where a.owner_id = proprio),
    'verification', caisse_verifier_interne(proprio),
    'description', jsonb_build_object(
      'tickets', 'Tickets de vente et avoirs : numéro continu, horodatage (UTC), lignes, totaux HT/TVA/TTC par taux, règlements, grand total perpétuel (cumul), chaînage SHA-256 (hash_precedent → hash) et signature HMAC-SHA256.',
      'journal', 'Journal des événements techniques (JET) chaîné et signé : connexions, annulations, avoirs, remises, ouvertures de tiroir, duplicatas, clôtures, archives, changements de prix et de paramètres.',
      'clotures', 'Clôtures journalières, mensuelles et annuelles figées, chaînées et signées, avec cumul perpétuel.',
      'fermetures', 'Fermetures de caisse (comptage du tiroir, écarts) — inaltérables, empreinte au journal.',
      'ouvertures', 'Ouvertures de caisse (fond compté) — inaltérables, empreinte au journal.',
      'archives', 'Archives périodiques inaltérables : sha256(contenu) = empreinte, chaînage et signature.'));
  perform caisse_journaliser(proprio, 'export_fiscal', format('Export fiscal du %s au %s', to_char(p_debut, 'DD/MM/YYYY'), to_char(p_fin, 'DD/MM/YYYY')),
    '', 'Espace gérant', jsonb_build_object('empreinte', caisse_sha(r::text)));
  return (r || jsonb_build_object('empreinte_export_sha256', caisse_sha(r::text)))::json;
end $$;


-- ------------------------------------------------------------------ BOFiP § 50 : détail ligne par ligne (prix unitaire, total HT de la ligne, taux de TVA)
-- Les nouveaux tickets enregistrent pour chaque ligne le prix unitaire TTC, le total TTC, le total HT et le taux de TVA.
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
  select coalesce(jsonb_agg(l || jsonb_build_object(
      'prix_unitaire_ttc', coalesce((l->>'prix')::numeric, 0),
      'montant_ttc', (l->>'montant')::numeric,
      'montant_ht', round((l->>'montant')::numeric / (1 + coalesce((l->>'tva')::numeric, 0) / 100), 2),
      'taux_tva', coalesce((l->>'tva')::numeric, 0)) order by n), '[]'::jsonb)
    into t.lignes from jsonb_array_elements(p_lignes) with ordinality x(l, n);
  select coalesce(sum((l->>'montant')::numeric), 0) into t.total_ttc from jsonb_array_elements(t.lignes) l;
  select coalesce(jsonb_agg(jsonb_build_object('taux', taux, 'ttc', ttc, 'ht', round(ttc / (1 + taux / 100), 2),
           'tva', ttc - round(ttc / (1 + taux / 100), 2)) order by taux), '[]'::jsonb)
    into t.detail_tva
    from (select (l->>'tva')::numeric taux, sum((l->>'montant')::numeric) ttc from jsonb_array_elements(t.lignes) l group by 1) x;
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

-- ------------------------------------------------------------------ BOFiP § 170 : exercice comptable, grand total de la période, total perpétuel
alter table public.caisse_parametres add column if not exists mois_debut_exercice int not null default 1;
do $$ begin
  alter table public.caisse_parametres add constraint caisse_parametres_exercice_check check (mois_debut_exercice between 1 and 12);
exception when duplicate_object then null; end $$;

create or replace function public.caisse_debut_exercice(p_owner uuid, p_jour date) returns date
language sql stable security definer set search_path = public as $$
  with m as (select coalesce((select mois_debut_exercice from caisse_parametres where owner_id = p_owner), 1) as mois)
  select case when extract(month from p_jour) >= m.mois then make_date(extract(year from p_jour)::int, m.mois, 1)
              else make_date(extract(year from p_jour)::int - 1, m.mois, 1) end from m;
$$;

create or replace function public.caisse_creer_cloture(p_owner uuid, p_type text, p_debut date, p_fin date) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare c caisse_compteurs; z caisse_clotures; dernier caisse_tickets; ex date;
begin
  if exists (select 1 from caisse_clotures where owner_id = p_owner and type = p_type and debut = p_debut) then return; end if;
  c := caisse_compteurs_verrou(p_owner);
  select * into dernier from caisse_tickets where owner_id = p_owner and jour <= p_fin order by numero desc limit 1;
  ex := caisse_debut_exercice(p_owner, p_debut);
  z.id := gen_random_uuid(); z.owner_id := p_owner; z.numero := c.cloture_num + 1; z.type := p_type;
  z.debut := p_debut; z.fin := p_fin; z.cree_le := clock_timestamp();
  z.totaux := caisse_totaux(p_owner, p_debut, p_fin) || jsonb_build_object(
    'exercice_debut', ex,
    'grand_total_periode', (select coalesce(sum(total_ttc), 0) from caisse_tickets where owner_id = p_owner and jour between ex and p_fin),
    'total_perpetuel', coalesce(dernier.cumul, 0), 'total_perpetuel_abs', coalesce(dernier.cumul_abs, 0));
  z.cumul := coalesce(dernier.cumul, 0); z.cumul_abs := coalesce(dernier.cumul_abs, 0);
  z.hash_precedent := c.cloture_hash;
  z.hash := caisse_sha(caisse_texte_cloture(z));
  z.signature := caisse_signer(p_owner, z.hash);
  insert into caisse_clotures select z.*;
  update caisse_compteurs set cloture_num = z.numero, cloture_hash = z.hash where owner_id = p_owner;
  perform caisse_journaliser(p_owner, 'cloture_' || p_type,
    format('Clôture %s n°%s du %s au %s', case p_type when 'jour' then 'journalière' when 'mois' then 'mensuelle' else 'annuelle (exercice)' end,
      z.numero, to_char(p_debut, 'DD/MM/YYYY'), to_char(p_fin, 'DD/MM/YYYY')), '', '', jsonb_build_object('cloture', z.id));
end $$;

-- Clôtures automatiques : journées, mois et EXERCICES terminés (exercice = année civile par défaut)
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
  for d in select distinct caisse_debut_exercice(p_owner, jour) from caisse_tickets t where owner_id = p_owner
      and (caisse_debut_exercice(p_owner, jour) + interval '1 year')::date <= p_jour
      and not exists (select 1 from caisse_clotures z where z.owner_id = p_owner and z.type = 'annee' and z.debut = caisse_debut_exercice(p_owner, t.jour)) order by 1 loop
    perform caisse_creer_cloture(p_owner, 'annee', d, (d + interval '1 year' - interval '1 day')::date); n := n + 1;
  end loop;
  return n;
end $$;

-- ------------------------------------------------------------------ BOFiP § 230 : notice explicative en français jointe aux archives
create or replace function public.caisse_notice_archive() returns jsonb
language sql immutable as $$
  select jsonb_build_object(
    'titre', 'Notice explicative de l''archive fiscale — logiciel de caisse « Caisse du Bistrot »',
    'format', 'JSON (RFC 8259), encodage UTF-8, format ouvert lisible par tout éditeur de texte ou tableur après conversion. Montants en euros, horodatages en UTC (ISO 8601).',
    'integrite', 'L''empreinte SHA-256 du texte exact de « contenu » est enregistrée dans l''archive (empreinte_sha256). Chaque archive est chaînée à la précédente (hash_precedent → hash) et signée (HMAC-SHA256, clé détenue par l''établissement). Vérification : sha256(contenu) = empreinte_sha256 ; la fonction caisse_verifier() recontrôle chaînes et signatures dans la base.',
    'etablissement', 'Identité de l''établissement (raison sociale, adresse, SIRET, n° de TVA) au moment de l''archivage.',
    'tickets', 'Une entrée par justificatif (vente ou avoir) : numero (continu, sans trou), type, jour (journée d''exploitation), cree_le (date et heure), appareil_nom (identifiant de la caisse), employe_nom, table_nom, couverts, lignes (libelle, quantite, prix_unitaire_ttc, montant_ttc, montant_ht, taux_tva, remise, options), total_ttc, total_ht, total_tva, detail_tva (par taux), reglements (mode et montant), rendu (monnaie rendue), ticket_origine et motif (pour un avoir), cumul (total perpétuel), cumul_abs (total perpétuel en valeur absolue), hash_precedent, hash, signature.',
    'avoirs', 'Une annulation ou un remboursement n''efface jamais la vente : un avoir (montants négatifs) est créé avec son motif, son auteur, son horodatage et le lien vers le ticket d''origine.',
    'journal', 'Journal des événements techniques (JET) : numero continu, cree_le, code, libelle, employe_nom, appareil_nom, donnees, chaînage et signature. Il trace notamment les annulations de lignes, remises, offerts, avoirs, duplicatas, ouvertures du tiroir, changements de prix et de paramètres, clôtures, archives, exports et vérifications.',
    'clotures', 'Clôtures journalières, mensuelles et annuelles (ou par exercice) : totaux de la période (par taux de TVA et par moyen de paiement), grand_total_periode (depuis le début de l''exercice), total_perpetuel, chaînage et signature.',
    'fermetures_ouvertures', 'Comptage du tiroir à l''ouverture et à la fermeture de caisse (fond, écarts, remise en banque).',
    'archives_mensuelles', 'Archive annuelle : liste signée des archives mensuelles de l''exercice (numéro, période, empreinte, signature).',
    'conservation', 'Données à conserver 6 ans (LPF art. L. 102 B). Une sauvegarde de la base n''est pas un archivage fiscal.');
$$;

-- Les archives créées désormais incluent la notice
create or replace function public.caisse_contenu_archive_avec_notice(p_owner uuid, p_type text, p_debut date, p_fin date) returns jsonb
language sql security definer set search_path = public as $$
  select caisse_contenu_archive(p_owner, p_type, p_debut, p_fin) || jsonb_build_object('notice', caisse_notice_archive());
$$;

-- ------------------------------------------------------------------ Qui peut appeler quoi
do $$ declare f text; begin
  foreach f in array array['caisse_interdit()', 'caisse_lignes_payees()', 'caisse_trace_parametres()', 'caisse_empreinte_operation()',
    'caisse_contenu_archive(uuid,text,date,date)', 'caisse_archiver(uuid,text,date,date)', 'caisse_archive_auto()', 'caisse_verifier_interne(uuid)',
    'caisse_texte_archive(public.caisse_archives)', 'caisse_env()', 'caisse_contenu_archive_avec_notice(uuid,text,date,date)',
    'caisse_debut_exercice(uuid,date)', 'caisse_creer_ticket(uuid,text,jsonb,jsonb,numeric,uuid,text,text,uuid,text,integer,uuid,text)',
    'caisse_creer_cloture(uuid,text,date,date)', 'caisse_clotures_auto(uuid,date)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['caisse_archive(date,date)', 'caisse_archive_fichier(uuid)', 'caisse_archives_liste()', 'caisse_verifier()', 'caisse_export_fiscal(date,date)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  execute 'revoke all on function public.caisse_environnement_info() from public';
  execute 'grant execute on function public.caisse_environnement_info() to anon, authenticated';
end $$;

-- Archives des mois et années déjà clôturés avant ce script
do $$ declare z record; begin
  for z in select owner_id, type, debut, fin from caisse_clotures where type in ('mois', 'annee') order by numero loop
    perform caisse_archiver(z.owner_id, z.type, z.debut, z.fin);
  end loop;
end $$;

select 'Caisse v15 installée : renforcement fiscal (environnement ' || caisse_env() || ')' as resultat;
