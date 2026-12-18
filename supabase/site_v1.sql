-- ======================================================================
-- Le Bistrot — SITE INTERNET public, v1 (ré-exécutable, après caisse_v28.sql)
-- • site_reglages : la page du site (brouillon modifié dans l'espace réservé, version publiée lue par tous)
-- • site_public(lien) : ce que voit le visiteur (version publiée, carte de La Carte si publiée, réglages de réservation)
-- • site_reserver(...) : demande de réservation depuis le site → caisse_reservations (statut « demande », à confirmer à la caisse)
-- • photos du site : stockage public « site » (dossier = établissement), déposées par le gérant seulement
-- Espace réservé : propriétaire et administrateurs (est_admin()).
-- ======================================================================

create table if not exists public.site_reglages (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  lien text not null unique check (lien ~ '^[a-z0-9][a-z0-9-]{2,39}$'),
  brouillon jsonb not null default '{}'::jsonb,
  publie jsonb,
  publie_le timestamptz,
  resa jsonb not null default '{"active": true, "max_couverts": 8, "delai_heures": 2, "jours_max": 60, "creneaux": ["12:00","12:30","13:00","13:30","19:30","20:00","20:30","21:00"], "jours_fermes": [0]}'::jsonb,
  maj_le timestamptz not null default now(),
  constraint site_brouillon_taille check (pg_column_size(brouillon) < 400000),
  constraint site_publie_taille check (publie is null or pg_column_size(publie) < 400000)
);
alter table public.site_reglages enable row level security;
revoke all on public.site_reglages from anon, authenticated;
grant select on public.site_reglages to authenticated;
drop policy if exists site_reglages_lecture on public.site_reglages;
create policy site_reglages_lecture on public.site_reglages for select to authenticated
  using (owner_id = public.mon_etablissement() and public.acces_appli('site'));

-- Demandes venant du site : statut « demande » (à confirmer) et « refusee »
alter table public.caisse_reservations drop constraint if exists caisse_reservations_statut_check;
alter table public.caisse_reservations add constraint caisse_reservations_statut_check
  check (statut in ('demande', 'prevue', 'arrivee', 'annulee', 'absent', 'refusee'));
alter table public.caisse_reservations add column if not exists email text check (email is null or char_length(email) <= 120);

-- ------------------------------------------------------------------ Espace réservé
-- La caisse : e-mail dans la fiche de réservation, et demandes du site à confirmer (tous les jours à venir)
create or replace function public.caisse_resa_json(r caisse_reservations) returns jsonb language sql stable as $$
  select jsonb_build_object('id', r.id, 'jour', r.jour, 'heure', to_char(r.heure, 'HH24:MI'), 'nom', r.nom, 'telephone', r.telephone, 'email', r.email,
    'couverts', r.couverts, 'table_id', r.table_id, 'table', (select nom from caisse_tables where id = r.table_id), 'notes', r.notes,
    'allergies', r.allergies, 'allergies_note', r.allergies_note, 'fidele', r.client_jeton is not null, 'client_jeton', r.client_jeton, 'client_prenom', r.client_prenom,
    'statut', r.statut, 'commande_id', r.commande_id, 'source', r.source, 'cree_par', r.cree_par);
$$;
create or replace function public.caisse_reservations_demandes(p_token text, p_op text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  return coalesce((select json_agg(json_build_object('jour', r.jour, 'heure', to_char(r.heure, 'HH24:MI'), 'nom', r.nom, 'couverts', r.couverts) order by r.jour, r.heure)
    from caisse_reservations r where r.owner_id = x.owner and r.statut = 'demande' and r.jour >= (now() at time zone 'Europe/Paris')::date), '[]'::json);
end $$;
revoke all on function public.caisse_reservations_demandes(text, text) from public;
grant execute on function public.caisse_reservations_demandes(text, text) to anon, authenticated;

-- L'e-mail du client (demande du site) est effacé avec le nom, au bout d'un an
create or replace function public.site_menage() returns void language sql security definer set search_path = public as $$
  update caisse_reservations set email = null where email is not null and jour < (now() at time zone 'Europe/Paris')::date - 365;
$$;

create or replace function public.site_moi() returns json
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); g site_reglages; base text; n int := 0;
begin
  if o is null or not public.acces_appli('site') then raise exception 'Espace réservé au gérant.'; end if;
  perform public.site_menage();
  select * into g from site_reglages where owner_id = o;
  if not found then
    base := 'lespetitspotins';
    while exists (select 1 from site_reglages where lien = base || case when n = 0 then '' else '-' || n end) loop n := n + 1; end loop;
    insert into site_reglages (owner_id, lien) values (o, base || case when n = 0 then '' else '-' || n end) returning * into g;
  end if;
  return json_build_object('lien', g.lien, 'brouillon', g.brouillon, 'publie', g.publie, 'publie_le', g.publie_le, 'resa', g.resa, 'maj_le', g.maj_le,
    'carte_lien', (select lien from carte_reglages where owner_id = o and publiee),
    'demandes', (select count(*) from caisse_reservations where owner_id = o and statut = 'demande' and jour >= (now() at time zone 'Europe/Paris')::date));
end $$;

create or replace function public.site_enregistrer(p_brouillon jsonb) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); t timestamptz;
begin
  if o is null or not public.acces_appli('site') then raise exception 'Espace réservé au gérant.'; end if;
  if jsonb_typeof(p_brouillon) <> 'object' then raise exception 'Contenu du site illisible.'; end if;
  update site_reglages set brouillon = p_brouillon, maj_le = now() where owner_id = o returning maj_le into t;
  if t is null then raise exception 'Ouvre d''abord l''espace réservé.'; end if;
  return t;
end $$;

create or replace function public.site_publier() returns timestamptz
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); t timestamptz;
begin
  if o is null or not public.acces_appli('site') then raise exception 'Espace réservé au gérant.'; end if;
  update site_reglages set publie = brouillon, publie_le = now() where owner_id = o and brouillon <> '{}'::jsonb returning publie_le into t;
  if t is null then raise exception 'Rien à publier pour l''instant.'; end if;
  return t;
end $$;

create or replace function public.site_reglages_resa(p_resa jsonb) returns json
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); r jsonb; c text;
begin
  if o is null or not public.acces_appli('site') then raise exception 'Espace réservé au gérant.'; end if;
  r := jsonb_build_object(
    'active', coalesce((p_resa->>'active')::boolean, true),
    'max_couverts', least(greatest(coalesce((p_resa->>'max_couverts')::int, 8), 1), 40),
    'delai_heures', least(greatest(coalesce((p_resa->>'delai_heures')::int, 2), 0), 72),
    'jours_max', least(greatest(coalesce((p_resa->>'jours_max')::int, 60), 1), 365),
    'creneaux', coalesce((select jsonb_agg(distinct x order by x) from jsonb_array_elements_text(coalesce(p_resa->'creneaux', '[]')) x where x ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'), '[]'::jsonb),
    'jours_fermes', coalesce((select jsonb_agg(distinct x::int) from jsonb_array_elements_text(coalesce(p_resa->'jours_fermes', '[]')) x where x ~ '^[0-6]$'), '[]'::jsonb),
    'message', left(coalesce(p_resa->>'message', ''), 300));
  update site_reglages set resa = r, maj_le = now() where owner_id = o;
  return r::json;
end $$;

create or replace function public.site_changer_lien(p_lien text) returns text
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); l text := lower(trim(p_lien));
begin
  if o is null or not public.acces_appli('site') then raise exception 'Espace réservé au gérant.'; end if;
  if l !~ '^[a-z0-9][a-z0-9-]{2,39}$' then raise exception 'Adresse : 3 à 40 lettres minuscules, chiffres ou tirets.'; end if;
  if exists (select 1 from site_reglages where lien = l and owner_id <> o) then raise exception 'Cette adresse est déjà prise.'; end if;
  update site_reglages set lien = l where owner_id = o;
  return l;
end $$;

-- ------------------------------------------------------------------ Visiteurs
create or replace function public.site_public(p_lien text) returns json
language plpgsql stable security definer set search_path = public as $$
declare g site_reglages; c text;
begin
  select * into g from site_reglages where lien = lower(trim(p_lien)) and publie is not null;
  if not found then return null; end if;
  select lien into c from carte_reglages where owner_id = g.owner_id and publiee;
  return json_build_object('site', g.publie, 'publie_le', g.publie_le,
    'carte', case when c is not null then public.carte_contenu(g.owner_id) end, 'carte_lien', c,
    'resa', jsonb_build_object('active', coalesce((g.resa->>'active')::boolean, false), 'max_couverts', g.resa->'max_couverts',
      'delai_heures', g.resa->'delai_heures', 'jours_max', g.resa->'jours_max', 'creneaux', g.resa->'creneaux', 'jours_fermes', g.resa->'jours_fermes', 'message', g.resa->'message'));
end $$;

-- Demande de réservation : contrôles (jour, créneau, délai, taille du groupe), anti-abus, consentements séparés.
-- p_piege : champ caché du formulaire ; rempli = robot → on répond « reçu » sans rien enregistrer.
create or replace function public.site_reserver(p_lien text, p_jour date, p_heure text, p_nom text, p_telephone text, p_email text,
  p_couverts int, p_notes text, p_allergies text[], p_allergies_note text, p_consentement boolean, p_consentement_sante boolean, p_piege text default '')
returns json
language plpgsql security definer set search_path = public as $$
declare g site_reglages; auj date := (now() at time zone 'Europe/Paris')::date; quand timestamp; h time; tel text := regexp_replace(coalesce(p_telephone, ''), '[^0-9+]', '', 'g');
  al text[] := '{}'; aln text := '';
begin
  select * into g from site_reglages where lien = lower(trim(p_lien)) and publie is not null;
  if not found or not coalesce((g.resa->>'active')::boolean, false) then raise exception 'Les réservations en ligne ne sont pas ouvertes.'; end if;
  if coalesce(p_piege, '') <> '' then return json_build_object('ok', true); end if;
  if not coalesce(p_consentement, false) then raise exception 'Merci d''accepter l''utilisation de vos coordonnées pour gérer la réservation.'; end if;
  if char_length(trim(coalesce(p_nom, ''))) < 2 then raise exception 'Indiquez votre nom.'; end if;
  if char_length(tel) < 10 or char_length(tel) > 16 then raise exception 'Indiquez un numéro de téléphone valide.'; end if;
  if p_email is not null and p_email <> '' and p_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Adresse e-mail invalide.'; end if;
  if p_couverts is null or p_couverts < 1 then raise exception 'Nombre de personnes invalide.'; end if;
  if p_couverts > (g.resa->>'max_couverts')::int then raise exception 'Au-delà de % personnes, appelez-nous directement.', g.resa->>'max_couverts'; end if;
  if p_heure !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'Heure invalide.'; end if;
  h := p_heure::time;
  if jsonb_array_length(coalesce(g.resa->'creneaux', '[]')) > 0 and not (g.resa->'creneaux') ? p_heure then raise exception 'Cet horaire n''est pas proposé.'; end if;
  if p_jour is null or p_jour < auj or p_jour > auj + coalesce((g.resa->>'jours_max')::int, 60) then raise exception 'Choisissez une date dans les % prochains jours.', coalesce(g.resa->>'jours_max', '60'); end if;
  if exists (select 1 from jsonb_array_elements_text(coalesce(g.resa->'jours_fermes', '[]')) x where x::int = extract(dow from p_jour)::int) then raise exception 'Nous sommes fermés ce jour-là.'; end if;
  quand := p_jour + h;
  if quand < (now() at time zone 'Europe/Paris') + make_interval(hours => coalesce((g.resa->>'delai_heures')::int, 2)) then
    raise exception 'Pour une réservation aussi proche, appelez-nous directement.'; end if;
  -- anti-abus : 30 demandes par heure pour l'établissement, 3 par jour pour un même numéro
  if (select count(*) from caisse_reservations where owner_id = g.owner_id and source = 'internet' and cree_le > now() - interval '1 hour') >= 30
     or (select count(*) from caisse_reservations where owner_id = g.owner_id and source = 'internet' and telephone = tel and cree_le > now() - interval '1 day') >= 3 then
    raise exception 'Trop de demandes : appelez-nous directement, merci.'; end if;
  -- allergies : données de santé, enregistrées seulement avec le consentement exprès (art. 9 RGPD), effacées 2 jours après le repas
  if coalesce(p_consentement_sante, false) then
    al := coalesce((select array_agg(distinct a) from unnest(coalesce(p_allergies, '{}')) a where a = any(array['gluten','crustaces','oeufs','poissons','arachides','soja','lait','fruits_a_coque','celeri','moutarde','sesame','sulfites','lupin','mollusques'])), '{}');
    aln := left(coalesce(p_allergies_note, ''), 120);
  end if;
  insert into caisse_reservations (owner_id, jour, heure, nom, telephone, email, couverts, notes, allergies, allergies_note, statut, source, cree_par)
  values (g.owner_id, p_jour, h, left(trim(p_nom), 60), tel, nullif(left(trim(coalesce(p_email, '')), 120), ''), p_couverts,
          left(trim(coalesce(p_notes, '')), 300), al, aln, 'demande', 'internet', 'Site internet');
  return json_build_object('ok', true);
end $$;

-- La caisse confirme ou refuse une demande (même fonction que pour annuler une réservation)
create or replace function public.caisse_reservation_statut(p_token text, p_op text, p_resa uuid, p_statut text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; r caisse_reservations;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if p_statut not in ('prevue', 'annulee', 'absent', 'refusee') then raise exception 'Statut inconnu.'; end if;
  update caisse_reservations set statut = p_statut, maj_le = now() where id = p_resa and owner_id = x.owner and statut <> 'arrivee' returning * into r;
  if r.id is null then raise exception 'Réservation introuvable ou déjà installée.'; end if;
  return caisse_resa_json(r)::json;
end $$;

revoke all on function public.site_moi(), public.site_enregistrer(jsonb), public.site_publier(), public.site_reglages_resa(jsonb), public.site_changer_lien(text), public.site_menage() from public, anon;
grant execute on function public.site_moi(), public.site_enregistrer(jsonb), public.site_publier(), public.site_reglages_resa(jsonb), public.site_changer_lien(text) to authenticated;
revoke all on function public.site_public(text) from public;
grant execute on function public.site_public(text) to anon, authenticated;
revoke all on function public.site_reserver(text, date, text, text, text, text, int, text, text[], text, boolean, boolean, text) from public;
grant execute on function public.site_reserver(text, date, text, text, text, text, int, text, text[], text, boolean, boolean, text) to anon, authenticated;

-- ------------------------------------------------------------------ Photos du site (publiques, comme sur n'importe quel site)
do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('site', 'site', true, 3145728, array['image/jpeg', 'image/png', 'image/webp'])
    on conflict (id) do update set public = true, file_size_limit = 3145728, allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];
    execute 'drop policy if exists site_photos_ajouter on storage.objects';
    execute $p$create policy site_photos_ajouter on storage.objects for insert to authenticated
      with check (bucket_id = 'site' and (storage.foldername(name))[1] = public.mon_etablissement()::text and public.acces_appli('site'))$p$;
    execute 'drop policy if exists site_photos_lister on storage.objects';
    execute $p$create policy site_photos_lister on storage.objects for select to authenticated
      using (bucket_id = 'site' and (storage.foldername(name))[1] = public.mon_etablissement()::text and public.acces_appli('site'))$p$;
    execute 'drop policy if exists site_photos_supprimer on storage.objects';
    execute $p$create policy site_photos_supprimer on storage.objects for delete to authenticated
      using (bucket_id = 'site' and (storage.foldername(name))[1] = public.mon_etablissement()::text and public.acces_appli('site'))$p$;
  end if;
end $$;

select 'Site internet v1 installé' as resultat;
