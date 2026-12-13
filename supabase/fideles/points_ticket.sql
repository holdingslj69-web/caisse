-- =====================================================================
-- Les Fidèles du Bistrot — POINTS D'UN TICKET PAR QR CODE
-- À exécuter dans le projet Supabase « fideles-du-seze » (SQL Editor > Run), APRÈS fidelite_pont_caisse.sql. Ré-exécutable.
--
-- Principe : un client sans carte reçoit sur sa note un QR code propre à ce ticket. Il le scanne, crée sa carte
-- (ou donne l'e-mail de sa carte existante) et les points de ce repas lui sont crédités, une seule fois.
--   • La caisse dépose un « bon » : l'empreinte (sha256) d'un code tiré au hasard, le montant et la référence du ticket.
--     Le code lui-même n'est jamais stocké ici : seul celui qui tient le ticket papier peut le présenter.
--   • Le bon est utilisable une seule fois, pendant quelques jours (réglage de la caisse, 1 à 30 jours).
--   • Ticket annulé par un avoir : le bon est annulé, et les points retirés s'il avait déjà servi.
--   • Mêmes règles de points que le comptoir (crediter_achat), appliquées au moment où le client valide.
-- Données : aucune donnée personnelle dans le bon (montant + numéro de ticket seulement).
-- =====================================================================

create table if not exists public.bons_ticket (
  code_hash text primary key,
  montant numeric(12,2) not null check (montant > 0),
  ref text not null default '',
  cree_le timestamptz not null default now(),
  expire_le timestamptz not null,
  utilise_le timestamptz,
  client_id uuid,
  points int,
  annule_le timestamptz
);
alter table public.bons_ticket enable row level security;
revoke all on public.bons_ticket from anon, authenticated;

-- Agit au nom du gérant (traçabilité : saisi_par = gérant), comme le pont de la caisse
create or replace function public.bon_ticket_agir_gerant() returns uuid
language plpgsql security definer set search_path = public, extensions as $$
declare u uuid;
begin
  select user_id into u from staff where role = 'gerant' order by created_at limit 1;
  if u is null then raise exception 'Aucun compte gérant dans l''appli fidélité.'; end if;
  perform set_config('request.jwt.claim.sub', u::text, true);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  return u;
end $$;
revoke all on function public.bon_ticket_agir_gerant() from public, anon, authenticated;

-- ------------------------------------------------------------------ Appelées par la caisse (code de liaison)
create or replace function public.caisse_bon_creer(p_code text, p_hash text, p_montant numeric, p_ref text, p_jours int) returns json
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform pont_caisse_verifier(p_code);
  if coalesce(p_hash, '') !~ '^[0-9a-f]{64}$' then raise exception 'Bon invalide.'; end if;
  if coalesce(p_montant, 0) <= 0 then raise exception 'Montant invalide.'; end if;
  insert into bons_ticket (code_hash, montant, ref, expire_le)
  values (p_hash, p_montant, left(coalesce(p_ref, ''), 60), now() + make_interval(days => greatest(1, least(30, coalesce(p_jours, 7)))))
  on conflict (code_hash) do nothing;
  return json_build_object('ok', true, 'expire_le', (select expire_le from bons_ticket where code_hash = p_hash));
end $$;

create or replace function public.caisse_bon_annuler(p_code text, p_hash text, p_ref text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare u uuid; b bons_ticket;
begin
  u := pont_caisse_verifier(p_code);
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

do $$ declare f text; begin
  foreach f in array array['caisse_bon_creer(text,text,numeric,text,int)', 'caisse_bon_annuler(text,text,text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;

-- ------------------------------------------------------------------ Réservées à la fonction serveur « points-ticket » (service_role)
create or replace function public.bon_ticket_info(p_hash text) returns json
language plpgsql stable security definer set search_path = public as $$
declare b bons_ticket; r reglages;
begin
  select * into b from bons_ticket where code_hash = p_hash;
  select * into r from reglages where id = 1;
  return json_build_object(
    'etat', case when b.code_hash is null then 'inconnu' when b.annule_le is not null then 'annule'
                 when b.utilise_le is not null then 'utilise' when b.expire_le < now() then 'expire' else 'ok' end,
    'montant', b.montant, 'expire_le', b.expire_le,
    'programme_actif', coalesce(r.programme_actif, false), 'points_par_euro', r.points_par_euro);
end $$;

create or replace function public.bon_ticket_utiliser(p_hash text, p_jeton text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare b bons_ticket; cid uuid; pts int;
begin
  select * into b from bons_ticket where code_hash = p_hash for update;
  if b.code_hash is null then raise exception 'Ce QR code n''est pas reconnu.'; end if;
  if b.annule_le is not null then raise exception 'Ce ticket a été annulé.'; end if;
  if b.utilise_le is not null then raise exception 'Les points de ce ticket ont déjà été crédités.'; end if;
  if b.expire_le < now() then raise exception 'Ce QR code a expiré.'; end if;
  select id into cid from clients where qr_token = p_jeton;
  if cid is null then raise exception 'Carte inconnue.'; end if;
  perform bon_ticket_agir_gerant();
  pts := crediter_achat(p_jeton, b.montant);
  update mouvements_points set libelle = left('QR ticket · ' || b.ref, 80)
    where client_id = cid and motif = 'achat' and libelle is null and created_at >= now();  -- now() = début de cette transaction
  update bons_ticket set utilise_le = now(), client_id = cid, points = coalesce(pts, 0) where code_hash = p_hash;
  return json_build_object('ok', true, 'points', coalesce(pts, 0),
    'solde', (select coalesce(sum(points), 0) from mouvements_points where client_id = cid));
end $$;

do $$ declare f text; begin
  foreach f in array array['bon_ticket_info(text)', 'bon_ticket_utiliser(text,text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

select 'Points par QR de ticket installés' as resultat;
