-- =====================================================================
-- Caisse du Bistrot — v16 (à exécuter APRÈS caisse_v1.sql, ré-exécutable ; indépendant des autres versions)
-- Ancrage externe des données fiscales (horodatage OpenTimestamps).
--
-- Pourquoi : la chaîne SHA-256 et la signature HMAC empêchent l'appli de modifier un ticket,
-- mais le propriétaire de la base (éditeur SQL de Supabase) pourrait désactiver les protections,
-- réécrire un ticket et recalculer toute la chaîne avec la clé, qui est dans la même base.
--
-- Parade : après chaque clôture journalière (Z), la base crée un « sceau » qui fige l'état des trois
-- chaînes (dernier ticket, dernier événement du journal, dernière clôture). La caisse envoie l'empreinte
-- SHA-256 de ce sceau à des serveurs d'horodatage publics et gratuits (OpenTimestamps), qui l'inscrivent
-- dans la blockchain Bitcoin. La preuve reçue est gardée ici et téléchargeable.
-- Réécrire un ticket déjà scellé change toutes les empreintes suivantes : le sceau ne correspond plus,
-- et personne (pas même le propriétaire de la base) ne peut fabriquer une preuve datée du passé.
--
-- Vérification indépendante : télécharger le sceau (.txt) et sa preuve (.ots) depuis l'espace gérant
-- et les déposer sur https://opentimestamps.org (onglet Verify).
-- =====================================================================

-- ------------------------------------------------------------------ Sceaux (inaltérables)
create table if not exists public.caisse_sceaux (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete restrict,
  numero bigint not null,
  cree_le timestamptz not null,
  jour date not null,                       -- dernière journée clôturée couverte par le sceau
  ticket_num bigint not null,
  ticket_hash text not null,
  journal_num bigint not null,
  journal_hash text not null,
  cloture_num bigint not null,
  cloture_hash text not null,
  sceau_precedent text not null,            -- empreinte du sceau précédent (les sceaux sont chaînés eux aussi)
  texte text not null,                      -- texte exact horodaté (fichier .txt téléchargeable)
  empreinte text not null,                  -- SHA-256 du texte : c'est elle qui est horodatée
  unique (owner_id, numero)
);

-- Preuves d'horodatage reçues des calendriers OpenTimestamps (une par calendrier)
create table if not exists public.caisse_sceaux_preuves (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete restrict,
  sceau_id uuid not null references public.caisse_sceaux(id) on delete restrict,
  calendrier text not null,
  preuve bytea not null check (octet_length(preuve) between 1 and 8192),
  recu_le timestamptz not null default now(),
  unique (sceau_id, calendrier)
);

do $$ declare t text; begin
  foreach t in array array['caisse_sceaux', 'caisse_sceaux_preuves'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_inalterable', t);
    execute format('create trigger %I before update or delete on public.%I for each row execute function public.caisse_interdit()', t || '_inalterable', t);
    execute format('drop trigger if exists %I on public.%I', t || '_pas_de_vidage', t);
    execute format('create trigger %I before truncate on public.%I for each statement execute function public.caisse_interdit()', t || '_pas_de_vidage', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_lecture', t);
    execute format('create policy %I on public.%I for select to authenticated using (owner_id = public.mon_etablissement() and public.peut_gerer())', t || '_lecture', t);
  end loop;
end $$;

-- Calendriers acceptés (ceux du client officiel OpenTimestamps)
create or replace function public.caisse_calendriers() returns text[]
language sql immutable as $$
  select array['https://a.pool.opentimestamps.org', 'https://b.pool.opentimestamps.org',
               'https://a.pool.eternitywall.com', 'https://ots.btc.catallaxy.com'];
$$;

-- Texte canonique d'un sceau
create or replace function public.caisse_texte_sceau(s public.caisse_sceaux) returns text
language sql immutable as $$
  select concat_ws('|', 'SCEAU CAISSE', 'v1', s.owner_id, s.numero, public.caisse_horodatage(s.cree_le), s.jour,
    'tickets', s.ticket_num, s.ticket_hash, 'journal', s.journal_num, s.journal_hash,
    'clotures', s.cloture_num, s.cloture_hash, 'precedent', s.sceau_precedent);
$$;

-- Crée un sceau si une clôture journalière a été faite depuis le dernier sceau
create or replace function public.caisse_sceller(p_owner uuid) returns public.caisse_sceaux
language plpgsql security definer set search_path = public, extensions as $$
declare c caisse_compteurs; dernier caisse_sceaux; s caisse_sceaux;
begin
  select * into dernier from caisse_sceaux where owner_id = p_owner order by numero desc limit 1;
  if not exists (select 1 from caisse_clotures where owner_id = p_owner and type = 'jour' and numero > coalesce(dernier.cloture_num, 0)) then
    return null; end if;
  c := caisse_compteurs_verrou(p_owner);   -- verrou : un seul sceau à la fois
  select * into dernier from caisse_sceaux where owner_id = p_owner order by numero desc limit 1;
  if not exists (select 1 from caisse_clotures where owner_id = p_owner and type = 'jour' and numero > coalesce(dernier.cloture_num, 0)) then
    return null; end if;
  s.id := gen_random_uuid(); s.owner_id := p_owner; s.numero := coalesce(dernier.numero, 0) + 1; s.cree_le := clock_timestamp();
  s.jour := (select max(debut) from caisse_clotures where owner_id = p_owner and type = 'jour');
  s.ticket_num := c.ticket_num; s.ticket_hash := c.ticket_hash;
  s.journal_num := c.journal_num; s.journal_hash := c.journal_hash;
  s.cloture_num := c.cloture_num; s.cloture_hash := c.cloture_hash;
  s.sceau_precedent := coalesce(dernier.empreinte, '');
  s.texte := caisse_texte_sceau(s);
  s.empreinte := caisse_sha(s.texte);
  insert into caisse_sceaux select s.*;
  perform caisse_journaliser(p_owner, 'sceau', format('Sceau n°%s : tickets jusqu''au n°%s, journal jusqu''au n°%s, clôtures jusqu''au n°%s',
    s.numero, s.ticket_num, s.journal_num, s.cloture_num), '', '', jsonb_build_object('sceau', s.id, 'empreinte', s.empreinte));
  return s;
end $$;

-- Sceaux à horodater : met les clôtures à jour, scelle si besoin, renvoie les sceaux sans preuve
create or replace function public.caisse_sceaux_attente(p_owner uuid) returns json
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform caisse_clotures_auto(p_owner, caisse_jour(p_owner, now()));
  perform caisse_sceller(p_owner);
  return (select coalesce(json_agg(json_build_object('id', s.id, 'numero', s.numero, 'empreinte', s.empreinte) order by s.numero), '[]'::json)
    from (select * from caisse_sceaux s where owner_id = p_owner
            and not exists (select 1 from caisse_sceaux_preuves p where p.sceau_id = s.id)
          order by numero limit 20) s);
end $$;

-- Enregistre la preuve renvoyée par un calendrier
create or replace function public.caisse_sceau_preuve_interne(p_owner uuid, p_sceau uuid, p_calendrier text, p_preuve text,
  p_employe text, p_appareil text) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
declare s caisse_sceaux; octets bytea; n int;
begin
  select * into s from caisse_sceaux where id = p_sceau and owner_id = p_owner;
  if s.id is null then raise exception 'Sceau introuvable.'; end if;
  if not (p_calendrier = any(caisse_calendriers())) then raise exception 'Calendrier d''horodatage inconnu.'; end if;
  begin octets := decode(coalesce(p_preuve, ''), 'base64');
  exception when others then raise exception 'Preuve d''horodatage illisible.'; end;
  if octet_length(octets) not between 1 and 8192 then raise exception 'Preuve d''horodatage illisible.'; end if;
  insert into caisse_sceaux_preuves (owner_id, sceau_id, calendrier, preuve) values (p_owner, s.id, p_calendrier, octets)
    on conflict (sceau_id, calendrier) do nothing;
  get diagnostics n = row_count;
  if n > 0 then
    perform caisse_journaliser(p_owner, 'ancrage', format('Sceau n°%s horodaté par %s', s.numero, regexp_replace(p_calendrier, '^https://', '')),
      p_employe, p_appareil, jsonb_build_object('sceau', s.id, 'calendrier', p_calendrier));
  end if;
  return n > 0;
end $$;

-- ------------------------------------------------------------------ Depuis la caisse (appareil + code)
create or replace function public.caisse_sceaux_a_ancrer(p_token text, p_op text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  return caisse_sceaux_attente(x.owner);
end $$;

create or replace function public.caisse_sceau_preuve(p_token text, p_op text, p_sceau uuid, p_calendrier text, p_preuve text) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  return caisse_sceau_preuve_interne(x.owner, p_sceau, p_calendrier, p_preuve, x.employe_nom, x.appareil_nom);
end $$;

-- ------------------------------------------------------------------ Depuis l'espace gérant
create or replace function public.caisse_sceaux_a_ancrer_gerant() returns json
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := public.mon_etablissement();
begin
  if proprio is null or not public.peut_gerer() then raise exception 'Accès refusé.'; end if;
  return caisse_sceaux_attente(proprio);
end $$;

create or replace function public.caisse_sceau_preuve_gerant(p_sceau uuid, p_calendrier text, p_preuve text) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := public.mon_etablissement();
begin
  if proprio is null or not public.peut_gerer() then raise exception 'Accès refusé.'; end if;
  return caisse_sceau_preuve_interne(proprio, p_sceau, p_calendrier, p_preuve, 'Espace gérant', 'Espace gérant');
end $$;

-- Liste des sceaux et de leurs preuves (base64), les plus récents d'abord
create or replace function public.caisse_sceaux_liste(p_limite int default 60) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := public.mon_etablissement();
begin
  if proprio is null or not public.peut_gerer() then raise exception 'Accès refusé.'; end if;
  return (select coalesce(json_agg(json_build_object('id', s.id, 'numero', s.numero, 'cree_le', s.cree_le, 'jour', s.jour,
      'ticket_num', s.ticket_num, 'journal_num', s.journal_num, 'cloture_num', s.cloture_num, 'texte', s.texte, 'empreinte', s.empreinte,
      'preuves', (select coalesce(json_agg(json_build_object('calendrier', p.calendrier, 'recu_le', p.recu_le,
          'preuve', translate(encode(p.preuve, 'base64'), E'\n', '')) order by p.calendrier), '[]'::json)
        from caisse_sceaux_preuves p where p.sceau_id = s.id)) order by s.numero desc), '[]'::json)
    from (select * from caisse_sceaux where owner_id = proprio order by numero desc limit greatest(1, least(coalesce(p_limite, 60), 400))) s);
end $$;

-- Contrôle des sceaux : texte, empreinte, chaînage, et concordance avec les tickets, le journal et les clôtures
create or replace function public.caisse_sceaux_verifier() returns json
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := public.mon_etablissement(); s caisse_sceaux; prec text := ''; attendu bigint := 1;
  erreurs text[] := '{}'; n int := 0; ancres int := 0;
begin
  if proprio is null or not public.peut_gerer() then raise exception 'Accès refusé.'; end if;
  for s in select * from caisse_sceaux where owner_id = proprio order by numero loop
    n := n + 1;
    if s.numero <> attendu then erreurs := erreurs || format('Sceau n°%s : numérotation interrompue (attendu n°%s).', s.numero, attendu); end if;
    if s.sceau_precedent <> prec or s.texte <> caisse_texte_sceau(s) or s.empreinte <> caisse_sha(s.texte) then
      erreurs := erreurs || format('Sceau n°%s : texte ou empreinte invalide.', s.numero); end if;
    if s.ticket_num > 0 and not exists (select 1 from caisse_tickets where owner_id = proprio and numero = s.ticket_num and hash = s.ticket_hash) then
      erreurs := erreurs || format('Sceau n°%s : le ticket n°%s ne correspond plus au sceau (données modifiées après scellement).', s.numero, s.ticket_num); end if;
    if s.journal_num > 0 and not exists (select 1 from caisse_journal where owner_id = proprio and numero = s.journal_num and hash = s.journal_hash) then
      erreurs := erreurs || format('Sceau n°%s : l''événement n°%s du journal ne correspond plus au sceau.', s.numero, s.journal_num); end if;
    if s.cloture_num > 0 and not exists (select 1 from caisse_clotures where owner_id = proprio and numero = s.cloture_num and hash = s.cloture_hash) then
      erreurs := erreurs || format('Sceau n°%s : la clôture n°%s ne correspond plus au sceau.', s.numero, s.cloture_num); end if;
    if exists (select 1 from caisse_sceaux_preuves p where p.sceau_id = s.id) then ancres := ancres + 1; end if;
    prec := s.empreinte; attendu := s.numero + 1;
  end loop;
  return json_build_object('ok', coalesce(array_length(erreurs, 1), 0) = 0, 'sceaux', n, 'ancres', ancres, 'erreurs', to_json(erreurs));
end $$;

-- ------------------------------------------------------------------ Qui peut appeler quoi
do $$ declare f text; begin
  foreach f in array array['caisse_calendriers()', 'caisse_texte_sceau(caisse_sceaux)', 'caisse_sceller(uuid)', 'caisse_sceaux_attente(uuid)',
    'caisse_sceau_preuve_interne(uuid,uuid,text,text,text,text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['caisse_sceaux_a_ancrer(text,text)', 'caisse_sceau_preuve(text,text,uuid,text,text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
  foreach f in array array['caisse_sceaux_a_ancrer_gerant()', 'caisse_sceau_preuve_gerant(uuid,text,text)', 'caisse_sceaux_liste(int)', 'caisse_sceaux_verifier()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

select 'Caisse v16 installée : sceaux quotidiens horodatés (OpenTimestamps)' as resultat;
