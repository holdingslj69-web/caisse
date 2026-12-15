-- =====================================================================
-- Caisse du Bistrot — v27 : VERSION FISCALE MAJEURE 16 (à exécuter après caisse_v26.sql, ré-exécutable)
--
-- 1. Signature asymétrique ECDSA P-256 (SHA-256) de chaque enregistrement fiscal, par un service de signature
--    EXTÉRIEUR à la base (Worker Cloudflare « signature-caisse », worker/signature-caisse.js) :
--      - la clé privée n'est jamais dans Supabase : personne qui administre la base ne peut signer à sa place ;
--      - le service tient son propre registre (numéro → empreinte) et refuse de signer deux fois un même numéro :
--        réécrire le passé et le re-signer est impossible, même avec tous les droits sur la base.
--    Sceaux reçus dans caisse_sceaux (inaltérable). Chaînes scellées : tickets, journal, clôtures, archives, exports.
--    La signature HMAC-SHA256 interne reste en place (double protection).
-- 2. Numéro de caisse (appareil_nom) inclus dans l'empreinte des tickets (format 2). Les tickets déjà enregistrés
--    gardent leur format (1) et restent vérifiables.
-- 3. Journal technique enrichi : version de l'application en service sur chaque appareil (déploiements),
--    codes personnels refusés, appareil retiré qui tente de se connecter, vérifications en échec.
-- 4. Exports pour clé USB scellés : empreinte SHA-256 du fichier, chaînée à l'export précédent et liée à la dernière
--    archive, signée (HMAC + ECDSA), inscrite au journal.
-- 5. Vérification : identifiant exact de tout enregistrement qui rompt une chaîne, contrôle des sceaux,
--    recherche d'un fichier de clé USB par son empreinte.
-- =====================================================================

-- ------------------------------------------------------------------ 2. Format 2 des tickets : numéro de caisse dans l'empreinte
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'caisse_tickets' and column_name = 'format') then
    alter table public.caisse_tickets add column format smallint default 1;     -- tickets existants : format 1
    alter table public.caisse_tickets alter column format drop default;         -- nouveaux tickets : format 2 (déclencheur)
  end if;
end $$;
create or replace function public.caisse_tickets_format() returns trigger language plpgsql as $$
begin new.format := coalesce(new.format, 2); return new; end $$;
drop trigger if exists caisse_tickets_format on public.caisse_tickets;
create trigger caisse_tickets_format before insert on public.caisse_tickets for each row execute function public.caisse_tickets_format();

create or replace function public.caisse_texte_ticket(t public.caisse_tickets) returns text
language sql immutable as $$
  select case when coalesce(t.format, 2) >= 2 then
    concat_ws('|', 'TICKET2', t.owner_id, t.numero, t.type, public.caisse_horodatage(t.cree_le), t.jour, t.appareil_nom, t.employe_nom,
      t.table_nom, t.couverts, t.lignes::text, t.total_ttc, t.total_ht, t.total_tva, t.detail_tva::text, t.reglements::text,
      t.rendu, coalesce(t.ticket_origine::text, ''), t.motif, t.cumul, t.cumul_abs, t.hash_precedent)
  else
    concat_ws('|', 'TICKET', t.owner_id, t.numero, t.type, public.caisse_horodatage(t.cree_le), t.jour, t.employe_nom,
      t.table_nom, t.couverts, t.lignes::text, t.total_ttc, t.total_ht, t.total_tva, t.detail_tva::text, t.reglements::text,
      t.rendu, coalesce(t.ticket_origine::text, ''), t.motif, t.cumul, t.cumul_abs, t.hash_precedent)
  end;
$$;

-- ------------------------------------------------------------------ 4. Exports scellés (dossier pour clé USB)
create table if not exists public.caisse_exports (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete restrict,
  numero bigint not null,
  cree_le timestamptz not null,
  nom text not null,                 -- nom du fichier .zip
  empreinte text not null,           -- SHA-256 du fichier .zip exact
  fichiers int not null default 0,
  debut date, fin date,
  genere_par text not null default '',
  appareil_nom text not null default '',
  archive_hash text not null default '',   -- empreinte de la dernière archive au moment de l'export (lien)
  hash_precedent text not null,
  hash text not null,
  signature text not null,
  unique (owner_id, numero)
);
alter table public.caisse_exports enable row level security;
revoke all on public.caisse_exports from anon, authenticated;
grant select on public.caisse_exports to authenticated;
drop policy if exists caisse_exports_lecture on public.caisse_exports;
create policy caisse_exports_lecture on public.caisse_exports for select to authenticated
  using (owner_id = public.mon_etablissement() and public.peut_gerer());

create or replace function public.caisse_texte_export(e public.caisse_exports) returns text
language sql immutable as $$
  select concat_ws('|', 'EXPORT', e.owner_id, e.numero, public.caisse_horodatage(e.cree_le), e.nom, e.empreinte, e.fichiers,
    coalesce(e.debut::text, ''), coalesce(e.fin::text, ''), e.genere_par, e.appareil_nom, e.archive_hash, e.hash_precedent);
$$;

-- ------------------------------------------------------------------ 1. Scellement asymétrique
-- Paramètres du service de signature (jamais lisibles depuis l'application)
create table if not exists public.caisse_scellement (
  id int primary key default 1 check (id = 1),
  url text not null default '',
  secret text not null default '',          -- secret d'appairage reçu du service (une seule fois)
  cle_id text not null default '',
  appaire_le timestamptz,
  actif boolean not null default false
);
alter table public.caisse_scellement enable row level security;
revoke all on public.caisse_scellement from anon, authenticated;

-- Clés publiques du service (pour vérifier les sceaux ; publiques par nature)
create table if not exists public.caisse_cles_publiques (
  cle_id text primary key,
  algorithme text not null default 'ECDSA P-256 SHA-256',
  pem text not null,
  recue_le timestamptz not null default now()
);
alter table public.caisse_cles_publiques enable row level security;
revoke all on public.caisse_cles_publiques from anon, authenticated;
grant select on public.caisse_cles_publiques to authenticated;
drop policy if exists caisse_cles_publiques_lecture on public.caisse_cles_publiques;
create policy caisse_cles_publiques_lecture on public.caisse_cles_publiques for select to authenticated using (public.peut_gerer());

-- Sceaux : signature ECDSA de chaque enregistrement, faite hors de la base
create table if not exists public.caisse_sceaux (
  id bigserial primary key,
  owner_id uuid not null references auth.users(id) on delete restrict,
  chaine text not null check (chaine in ('ticket', 'journal', 'cloture', 'archive', 'export')),
  numero bigint not null,
  hash text not null,
  signature text not null,           -- ECDSA P-256 / SHA-256, DER en base64 (vérifiable avec openssl)
  cle_id text not null,
  scelle_le text not null,           -- heure du service de signature (UTC, ISO 8601)
  recu_le timestamptz not null default now(),
  unique (owner_id, chaine, numero)
);
alter table public.caisse_sceaux enable row level security;
revoke all on public.caisse_sceaux from anon, authenticated;
grant select on public.caisse_sceaux to authenticated;
drop policy if exists caisse_sceaux_lecture on public.caisse_sceaux;
create policy caisse_sceaux_lecture on public.caisse_sceaux for select to authenticated
  using (owner_id = public.mon_etablissement() and public.peut_gerer());

-- Versions de l'application vues sur chaque appareil (déploiements)
create table if not exists public.caisse_versions_vues (
  owner_id uuid not null references auth.users(id) on delete restrict,
  appareil text not null,
  version text not null,
  vue_le timestamptz not null default now(),
  primary key (owner_id, appareil, version)
);
alter table public.caisse_versions_vues enable row level security;
revoke all on public.caisse_versions_vues from anon, authenticated;

-- Inaltérabilité : exports, sceaux, clés publiques, versions vues
do $$ declare t text; begin
  foreach t in array array['caisse_exports', 'caisse_sceaux', 'caisse_cles_publiques', 'caisse_versions_vues'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_inalterable', t);
    execute format('create trigger %I before update or delete on public.%I for each row execute function public.caisse_interdit()', t || '_inalterable', t);
    execute format('drop trigger if exists %I on public.%I', t || '_pas_de_vidage', t);
    execute format('create trigger %I before truncate on public.%I for each statement execute function public.caisse_interdit()', t || '_pas_de_vidage', t);
  end loop;
end $$;

-- Texte exact signé par le service : CAISSE-SCEAU|v1|<établissement>|<chaîne>|<numéro>|<hash>
create or replace function public.caisse_message_sceau(p_owner uuid, p_chaine text, p_numero bigint, p_hash text) returns text
language sql immutable as $$ select concat_ws('|', 'CAISSE-SCEAU', 'v1', p_owner, p_chaine, p_numero, p_hash) $$;

-- Empreinte d'un enregistrement d'une chaîne (null s'il n'existe pas)
create or replace function public.caisse_hash_de(p_owner uuid, p_chaine text, p_numero bigint, out id text, out hash text, out hash_precedent text)
language plpgsql stable security definer set search_path = public as $$
begin
  case p_chaine
    when 'ticket' then select t.id::text, t.hash, t.hash_precedent into id, hash, hash_precedent from caisse_tickets t where t.owner_id = p_owner and t.numero = p_numero;
    when 'journal' then select j.id::text, j.hash, j.hash_precedent into id, hash, hash_precedent from caisse_journal j where j.owner_id = p_owner and j.numero = p_numero;
    when 'cloture' then select z.id::text, z.hash, z.hash_precedent into id, hash, hash_precedent from caisse_clotures z where z.owner_id = p_owner and z.numero = p_numero;
    when 'archive' then select a.id::text, a.hash, a.hash_precedent into id, hash, hash_precedent from caisse_archives a where a.owner_id = p_owner and a.numero = p_numero;
    when 'export' then select e.id::text, e.hash, e.hash_precedent into id, hash, hash_precedent from caisse_exports e where e.owner_id = p_owner and e.numero = p_numero;
    else null;
  end case;
end $$;

-- Lot à sceller : pour chaque établissement et chaque chaîne, les enregistrements suivant le dernier sceau, dans l'ordre
create or replace function public.caisse_sceaux_lot(p_limite int default 150) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb := '[]'::jsonb; o uuid; ch text; dernier bigint; reste int := p_limite;
begin
  for o in select owner_id from caisse_compteurs order by owner_id loop
    foreach ch in array array['cloture', 'archive', 'export', 'ticket', 'journal'] loop
      exit when reste <= 0;
      select coalesce(max(numero), 0) into dernier from caisse_sceaux where owner_id = o and chaine = ch;
      r := r || coalesce((select jsonb_agg(x order by (x->>'numero')::bigint) from (
        select jsonb_build_object('owner', o, 'chaine', ch, 'numero', n.numero, 'hash', n.hash, 'hash_precedent', n.hash_precedent) x from (
          select numero, hash, hash_precedent from caisse_tickets where ch = 'ticket' and owner_id = o and numero > dernier
          union all select numero, hash, hash_precedent from caisse_journal where ch = 'journal' and owner_id = o and numero > dernier
          union all select numero, hash, hash_precedent from caisse_clotures where ch = 'cloture' and owner_id = o and numero > dernier
          union all select numero, hash, hash_precedent from caisse_archives where ch = 'archive' and owner_id = o and numero > dernier
          union all select numero, hash, hash_precedent from caisse_exports where ch = 'export' and owner_id = o and numero > dernier
          order by numero limit reste) n) s), '[]'::jsonb);
      reste := p_limite - jsonb_array_length(r);
    end loop;
  end loop;
  return r;
end $$;
revoke all on function public.caisse_sceaux_lot(int) from public, anon, authenticated;

-- Envoi du lot au service (asynchrone, après la fin de la transaction : ne ralentit ni ne bloque jamais un encaissement)
create or replace function public.caisse_sceller() returns int
language plpgsql security definer set search_path = public, extensions as $$
declare s caisse_scellement; lot jsonb;
begin
  select * into s from caisse_scellement where id = 1;
  if s.id is null or not s.actif or s.url = '' then return 0; end if;
  lot := caisse_sceaux_lot(150);
  if jsonb_array_length(lot) = 0 then return 0; end if;
  perform net.http_post(url := rtrim(s.url, '/') || '/sceller', body := jsonb_build_object('lot', lot),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-caisse-secret', s.secret), timeout_milliseconds := 20000);
  return jsonb_array_length(lot);
exception when others then return 0;   -- le scellement ne doit jamais empêcher une opération de caisse
end $$;
revoke all on function public.caisse_sceller() from public, anon, authenticated;

-- Après un ticket, une clôture, une archive ou un export : demande de scellement immédiate (sinon toutes les minutes)
create or replace function public.caisse_sceller_bientot() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin perform caisse_sceller(); return null; exception when others then return null; end $$;
do $$ declare t text; begin
  foreach t in array array['caisse_tickets', 'caisse_clotures', 'caisse_archives', 'caisse_exports'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_sceller', t);
    execute format('create trigger %I after insert on public.%I for each statement execute function public.caisse_sceller_bientot()', t || '_sceller', t);
  end loop;
end $$;

-- Retour du service : enregistrement des sceaux (appelé par le service avec le secret d'appairage)
create or replace function public.caisse_sceaux_enregistrer(p_secret text, p_sceaux jsonb) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare s caisse_scellement; x jsonb; r record; n int := 0; refus int := 0; o uuid;
begin
  select * into s from caisse_scellement where id = 1;
  if s.id is null or s.secret = '' or caisse_sha(coalesce(p_secret, '')) <> caisse_sha(s.secret) then raise exception 'Refusé.'; end if;
  for x in select * from jsonb_array_elements(coalesce(p_sceaux, '[]'::jsonb)) loop
    o := (x->>'owner')::uuid;
    select * into r from caisse_hash_de(o, x->>'chaine', (x->>'numero')::bigint);
    if r.hash is null or r.hash <> x->>'hash' then
      refus := refus + 1;
      if r.hash is not null then
        perform caisse_journaliser(o, 'sceau_refuse', format('Sceau refusé : %s n°%s (empreinte différente de celle de la caisse, id %s)', x->>'chaine', x->>'numero', r.id),
          '', 'Service de signature', jsonb_build_object('chaine', x->>'chaine', 'numero', x->>'numero', 'hash_signe', x->>'hash', 'hash_caisse', r.hash));
      end if;
      continue;
    end if;
    insert into caisse_sceaux (owner_id, chaine, numero, hash, signature, cle_id, scelle_le)
    values (o, x->>'chaine', (x->>'numero')::bigint, x->>'hash', x->>'signature', x->>'cle_id', x->>'le')
    on conflict (owner_id, chaine, numero) do nothing;
    if found then n := n + 1; end if;
  end loop;
  return json_build_object('enregistres', n, 'refuses', refus);
end $$;
revoke all on function public.caisse_sceaux_enregistrer(text, jsonb) from public;
grant execute on function public.caisse_sceaux_enregistrer(text, jsonb) to anon, authenticated;

-- Appairage avec le service (une seule fois, depuis le SQL Editor) :
--   select caisse_scellement_appairer('https://signature-caisse.<compte>.workers.dev', 'https://<projet>.supabase.co', '<clé publique anon Supabase>');
-- Le service crée lui-même sa clé privée (jamais montrée à personne) et renvoie le secret d'appairage et sa clé publique.
create or replace function public.caisse_scellement_appairer(p_url text, p_supabase_url text, p_cle_anon text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare rep extensions.http_response; res jsonb; o uuid;
begin
  if exists (select 1 from caisse_scellement where id = 1 and actif) then raise exception 'Déjà appairé : le service de signature ne s''appaire qu''une fois.'; end if;
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', '20000');
  rep := extensions.http(('POST', rtrim(p_url, '/') || '/appairer', array[]::extensions.http_header[], 'application/json',
    jsonb_build_object('supabase_url', rtrim(p_supabase_url, '/'), 'cle_anon', p_cle_anon)::text)::extensions.http_request);
  begin res := rep.content::jsonb; exception when others then res := jsonb_build_object('erreur', left(rep.content, 200)); end;
  if rep.status <> 200 or coalesce(res->>'secret', '') = '' then raise exception 'Appairage refusé : %', coalesce(res->>'erreur', 'statut ' || rep.status); end if;
  insert into caisse_scellement (id, url, secret, cle_id, appaire_le, actif) values (1, rtrim(p_url, '/'), res->>'secret', res->>'cle_id', now(), true)
    on conflict (id) do update set url = excluded.url, secret = excluded.secret, cle_id = excluded.cle_id, appaire_le = now(), actif = true;
  insert into caisse_cles_publiques (cle_id, pem) values (res->>'cle_id', res->>'cle_publique_pem') on conflict (cle_id) do nothing;
  for o in select owner_id from caisse_compteurs loop
    perform caisse_journaliser(o, 'scellement_appaire', format('Service de signature ECDSA appairé (clé %s)', res->>'cle_id'), '', 'SQL Editor',
      jsonb_build_object('url', rtrim(p_url, '/'), 'cle_id', res->>'cle_id', 'cle_publique_pem', res->>'cle_publique_pem'));
  end loop;
  perform caisse_sceller();
  return json_build_object('ok', true, 'cle_id', res->>'cle_id');
end $$;
revoke all on function public.caisse_scellement_appairer(text, text, text) from public, anon, authenticated;

-- Pour les tests uniquement : appairage sans appel réseau (refusé dans une base de production)
create or replace function public.caisse_scellement_appairer_test(p_url text, p_secret text, p_cle_id text, p_pem text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(caisse_env(), 'production') <> 'test' then raise exception 'Réservé aux bases de test.'; end if;
  insert into caisse_scellement (id, url, secret, cle_id, appaire_le, actif) values (1, p_url, p_secret, p_cle_id, now(), true)
    on conflict (id) do update set url = excluded.url, secret = excluded.secret, cle_id = excluded.cle_id, appaire_le = now(), actif = true;
  insert into caisse_cles_publiques (cle_id, pem) values (p_cle_id, p_pem) on conflict (cle_id) do nothing;
end $$;
revoke all on function public.caisse_scellement_appairer_test(text, text, text, text) from public, anon, authenticated;

-- Toutes les minutes : rattrapage des sceaux en attente
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('caisse-sceller') where exists (select 1 from cron.job where jobname = 'caisse-sceller');
    perform cron.schedule('caisse-sceller', '* * * * *', 'select public.caisse_sceller()');
  end if;
end $$;

-- ------------------------------------------------------------------ 4. Sceller un export (dossier pour clé USB)
create or replace function public.caisse_export_sceller_interne(proprio uuid, p_nom text, p_empreinte text, p_fichiers int, p_debut date, p_fin date,
  p_employe text, p_appareil text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare e caisse_exports; prec caisse_exports;
begin
  if coalesce(p_empreinte, '') !~ '^[0-9a-f]{64}$' then raise exception 'Empreinte SHA-256 invalide.'; end if;
  perform caisse_compteurs_verrou(proprio);
  select * into prec from caisse_exports where owner_id = proprio order by numero desc limit 1;
  e.id := gen_random_uuid(); e.owner_id := proprio; e.numero := coalesce(prec.numero, 0) + 1; e.cree_le := clock_timestamp();
  e.nom := left(coalesce(p_nom, ''), 120); e.empreinte := p_empreinte; e.fichiers := coalesce(p_fichiers, 0);
  e.debut := p_debut; e.fin := p_fin; e.genere_par := coalesce(p_employe, ''); e.appareil_nom := coalesce(p_appareil, '');
  e.archive_hash := coalesce((select hash from caisse_archives where owner_id = proprio order by numero desc limit 1), '');
  e.hash_precedent := coalesce(prec.hash, '');
  e.hash := caisse_sha(caisse_texte_export(e));
  e.signature := caisse_signer(proprio, e.hash);
  insert into caisse_exports select e.*;
  perform caisse_journaliser(proprio, 'export_scelle', format('Export n°%s scellé pour clé USB : %s (SHA-256 %s…)', e.numero, e.nom, left(e.empreinte, 16)),
    e.genere_par, e.appareil_nom, jsonb_build_object('export', e.id, 'empreinte', e.empreinte, 'hash', e.hash, 'archive_hash', e.archive_hash));
  return json_build_object('id', e.id, 'numero', e.numero);
end $$;
revoke all on function public.caisse_export_sceller_interne(uuid, text, text, int, date, date, text, text) from public, anon, authenticated;

create or replace function public.caisse_export_sceller(p_nom text, p_empreinte text, p_fichiers int, p_debut date, p_fin date) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare nom text;
begin
  if not caisse_dossier_peut() then raise exception 'Accès refusé.'; end if;
  select coalesce((select trim(first_name || ' ' || left(last_name, 1)) from employees where user_id = auth.uid()), 'Gérant') into nom;
  return caisse_export_sceller_interne(public.mon_etablissement(), p_nom, p_empreinte, p_fichiers, p_debut, p_fin, nom, 'Espace gérant');
end $$;

create or replace function public.caisse_export_sceller_caisse(p_token text, p_op text, p_nom text, p_empreinte text, p_fichiers int, p_debut date, p_fin date) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'controle_fiscal') then raise exception 'Ton profil ne permet pas d''exporter les données fiscales.'; end if;
  return caisse_export_sceller_interne(x.owner, p_nom, p_empreinte, p_fichiers, p_debut, p_fin, x.employe_nom, x.appareil_nom);
end $$;

-- Sceau complet d'un export (fichier « .sceau.json » à copier sur la clé USB avec le .zip)
create or replace function public.caisse_export_sceau_interne(proprio uuid, p_export uuid) returns json
language plpgsql stable security definer set search_path = public, extensions as $$
declare e caisse_exports; s caisse_sceaux; k caisse_cles_publiques;
begin
  select * into e from caisse_exports where id = p_export and owner_id = proprio;
  if e.id is null then raise exception 'Export introuvable.'; end if;
  select * into s from caisse_sceaux where owner_id = proprio and chaine = 'export' and numero = e.numero;
  select * into k from caisse_cles_publiques where cle_id = s.cle_id;
  return json_build_object(
    'objet', 'Sceau de l''export de données de caisse (à garder avec le fichier .zip)',
    'fichier', e.nom, 'empreinte_sha256_du_fichier', e.empreinte, 'nombre_de_fichiers', e.fichiers,
    'periode', json_build_object('debut', e.debut, 'fin', e.fin),
    'export_numero', e.numero, 'cree_le', caisse_horodatage(e.cree_le), 'genere_par', e.genere_par, 'appareil', e.appareil_nom,
    'lien_derniere_archive_hash', e.archive_hash, 'hash_precedent', e.hash_precedent,
    'texte_canonique', caisse_texte_export(e), 'hash', e.hash, 'signature_hmac_sha256', e.signature,
    'sceau_ecdsa', case when s.id is null then null else json_build_object('algorithme', 'ECDSA P-256 / SHA-256 (signature DER en base64)',
      'message_signe', caisse_message_sceau(proprio, 'export', e.numero, e.hash), 'signature_der_base64', s.signature, 'cle_id', s.cle_id,
      'scelle_le', s.scelle_le, 'cle_publique_pem', k.pem) end,
    'verification', json_build_array(
      '1. sha256(fichier .zip) doit être égal à empreinte_sha256_du_fichier (Mac/Linux : shasum -a 256 fichier.zip ; Windows : certutil -hashfile fichier.zip SHA256).',
      '2. sha256(texte_canonique) doit être égal à hash.',
      '3. Signature ECDSA : enregistrer message_signe (sans retour à la ligne) dans message.txt, la clé publique dans cle.pem, la signature décodée (base64 -d) dans sig.der, puis : openssl dgst -sha256 -verify cle.pem -signature sig.der message.txt → « Verified OK ».',
      '4. Le README_STRUCTURE.txt du .zip décrit chaque fichier, chaque colonne et le calcul des empreintes.'));
end $$;
revoke all on function public.caisse_export_sceau_interne(uuid, uuid) from public, anon, authenticated;

create or replace function public.caisse_export_sceau(p_export uuid) returns json
language plpgsql stable security definer set search_path = public, extensions as $$
begin
  if not caisse_dossier_peut() then raise exception 'Accès refusé.'; end if;
  return caisse_export_sceau_interne(public.mon_etablissement(), p_export);
end $$;
create or replace function public.caisse_export_sceau_caisse(p_token text, p_op text, p_export uuid) returns json
language plpgsql stable security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'controle_fiscal') then raise exception 'Accès refusé.'; end if;
  return caisse_export_sceau_interne(x.owner, p_export);
end $$;

-- ------------------------------------------------------------------ 3. Journal technique enrichi
-- Version de l'application en service sur un appareil (chaque nouvelle version est inscrite une fois par appareil)
create or replace function public.caisse_version_noter(p_owner uuid, p_appareil text, p_version text, p_employe text) returns void
language plpgsql security definer set search_path = public as $$
declare avant text;
begin
  if coalesce(p_version, '') !~ '^[0-9]+(\.[0-9]+){0,3}$' then return; end if;
  select version into avant from caisse_versions_vues where owner_id = p_owner and appareil = p_appareil order by vue_le desc limit 1;
  insert into caisse_versions_vues (owner_id, appareil, version) values (p_owner, left(p_appareil, 80), p_version) on conflict do nothing;
  if found then
    perform caisse_journaliser(p_owner, 'version', format('Version %s de l''application en service sur « %s »%s', p_version, left(p_appareil, 80),
      coalesce(' (avant : ' || avant || ')', ' (première utilisation)')), coalesce(p_employe, ''), left(p_appareil, 80),
      jsonb_build_object('version', p_version, 'precedente', avant));
  end if;
end $$;
revoke all on function public.caisse_version_noter(uuid, text, text, text) from public, anon, authenticated;

create or replace function public.caisse_version_appareil(p_token text, p_version text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare a caisse_appareils;
begin
  a := caisse_appareil(p_token);
  if a.id is null then return; end if;
  perform caisse_version_noter(a.owner_id, a.nom, p_version, '');
end $$;
create or replace function public.caisse_version_gestion(p_version text) returns void
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement();
begin
  if o is null or not public.peut_gerer() then return; end if;
  if not exists (select 1 from caisse_compteurs where owner_id = o) then return; end if;
  perform caisse_version_noter(o, 'Espace gérant', p_version, coalesce((select trim(first_name || ' ' || left(last_name, 1)) from employees where user_id = auth.uid()), 'Gérant'));
end $$;

-- Appareil retiré qui tente de se servir de la caisse (au plus une trace par heure et par appareil)
create or replace function public.caisse_acces_refuse(p_token text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare a caisse_appareils;
begin
  select * into a from caisse_appareils where token_hash = caisse_sha(coalesce(p_token, '')) and not active limit 1;
  if a.id is null then return; end if;
  if exists (select 1 from caisse_journal where owner_id = a.owner_id and code = 'acces_refuse' and donnees->>'appareil' = a.id::text
      and cree_le > now() - interval '1 hour') then return; end if;
  perform caisse_journaliser(a.owner_id, 'acces_refuse', format('Accès refusé : l''appareil retiré « %s » a tenté de se servir de la caisse', a.nom), '', a.nom,
    jsonb_build_object('appareil', a.id));
end $$;

-- Code personnel refusé (caisse ou autorisation d'un responsable) : chaque erreur et chaque blocage
create or replace function public.caisse_code_refuse() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from caisse_compteurs where owner_id = new.owner_id) then return null; end if;
  if new.pin_bloque_jusqu is not null and new.pin_bloque_jusqu is distinct from old.pin_bloque_jusqu and new.pin_bloque_jusqu > now() then
    perform caisse_journaliser(new.owner_id, 'acces_bloque', format('Code personnel de %s bloqué 15 minutes après 5 erreurs', trim(new.first_name || ' ' || left(new.last_name, 1))),
      trim(new.first_name || ' ' || left(new.last_name, 1)), '', jsonb_build_object('employe', new.id));
  elsif coalesce(new.pin_tries, 0) > coalesce(old.pin_tries, 0) then
    perform caisse_journaliser(new.owner_id, 'code_refuse', format('Code personnel incorrect pour %s (%s erreur(s) de suite)', trim(new.first_name || ' ' || left(new.last_name, 1)), new.pin_tries),
      trim(new.first_name || ' ' || left(new.last_name, 1)), '', jsonb_build_object('employe', new.id, 'essais', new.pin_tries));
  end if;
  return null;
exception when others then return null;
end $$;
drop trigger if exists caisse_code_refuse on public.employees;
create trigger caisse_code_refuse after update of pin_tries, pin_bloque_jusqu on public.employees for each row execute function public.caisse_code_refuse();

-- ------------------------------------------------------------------ 5. Vérification : identifiant exact, sceaux, recherche d'un fichier
create or replace function public.caisse_verifier_interne(proprio uuid) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare prec text; attendu bigint; erreurs jsonb := '[]'::jsonb; alertes jsonb := '[]'::jsonb; n1 int := 0; n2 int := 0; n3 int := 0; n4 int := 0; n5 int := 0;
  t caisse_tickets; j caisse_journal; z caisse_clotures; a caisse_archives; e caisse_exports; cp caisse_compteurs; s caisse_sceaux; r record;
  nb_sceaux int := 0; non_scelles int := 0; plus_vieux timestamptz;
  err text;
begin
  prec := ''; attendu := 1;
  for t in select * from caisse_tickets where owner_id = proprio order by numero loop
    n1 := n1 + 1;
    if t.numero <> attendu then erreurs := erreurs || jsonb_build_object('chaine', 'ticket', 'numero', t.numero, 'id', t.id, 'message', format('Ticket n°%s : numérotation interrompue (attendu n°%s).', t.numero, attendu)); end if;
    if t.hash_precedent <> prec then erreurs := erreurs || jsonb_build_object('chaine', 'ticket', 'numero', t.numero, 'id', t.id, 'message', format('Ticket n°%s : chaînage rompu (hash_precedent différent du ticket précédent).', t.numero));
    elsif t.hash <> caisse_sha(caisse_texte_ticket(t)) then erreurs := erreurs || jsonb_build_object('chaine', 'ticket', 'numero', t.numero, 'id', t.id, 'message', format('Ticket n°%s : contenu modifié (empreinte différente).', t.numero));
    elsif t.signature <> caisse_signer(proprio, t.hash) then erreurs := erreurs || jsonb_build_object('chaine', 'ticket', 'numero', t.numero, 'id', t.id, 'message', format('Ticket n°%s : signature HMAC invalide.', t.numero)); end if;
    prec := t.hash; attendu := t.numero + 1;
  end loop;
  prec := ''; attendu := 1;
  for j in select * from caisse_journal where owner_id = proprio order by numero loop
    n2 := n2 + 1;
    if j.numero <> attendu then erreurs := erreurs || jsonb_build_object('chaine', 'journal', 'numero', j.numero, 'id', j.id, 'message', format('Journal n°%s : numérotation interrompue.', j.numero)); end if;
    if j.hash_precedent <> prec or j.hash <> caisse_sha(caisse_texte_journal(j)) or j.signature <> caisse_signer(proprio, j.hash) then
      erreurs := erreurs || jsonb_build_object('chaine', 'journal', 'numero', j.numero, 'id', j.id, 'message', format('Journal n°%s : chaînage, empreinte ou signature invalide.', j.numero)); end if;
    prec := j.hash; attendu := j.numero + 1;
  end loop;
  prec := ''; attendu := 1;
  for z in select * from caisse_clotures where owner_id = proprio order by numero loop
    n3 := n3 + 1;
    if z.numero <> attendu then erreurs := erreurs || jsonb_build_object('chaine', 'cloture', 'numero', z.numero, 'id', z.id, 'message', format('Clôture n°%s : numérotation interrompue.', z.numero)); end if;
    if z.hash_precedent <> prec or z.hash <> caisse_sha(caisse_texte_cloture(z)) or z.signature <> caisse_signer(proprio, z.hash) then
      erreurs := erreurs || jsonb_build_object('chaine', 'cloture', 'numero', z.numero, 'id', z.id, 'message', format('Clôture n°%s : chaînage, empreinte ou signature invalide.', z.numero)); end if;
    prec := z.hash; attendu := z.numero + 1;
  end loop;
  prec := ''; attendu := 1;
  for a in select * from caisse_archives where owner_id = proprio order by numero loop
    n4 := n4 + 1;
    if a.numero <> attendu then erreurs := erreurs || jsonb_build_object('chaine', 'archive', 'numero', a.numero, 'id', a.id, 'message', format('Archive n°%s : numérotation interrompue.', a.numero)); end if;
    if a.empreinte <> caisse_sha(a.contenu) then erreurs := erreurs || jsonb_build_object('chaine', 'archive', 'numero', a.numero, 'id', a.id, 'message', format('Archive n°%s : contenu altéré (empreinte différente).', a.numero)); end if;
    if a.hash_precedent <> prec or a.hash <> caisse_sha(caisse_texte_archive(a)) or a.signature <> caisse_signer(proprio, a.hash) then
      erreurs := erreurs || jsonb_build_object('chaine', 'archive', 'numero', a.numero, 'id', a.id, 'message', format('Archive n°%s : chaînage ou signature invalide.', a.numero)); end if;
    prec := a.hash; attendu := a.numero + 1;
  end loop;
  prec := ''; attendu := 1;
  for e in select * from caisse_exports where owner_id = proprio order by numero loop
    n5 := n5 + 1;
    if e.numero <> attendu or e.hash_precedent <> prec or e.hash <> caisse_sha(caisse_texte_export(e)) or e.signature <> caisse_signer(proprio, e.hash) then
      erreurs := erreurs || jsonb_build_object('chaine', 'export', 'numero', e.numero, 'id', e.id, 'message', format('Export n°%s : chaînage, empreinte ou signature invalide.', e.numero)); end if;
    prec := e.hash; attendu := e.numero + 1;
  end loop;
  -- Sceaux ECDSA : chaque sceau doit porter l'empreinte actuelle de l'enregistrement (la signature se vérifie avec la clé publique)
  for s in select * from caisse_sceaux where owner_id = proprio order by chaine, numero loop
    nb_sceaux := nb_sceaux + 1;
    select * into r from caisse_hash_de(proprio, s.chaine, s.numero);
    if r.hash is null then erreurs := erreurs || jsonb_build_object('chaine', s.chaine, 'numero', s.numero, 'id', null, 'message', format('Sceau %s n°%s : l''enregistrement scellé a disparu.', s.chaine, s.numero));
    elsif r.hash <> s.hash then erreurs := erreurs || jsonb_build_object('chaine', s.chaine, 'numero', s.numero, 'id', r.id, 'message', format('%s n°%s : modifié après sa signature ECDSA (empreinte différente du sceau).', initcap(s.chaine), s.numero)); end if;
  end loop;
  if exists (select 1 from caisse_scellement where id = 1 and actif) then
    select count(*), min(le) into non_scelles, plus_vieux from (
      select t2.cree_le le from caisse_tickets t2 where t2.owner_id = proprio and not exists (select 1 from caisse_sceaux x where x.owner_id = proprio and x.chaine = 'ticket' and x.numero = t2.numero)
      union all select z2.cree_le from caisse_clotures z2 where z2.owner_id = proprio and not exists (select 1 from caisse_sceaux x where x.owner_id = proprio and x.chaine = 'cloture' and x.numero = z2.numero)
      union all select j2.cree_le from caisse_journal j2 where j2.owner_id = proprio and not exists (select 1 from caisse_sceaux x where x.owner_id = proprio and x.chaine = 'journal' and x.numero = j2.numero)) q;
    if non_scelles > 0 then
      alertes := alertes || jsonb_build_object('message', format('%s enregistrement(s) pas encore signé(s) par le service de signature (le plus ancien : %s).', non_scelles, caisse_horodatage(plus_vieux)),
        'grave', plus_vieux < now() - interval '1 hour');
      if plus_vieux < now() - interval '1 hour' then
        erreurs := erreurs || jsonb_build_object('chaine', 'sceaux', 'numero', null, 'id', null, 'message', format('Signature ECDSA en retard de plus d''une heure (%s enregistrement(s)) : vérifier le service de signature.', non_scelles));
      end if;
    end if;
  else
    alertes := alertes || jsonb_build_object('message', 'Service de signature ECDSA pas encore appairé : seule la signature HMAC interne protège les enregistrements.', 'grave', true);
  end if;
  select * into cp from caisse_compteurs where owner_id = proprio;
  if cp.owner_id is not null then
    if cp.ticket_num <> coalesce((select max(numero) from caisse_tickets where owner_id = proprio), 0) then erreurs := erreurs || jsonb_build_object('chaine', 'compteurs', 'message', 'Compteur de tickets incohérent.'); end if;
    if cp.journal_num <> coalesce((select max(numero) from caisse_journal where owner_id = proprio), 0) then erreurs := erreurs || jsonb_build_object('chaine', 'compteurs', 'message', 'Compteur du journal incohérent.'); end if;
  end if;
  return jsonb_build_object('ok', jsonb_array_length(erreurs) = 0, 'resultat', case when jsonb_array_length(erreurs) = 0 then 'CHAÎNE INTÈGRE' else 'CHAÎNE ROMPUE' end,
    'tickets', n1, 'evenements', n2, 'clotures', n3, 'archives', n4, 'exports', n5, 'sceaux', nb_sceaux, 'non_scelles', non_scelles,
    'erreurs', (select coalesce(jsonb_agg(x->>'message'), '[]'::jsonb) from jsonb_array_elements(erreurs) x),
    'ruptures', erreurs, 'alertes', alertes,
    'environnement', coalesce(caisse_env(), 'production'), 'verifie_le', caisse_horodatage(clock_timestamp()));
end $$;

create or replace function public.caisse_verifier() returns json
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := public.mon_etablissement(); r jsonb;
begin
  if proprio is null or not public.peut_gerer() then raise exception 'Accès refusé.'; end if;
  r := caisse_verifier_interne(proprio);
  perform caisse_journaliser(proprio, case when (r->>'ok')::boolean then 'verification' else 'verification_echec' end,
    format('Vérification d''intégrité : %s — %s ticket(s), %s événement(s), %s clôture(s), %s archive(s), %s export(s), %s sceau(x), %s anomalie(s)',
      r->>'resultat', r->>'tickets', r->>'evenements', r->>'clotures', r->>'archives', r->>'exports', r->>'sceaux', jsonb_array_length(r->'ruptures')),
    '', 'Espace gérant', jsonb_build_object('ruptures', r->'ruptures'));
  return r::json;
end $$;

-- Sceaux pour la vérification des signatures ECDSA dans le navigateur (par pages)
create or replace function public.caisse_sceaux_page(p_apres bigint default 0, p_limite int default 2000) returns json
language plpgsql stable security definer set search_path = public as $$
declare o uuid := public.mon_etablissement();
begin
  if o is null or not public.peut_gerer() then raise exception 'Accès refusé.'; end if;
  return json_build_object('owner', o,
    'cles', (select coalesce(json_agg(json_build_object('cle_id', cle_id, 'pem', pem)), '[]'::json) from caisse_cles_publiques),
    'sceaux', coalesce((select json_agg(json_build_object('id', s.id, 'chaine', s.chaine, 'numero', s.numero, 'hash', s.hash, 'signature', s.signature, 'cle_id', s.cle_id) order by s.id)
      from (select * from caisse_sceaux where owner_id = o and id > coalesce(p_apres, 0) order by id limit least(greatest(p_limite, 1), 5000)) s), '[]'::json));
end $$;

-- Résultat du contrôle des signatures ECDSA fait dans le navigateur : inscrit au journal
create or replace function public.caisse_verification_signatures(p_valides int, p_invalides jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); n int := jsonb_array_length(coalesce(p_invalides, '[]'::jsonb));
begin
  if o is null or not public.peut_gerer() then raise exception 'Accès refusé.'; end if;
  perform caisse_journaliser(o, case when n = 0 then 'verification_ecdsa' else 'verification_echec' end,
    format('Contrôle des signatures ECDSA : %s valide(s), %s invalide(s)', p_valides, n), '', 'Espace gérant',
    jsonb_build_object('invalides', coalesce(p_invalides, '[]'::jsonb)));
end $$;

-- Un fichier de la clé USB : retrouve à quoi correspond son empreinte SHA-256
create or replace function public.caisse_empreinte_chercher(p_empreinte text, p_nom text default '') returns json
language plpgsql security definer set search_path = public, extensions as $$
declare o uuid := public.mon_etablissement(); h text := lower(trim(coalesce(p_empreinte, ''))); r json;
begin
  if o is null or not public.peut_gerer() then raise exception 'Accès refusé.'; end if;
  select coalesce(
    (select json_build_object('trouve', true, 'type', 'export', 'titre', format('Export n°%s pour clé USB (%s)', e.numero, e.nom), 'le', caisse_horodatage(e.cree_le),
       'scelle', exists (select 1 from caisse_sceaux s where s.owner_id = o and s.chaine = 'export' and s.numero = e.numero), 'id', e.id)
       from caisse_exports e where e.owner_id = o and e.empreinte = h order by numero desc limit 1),
    (select json_build_object('trouve', true, 'type', 'archive', 'titre', format('Archive fiscale n°%s (%s au %s)', a.numero, to_char(a.debut, 'DD/MM/YYYY'), to_char(a.fin, 'DD/MM/YYYY')),
       'le', caisse_horodatage(a.cree_le), 'scelle', exists (select 1 from caisse_sceaux s where s.owner_id = o and s.chaine = 'archive' and s.numero = a.numero), 'id', a.id)
       from caisse_archives a where a.owner_id = o and a.empreinte = h limit 1),
    (select json_build_object('trouve', true, 'type', 'sauvegarde', 'titre', format('Copie de la journée du %s envoyée par e-mail', to_char(s.jour, 'DD/MM/YYYY')),
       'le', caisse_horodatage(s.envoye_le), 'scelle', false, 'id', s.id)
       from caisse_sauvegardes s where s.owner_id = o and s.empreinte = h and s.statut = 'envoye' limit 1),
    json_build_object('trouve', false)) into r;
  perform caisse_journaliser(o, case when (r->>'trouve')::boolean then 'fichier_verifie' else 'fichier_inconnu' end,
    format('Vérification d''un fichier (clé USB) : %s — %s', left(coalesce(nullif(p_nom, ''), 'sans nom'), 80),
      case when (r->>'trouve')::boolean then 'authentique : ' || (r->>'titre') else 'empreinte INCONNUE (fichier modifié ou étranger à la caisse)' end),
    '', 'Espace gérant', jsonb_build_object('empreinte', h));
  return r;
end $$;

-- Infos du scellement pour l'espace gérant
create or replace function public.caisse_scellement_infos() returns json
language plpgsql stable security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); s caisse_scellement;
begin
  if o is null or not public.peut_gerer() then raise exception 'Accès refusé.'; end if;
  select * into s from caisse_scellement where id = 1;
  return json_build_object('actif', coalesce(s.actif, false), 'cle_id', s.cle_id, 'appaire_le', s.appaire_le,
    'pem', (select pem from caisse_cles_publiques where cle_id = s.cle_id),
    'sceaux', (select count(*) from caisse_sceaux where owner_id = o),
    'dernier', (select max(recu_le) from caisse_sceaux where owner_id = o),
    'en_attente', (select count(*) from caisse_tickets t where t.owner_id = o and not exists (select 1 from caisse_sceaux x where x.owner_id = o and x.chaine = 'ticket' and x.numero = t.numero))
      + (select count(*) from caisse_journal j where j.owner_id = o and not exists (select 1 from caisse_sceaux x where x.owner_id = o and x.chaine = 'journal' and x.numero = j.numero)));
end $$;

-- ------------------------------------------------------------------ Dossier de contrôle : sceaux, clés publiques et exports en plus
create or replace function public.caisse_dossier_interne(proprio uuid, p_debut date, p_fin date, p_employe text, p_appareil text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare d date; f date; r jsonb;
begin
  d := coalesce(p_debut, (select min(jour) from caisse_tickets where owner_id = proprio), current_date);
  f := coalesce(p_fin, current_date);
  if f < d then raise exception 'Période invalide.'; end if;
  r := jsonb_build_object(
    'logiciel', 'Caisse du Bistrot', 'version_fiscale', '16',
    'genere_le', caisse_horodatage(clock_timestamp()),
    'genere_par', coalesce(p_employe, ''), 'appareil', coalesce(p_appareil, ''),
    'periode', jsonb_build_object('debut', d, 'fin', f),
    'export', caisse_export_contenu(proprio, d, f),
    'archives', (select coalesce(jsonb_agg(jsonb_build_object('numero', a.numero, 'type', a.type, 'debut', a.debut, 'fin', a.fin,
        'cree_le', caisse_horodatage(a.cree_le), 'contenu', a.contenu, 'empreinte_sha256', a.empreinte, 'hash_precedent', a.hash_precedent,
        'hash', a.hash, 'signature_hmac_sha256', a.signature,
        'verification', 'sha256(contenu) doit être égal à empreinte_sha256 ; sceau ECDSA dans csv/sceaux.csv (chaîne archive).') order by a.numero), '[]'::jsonb)
      from caisse_archives a where a.owner_id = proprio),
    'sceaux', (select coalesce(jsonb_agg(jsonb_build_object('chaine', s.chaine, 'numero', s.numero, 'hash', s.hash, 'signature_der_base64', s.signature,
        'cle_id', s.cle_id, 'scelle_le', s.scelle_le, 'message_signe', caisse_message_sceau(proprio, s.chaine, s.numero, s.hash)) order by s.chaine, s.numero), '[]'::jsonb)
      from caisse_sceaux s where s.owner_id = proprio),
    'cles_publiques', (select coalesce(jsonb_agg(jsonb_build_object('cle_id', cle_id, 'algorithme', algorithme, 'pem', pem, 'recue_le', caisse_horodatage(recue_le))), '[]'::jsonb) from caisse_cles_publiques),
    'exports', (select coalesce(jsonb_agg(jsonb_build_object('numero', e.numero, 'cree_le', caisse_horodatage(e.cree_le), 'nom', e.nom, 'empreinte', e.empreinte,
        'fichiers', e.fichiers, 'debut', e.debut, 'fin', e.fin, 'genere_par', e.genere_par, 'appareil', e.appareil_nom, 'archive_hash', e.archive_hash,
        'hash_precedent', e.hash_precedent, 'hash', e.hash, 'signature_hmac_sha256', e.signature) order by e.numero), '[]'::jsonb)
      from caisse_exports e where e.owner_id = proprio),
    'verification', caisse_verifier_interne(proprio));
  perform caisse_journaliser(proprio, 'dossier_controle',
    format('Dossier pour contrôle fiscal du %s au %s (%s archive(s))', to_char(d, 'DD/MM/YYYY'), to_char(f, 'DD/MM/YYYY'), jsonb_array_length(r->'archives')),
    coalesce(p_employe, ''), coalesce(p_appareil, ''), jsonb_build_object('empreinte', caisse_sha(r::text)));
  return r::json;
end $$;


-- ------------------------------------------------------------------ Archives et environnement : version fiscale 16
create or replace function public.caisse_contenu_archive(p_owner uuid, p_type text, p_debut date, p_fin date) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare r jsonb;
begin
  r := jsonb_build_object(
    'logiciel', 'Caisse du Bistrot', 'version', '16', 'environnement', coalesce(caisse_env(), 'production'),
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

create or replace function public.caisse_environnement_info() returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('environnement', coalesce(caisse_env(), 'production'), 'logiciel', 'Caisse du Bistrot', 'version', '16');
$$;

-- ------------------------------------------------------------------ Droits
do $$ declare f text; begin
  foreach f in array array['caisse_export_sceller(text,text,integer,date,date)', 'caisse_export_sceau(uuid)', 'caisse_version_gestion(text)',
                           'caisse_sceaux_page(bigint,integer)', 'caisse_verification_signatures(integer,jsonb)', 'caisse_empreinte_chercher(text,text)',
                           'caisse_scellement_infos()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  foreach f in array array['caisse_export_sceller_caisse(text,text,text,text,integer,date,date)', 'caisse_export_sceau_caisse(text,text,uuid)',
                           'caisse_version_appareil(text,text)', 'caisse_acces_refuse(text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
  foreach f in array array['caisse_hash_de(uuid,text,bigint)', 'caisse_code_refuse()', 'caisse_tickets_format()', 'caisse_sceller_bientot()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
end $$;

select 'Caisse v27 installée : version fiscale 16 (signature ECDSA hors base, n° de caisse dans l''empreinte, journal enrichi, exports scellés)' as resultat;
