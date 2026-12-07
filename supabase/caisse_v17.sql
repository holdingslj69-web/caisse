-- =====================================================================
-- Caisse du Bistrot — v17 : contrôle fiscal mensuel automatique (à exécuter APRÈS caisse_v16.sql, ré-exécutable)
-- Chaque mois, GitHub Actions :
--   1. relance les tests fiscaux dans une base de TEST jetable (jamais la production) ;
--   2. appelle caisse_controle_mensuel() avec un code secret : contrôle des données RÉELLES
--      (chaînes et signatures, protections actives, clôtures et archive du mois, droits d'accès) ;
--   3. envoie le résumé détaillé à l'adresse e-mail de l'établissement, avec l'archive du mois en pièce jointe ;
--   4. signale l'envoi (caisse_controle_envoye) : tout est inscrit au journal sécurisé.
-- Le code secret se crée dans le SQL Editor : select caisse_controle_nouveau_code();  (affiché une seule fois)
-- =====================================================================

-- Adresse e-mail de l'établissement (renseignements de l'entreprise)
alter table public.caisse_parametres add column if not exists email text not null default '';
do $$ begin
  alter table public.caisse_parametres add constraint caisse_parametres_email_check
    check (email = '' or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$');
exception when duplicate_object then null; end $$;

-- Code secret du contrôle automatique (seule son empreinte est gardée)
create table if not exists public.caisse_controle_codes (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  code_hash text not null,
  cree_le timestamptz not null default now()
);
alter table public.caisse_controle_codes enable row level security;
revoke all on public.caisse_controle_codes from anon, authenticated;

-- Envois d'archives par e-mail (traçabilité, BOFiP § 240)
create table if not exists public.caisse_archives_envois (
  id bigserial primary key,
  owner_id uuid not null references auth.users(id) on delete restrict,
  archive_id uuid not null references public.caisse_archives(id) on delete restrict,
  destinataire text not null,
  envoye_le timestamptz not null default now()
);
alter table public.caisse_archives_envois enable row level security;
revoke all on public.caisse_archives_envois from anon, authenticated;
grant select on public.caisse_archives_envois to authenticated;
drop policy if exists caisse_archives_envois_lecture on public.caisse_archives_envois;
create policy caisse_archives_envois_lecture on public.caisse_archives_envois for select to authenticated
  using (owner_id = public.mon_etablissement() and public.peut_gerer());
drop trigger if exists caisse_archives_envois_inalterable on public.caisse_archives_envois;
create trigger caisse_archives_envois_inalterable before update or delete on public.caisse_archives_envois for each row execute function public.caisse_interdit();

-- À lancer dans le SQL Editor (le code ne s'affiche qu'une fois). Sans argument : l'établissement de la caisse.
create or replace function public.caisse_controle_nouveau_code(p_owner uuid default null) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := coalesce(p_owner, (select owner_id from caisse_compteurs order by owner_id limit 1)); code text := encode(gen_random_bytes(24), 'hex');
begin
  if proprio is null then raise exception 'Aucun établissement : fais d''abord une vente ou passe l''identifiant en argument.'; end if;
  insert into caisse_controle_codes (owner_id, code_hash) values (proprio, caisse_sha(code))
    on conflict (owner_id) do update set code_hash = excluded.code_hash, cree_le = now();
  perform caisse_journaliser(proprio, 'controle_code', 'Nouveau code du contrôle fiscal automatique', '', 'SQL Editor');
  return code;
end $$;

create or replace function public.caisse_controle_proprio(p_code text) returns uuid
language sql stable security definer set search_path = public, extensions as $$
  select owner_id from caisse_controle_codes where code_hash = caisse_sha(coalesce(p_code, ''));
$$;

-- Contrôle mensuel des données réelles. p_tests : résultat des tests automatiques envoyé par GitHub Actions.
create or replace function public.caisse_controle_mensuel(p_code text, p_tests jsonb) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := caisse_controle_proprio(p_code); p caisse_parametres; v jsonb; c jsonb := '[]'::jsonb;
  m_debut date; m_fin date; n int; a caisse_archives; ok_global boolean; dernier caisse_tickets;
  proteges text[] := array['caisse_tickets', 'caisse_journal', 'caisse_clotures', 'caisse_archives', 'caisse_secrets', 'caisse_environnement'];
  t text; manquants text[] := '{}'; ecritures text;
begin
  if proprio is null then raise exception 'Code de contrôle refusé.'; end if;
  select * into p from caisse_parametres where owner_id = proprio;
  m_debut := (date_trunc('month', caisse_jour(proprio, now())) - interval '1 month')::date;
  m_fin := (date_trunc('month', caisse_jour(proprio, now())) - interval '1 day')::date;
  -- Les périodes terminées sont clôturées (et archivées) si ce n'est pas déjà fait
  perform caisse_clotures_auto(proprio, caisse_jour(proprio, now()));
  v := caisse_verifier_interne(proprio);

  c := c || jsonb_build_object('point', 'Chaînage, signatures et numérotation continue (tickets, journal, clôtures, archives)',
    'ok', (v->>'ok')::boolean, 'detail', format('%s ticket(s), %s événement(s), %s clôture(s), %s archive(s) ; %s anomalie(s)',
      v->>'tickets', v->>'evenements', v->>'clotures', v->>'archives', jsonb_array_length(v->'erreurs')), 'erreurs', v->'erreurs');
  c := c || jsonb_build_object('point', 'Base déclarée « production »', 'ok', caisse_env() = 'production', 'detail', 'Environnement : ' || coalesce(caisse_env(), '?'));
  -- Protections actives (déclencheurs d'inaltérabilité non désactivés)
  foreach t in array proteges loop
    if not exists (select 1 from pg_trigger tg where tg.tgrelid = ('public.' || t)::regclass and not tg.tgisinternal
        and tg.tgenabled <> 'D' and tg.tgname like '%inalterable%') then manquants := manquants || t; end if;
  end loop;
  c := c || jsonb_build_object('point', 'Verrous d''inaltérabilité actifs (modification et suppression impossibles)',
    'ok', array_length(manquants, 1) is null, 'detail', case when array_length(manquants, 1) is null then 'Actifs sur ' || array_to_string(proteges, ', ')
      else 'DÉSACTIVÉS sur : ' || array_to_string(manquants, ', ') end);
  -- Aucun droit d'écriture pour l'application
  select string_agg(distinct table_name || ' (' || grantee || ')', ', ') into ecritures from information_schema.role_table_grants
    where table_schema = 'public' and grantee in ('anon', 'authenticated') and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
      and table_name = any(array['caisse_tickets', 'caisse_journal', 'caisse_clotures', 'caisse_archives', 'caisse_secrets', 'caisse_compteurs', 'caisse_fermetures', 'caisse_ouvertures']);
  c := c || jsonb_build_object('point', 'Aucun accès en écriture aux données fiscales depuis l''application', 'ok', ecritures is null,
    'detail', coalesce('Accès en écriture trouvés : ' || ecritures, 'Lecture seule pour l''application'));
  select count(*) into n from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and relname like 'caisse_%' and not relrowsecurity;
  c := c || jsonb_build_object('point', 'Sécurité par ligne (RLS) activée sur toutes les tables de la caisse', 'ok', n = 0, 'detail', n || ' table(s) sans RLS');
  -- Mois écoulé : clôtures et archive
  select count(*) into n from (select distinct jour from caisse_tickets where owner_id = proprio and jour between m_debut and m_fin) d
    where not exists (select 1 from caisse_clotures z where z.owner_id = proprio and z.type = 'jour' and z.debut = d.jour);
  c := c || jsonb_build_object('point', 'Clôtures journalières du mois écoulé', 'ok', n = 0, 'detail', case when n = 0 then 'Toutes présentes' else n || ' journée(s) sans clôture' end);
  if exists (select 1 from caisse_tickets where owner_id = proprio and jour between m_debut and m_fin) then
    c := c || jsonb_build_object('point', 'Clôture mensuelle du mois écoulé', 'ok',
      exists (select 1 from caisse_clotures where owner_id = proprio and type = 'mois' and debut = m_debut), 'detail', to_char(m_debut, 'MM/YYYY'));
    select * into a from caisse_archives where owner_id = proprio and type = 'mois' and debut = m_debut;
    c := c || jsonb_build_object('point', 'Archive mensuelle figée et intègre', 'ok', a.id is not null and a.empreinte = caisse_sha(a.contenu),
      'detail', case when a.id is null then 'Absente' else format('Archive n°%s, empreinte %s', a.numero, left(a.empreinte, 16)) end);
  else
    c := c || jsonb_build_object('point', 'Mois écoulé', 'ok', true, 'detail', 'Aucune vente en ' || to_char(m_debut, 'MM/YYYY') || ' : pas de clôture ni d''archive mensuelle attendue');
  end if;
  -- Avoirs : tous motivés et rattachés
  select count(*) into n from caisse_tickets where owner_id = proprio and type = 'avoir' and (coalesce(trim(motif), '') = '' or ticket_origine is null);
  c := c || jsonb_build_object('point', 'Avoirs avec motif et ticket d''origine', 'ok', n = 0, 'detail', case when n = 0 then 'Conformes' else n || ' avoir(s) incomplet(s)' end);
  -- Total perpétuel cohérent
  select * into dernier from caisse_tickets where owner_id = proprio order by numero desc limit 1;
  c := c || jsonb_build_object('point', 'Total perpétuel cohérent avec la somme des tickets', 'ok',
    dernier.id is null or dernier.cumul = (select coalesce(sum(total_ttc), 0) from caisse_tickets where owner_id = proprio),
    'detail', 'Total perpétuel : ' || coalesce(dernier.cumul, 0) || ' €');
  c := c || jsonb_build_object('point', 'Clé de signature présente', 'ok', exists (select 1 from caisse_secrets where owner_id = proprio), 'detail', 'HMAC-SHA256');
  c := c || jsonb_build_object('point', 'Tests automatisés (base de test)', 'ok', coalesce((p_tests->>'ok')::boolean, false),
    'detail', format('%s contrôle(s) réussi(s), %s en échec — version %s, commit %s', coalesce(p_tests->>'reussis', '?'), coalesce(p_tests->>'echecs', '?'),
      coalesce(p_tests->>'version', '?'), left(coalesce(p_tests->>'commit', '?'), 7)));
  c := c || jsonb_build_object('point', 'Adresse e-mail de l''établissement renseignée', 'ok', coalesce(p.email, '') <> '', 'detail', coalesce(nullif(p.email, ''), 'À renseigner dans l''espace gérant › Réglages'));

  select bool_and((x->>'ok')::boolean) into ok_global from jsonb_array_elements(c) x;
  perform caisse_journaliser(proprio, 'controle_mensuel', format('Contrôle fiscal mensuel : %s (%s point(s) en anomalie)',
      case when ok_global then 'tout est conforme aux contrôles' else 'ANOMALIES' end,
      (select count(*) from jsonb_array_elements(c) x where not (x->>'ok')::boolean)), '', 'Contrôle automatique',
    jsonb_build_object('controles', c, 'tests', p_tests));
  return json_build_object(
    'ok', ok_global, 'destinataire', nullif(p.email, ''), 'enseigne', p.enseigne, 'raison_sociale', p.raison_sociale, 'siret', p.siret,
    'mois', to_char(m_debut, 'YYYY-MM'), 'controle_le', caisse_horodatage(clock_timestamp()), 'controles', c,
    'chiffres_mois', (select jsonb_build_object('tickets', count(*) filter (where type = 'vente'), 'avoirs', count(*) filter (where type = 'avoir'),
        'total_ttc', coalesce(sum(total_ttc), 0)) from caisse_tickets where owner_id = proprio and jour between m_debut and m_fin),
    'archive', case when a.id is null or exists (select 1 from caisse_archives_envois e where e.archive_id = a.id) then null else
      json_build_object('id', a.id, 'numero', a.numero, 'debut', a.debut, 'fin', a.fin, 'contenu', a.contenu, 'empreinte_sha256', a.empreinte,
        'hash', a.hash, 'signature_hmac_sha256', a.signature, 'cree_le', caisse_horodatage(a.cree_le)) end);
end $$;

-- Après l'envoi de l'e-mail : trace de l'envoi de l'archive
create or replace function public.caisse_controle_envoye(p_code text, p_archive uuid, p_destinataire text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := caisse_controle_proprio(p_code); a caisse_archives;
begin
  if proprio is null then raise exception 'Code de contrôle refusé.'; end if;
  select * into a from caisse_archives where id = p_archive and owner_id = proprio;
  if a.id is null then raise exception 'Archive introuvable.'; end if;
  insert into caisse_archives_envois (owner_id, archive_id, destinataire) values (proprio, a.id, left(coalesce(p_destinataire, ''), 120));
  perform caisse_journaliser(proprio, 'archive_envoyee', format('Archive n°%s envoyée par e-mail à %s', a.numero, left(coalesce(p_destinataire, ''), 120)),
    '', 'Contrôle automatique', jsonb_build_object('archive', a.id, 'empreinte', a.empreinte));
end $$;

do $$ declare f text; begin
  foreach f in array array['caisse_controle_nouveau_code(uuid)', 'caisse_controle_proprio(text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['caisse_controle_mensuel(text,jsonb)', 'caisse_controle_envoye(text,uuid,text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;

select 'Caisse v17 installée : contrôle fiscal mensuel' as resultat;
