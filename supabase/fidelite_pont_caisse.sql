-- =====================================================================
-- Les Fidèles du Bistrot — PONT AVEC LA CAISSE
-- À exécuter dans le projet Supabase « fideles-du-seze » (SQL Editor > Run). Ré-exécutable.
-- Aucune clé ici (le dépôt est public) : le code de liaison est créé dans la base,
-- affiché une seule fois par  select pont_caisse_nouveau_code();  et collé par le gérant
-- dans la caisse (Réglages > Liaison fidélité).
-- La caisse réutilise les fonctions existantes (crediter_achat, valider_cafe, utiliser_cadeau) :
-- mêmes règles de points, happy hour, parrainage, créneaux et statuts que le comptoir.
-- Données échangées : uniquement le jeton de la carte, le prénom, le statut et les points (minimisation RGPD).
-- =====================================================================

create table if not exists public.pont_caisse (
  id int primary key default 1 check (id = 1),
  code_hash text not null,
  cree_le timestamptz not null default now()
);
alter table public.pont_caisse enable row level security;
revoke all on public.pont_caisse from anon, authenticated;

-- Crée (ou remplace) le code de liaison et l'affiche une seule fois
create or replace function public.pont_caisse_nouveau_code() returns text
language plpgsql security definer set search_path = public, extensions as $$
declare code text := encode(gen_random_bytes(24), 'hex');
begin
  insert into pont_caisse (id, code_hash) values (1, encode(digest(code, 'sha256'), 'hex'))
  on conflict (id) do update set code_hash = excluded.code_hash, cree_le = now();
  return code;
end $$;
revoke all on function public.pont_caisse_nouveau_code() from public, anon, authenticated;

-- Vérifie le code de la caisse et agit au nom du gérant (traçabilité : saisi_par = gérant)
create or replace function public.pont_caisse_verifier(p_code text) returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare u uuid;
begin
  if not exists (select 1 from pont_caisse where code_hash = encode(digest(coalesce(p_code, ''), 'sha256'), 'hex')) then
    raise exception 'Liaison caisse refusée (code de liaison incorrect).';
  end if;
  select user_id into u from staff where role = 'gerant' order by created_at limit 1;
  if u is null then raise exception 'Aucun compte gérant dans l''appli fidélité.'; end if;
  perform set_config('request.jwt.claim.sub', u::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  return u;
end $$;
revoke all on function public.pont_caisse_verifier(text) from public, anon, authenticated;

-- Le QR de la carte peut contenir le jeton seul ou un lien : on garde les 32 caractères du jeton
create or replace function public.pont_caisse_jeton(p_qr text) returns text
language sql immutable as $$ select lower(substring(coalesce(p_qr, '') from '([0-9a-fA-F]{32})')); $$;

create or replace function public.caisse_ping(p_code text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare r reglages;
begin
  perform pont_caisse_verifier(p_code);
  select * into r from reglages where id = 1;
  return json_build_object('ok', true, 'programme_actif', r.programme_actif, 'points_par_euro', r.points_par_euro,
    'points_par_visite', r.points_par_visite, 'abonnement_actif', r.abonnement_actif, 'clients', (select count(*) from clients));
end $$;

-- Fiche client pour la caisse
create or replace function public.caisse_fiche(p_code text, p_qr text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare r reglages; c clients; solde bigint; maintenant timestamp := now() at time zone 'Europe/Paris'; h time := (now() at time zone 'Europe/Paris')::time;
  prochain statuts;
begin
  perform pont_caisse_verifier(p_code);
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

-- Points d'un ticket encaissé (mêmes règles que le comptoir) ; renvoie les points gagnés
create or replace function public.caisse_crediter(p_code text, p_qr text, p_montant numeric, p_ref text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare j text := pont_caisse_jeton(p_qr); pts int; cid uuid;
begin
  perform pont_caisse_verifier(p_code);
  pts := crediter_achat(j, p_montant);
  select id into cid from clients where qr_token = j;
  update mouvements_points set libelle = left('Caisse · ' || coalesce(p_ref, ''), 80)
    where client_id = cid and motif = 'achat' and libelle is null and created_at >= now();  -- now() = début de cette transaction
  return json_build_object('ok', true, 'points', pts, 'solde', (select coalesce(sum(points), 0) from mouvements_points where client_id = cid),
    'statut', (select statut from clients where id = cid));
end $$;

-- Retrait de points (ticket annulé par un avoir)
create or replace function public.caisse_debiter(p_code text, p_qr text, p_points int, p_ref text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare u uuid; cid uuid;
begin
  u := pont_caisse_verifier(p_code);
  select id into cid from clients where qr_token = pont_caisse_jeton(p_qr);
  if cid is null then return json_build_object('ok', false, 'message', 'Carte inconnue.'); end if;
  if coalesce(p_points, 0) <= 0 then return json_build_object('ok', true, 'points', 0); end if;
  insert into mouvements_points (client_id, points, motif, libelle, saisi_par) values (cid, -p_points, 'correction', left('Avoir caisse · ' || coalesce(p_ref, ''), 80), u);
  return json_build_object('ok', true, 'points', -p_points);
end $$;

-- Café de l'abonnement (créneaux, boissons et un café par jour vérifiés par l'appli fidélité)
create or replace function public.caisse_cafe(p_code text, p_qr text, p_boisson text) returns text
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform pont_caisse_verifier(p_code);
  return valider_cafe(pont_caisse_jeton(p_qr), p_boisson);
end $$;

-- Cadeau fidélité (points retirés par l'appli fidélité)
create or replace function public.caisse_cadeau(p_code text, p_qr text, p_cadeau int) returns text
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform pont_caisse_verifier(p_code);
  return utiliser_cadeau(pont_caisse_jeton(p_qr), p_cadeau);
end $$;

do $$ declare f text; begin
  foreach f in array array['caisse_ping(text)', 'caisse_fiche(text,text)', 'caisse_crediter(text,text,numeric,text)',
    'caisse_debiter(text,text,int,text)', 'caisse_cafe(text,text,text)', 'caisse_cadeau(text,text,int)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;

-- =====================================================================
-- Création express des fidèles (fonction serveur creer-fidele, appelée par la caisse ou le comptoir)
-- Fonctions réservées au serveur (service_role) : aucune n'est appelable depuis un navigateur.
-- =====================================================================
create or replace function public.pont_caisse_code_ok(p_code text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select exists (select 1 from pont_caisse where code_hash = encode(digest(coalesce(p_code, ''), 'sha256'), 'hex'));
$$;
revoke all on function public.pont_caisse_code_ok(text) from public, anon, authenticated;
grant execute on function public.pont_caisse_code_ok(text) to service_role;

create or replace function public.fidele_creer_carte(p_id uuid, p_email text, p_prenom text, p_nom text, p_tel text, p_naissance date, p_sms boolean)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare c clients;
begin
  insert into clients (id, email, prenom, nom, telephone, date_naissance, cgu_acceptees_le, consent_sms_promo, consent_sms_promo_le)
  values (p_id, lower(trim(p_email)), trim(p_prenom), nullif(trim(coalesce(p_nom, '')), ''), nullif(trim(coalesce(p_tel, '')), ''), p_naissance,
          now(), coalesce(p_sms, false), case when coalesce(p_sms, false) then now() end)
  returning * into c;
  return json_build_object('prenom', c.prenom, 'qr', c.qr_token);
end $$;
revoke all on function public.fidele_creer_carte(uuid, text, text, text, text, date, boolean) from public, anon, authenticated;
grant execute on function public.fidele_creer_carte(uuid, text, text, text, text, date, boolean) to service_role;

create or replace function public.fidele_carte_par_email(p_email text) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('prenom', prenom, 'qr', qr_token) from clients where email = lower(trim(p_email)) limit 1;
$$;
revoke all on function public.fidele_carte_par_email(text) from public, anon, authenticated;
grant execute on function public.fidele_carte_par_email(text) to service_role;

create or replace function public.fidele_est_staff(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$ select exists (select 1 from staff where user_id = p_user); $$;
revoke all on function public.fidele_est_staff(uuid) from public, anon, authenticated;
grant execute on function public.fidele_est_staff(uuid) to service_role;
