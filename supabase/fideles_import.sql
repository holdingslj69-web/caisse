-- =====================================================================
-- Les Fidèles — BASCULE : reprise des données de l'ancien projet « fideles-du-seze » dans la base commune.
-- À exécuter une fois dans le projet « schedule », après fideles_v1.sql, et seulement avec l'accord de Yannis.
--   1. Ancien projet : lancer supabase/fideles/export.sql (lecture seule) et copier le résultat.
--   2. Projet « schedule » : select fid.importer(<gérant>, 'bistrot', '<résultat>'::jsonb);
-- Les données personnelles passent d'une base à l'autre sans jamais être écrites dans un fichier ni dans GitHub.
-- Refuse de tourner deux fois. Compare les totaux et annule tout au moindre écart. L'ancien projet n'est pas modifié.
-- Les clients gardent leur QR code, leurs points et leur statut ; ils rouvrent leur carte avec le lien reçu par e-mail.
-- =====================================================================
create or replace function fid.importer(p_owner uuid, p_code text, d jsonb, p_sans_exemples boolean default true) returns json
language plpgsql security definer set search_path = fid, public as $$
declare exclus uuid[]; n1 int; n2 int; s1 bigint; s2 bigint; r jsonb := d->'reglages'; a1 int; a2 int;
begin
  if exists (select 1 from public.fid_clients where owner_id = p_owner) then raise exception 'Des clients existent déjà : import refusé.'; end if;
  perform set_config('fds.silence', 'on', true);
  perform fid.installer(p_owner, p_code, 'Le Bistrot', 'Les Fidèles du Bistrot', '10 rue de Sèze, 69006 Lyon');
  perform fid.contexte(p_owner);
  update public.fid_reglages g set programme_actif = x.programme_actif, points_par_euro = x.points_par_euro, points_par_visite = x.points_par_visite, abonnement_actif = x.abonnement_actif,
    abonnement_prix = x.abonnement_prix, abonnement_boissons = x.abonnement_boissons, creneau1_debut = x.creneau1_debut, creneau1_fin = x.creneau1_fin, creneau2_actif = x.creneau2_actif,
    creneau2_debut = x.creneau2_debut, creneau2_fin = x.creneau2_fin, points_prorata_jour = x.points_prorata_jour, anniversaire_actif = x.anniversaire_actif, anniversaire_offre = x.anniversaire_offre,
    email_contact = x.email_contact, alerte_points_avant_statut = x.alerte_points_avant_statut, happy_actif = x.happy_actif, happy_debut = x.happy_debut, happy_fin = x.happy_fin, happy_jours = x.happy_jours,
    happy_multiplicateur = x.happy_multiplicateur, parrainage_actif = x.parrainage_actif, parrainage_points_parrain = x.parrainage_points_parrain, parrainage_points_filleul = x.parrainage_points_filleul,
    relance_jours = x.relance_jours, relance_message = x.relance_message, notif_auto_actif = x.notif_auto_actif, notif_seuil_points = x.notif_seuil_points, notif_delai_heures = x.notif_delai_heures
  from jsonb_populate_record(null::public.fid_reglages, r) x where g.owner_id = p_owner;
  delete from public.fid_statuts where owner_id = p_owner;
  insert into public.fid_statuts (owner_id, nom, seuil, avantage, couleur) select p_owner, nom, seuil, avantage, couleur from jsonb_populate_recordset(null::public.fid_statuts, d->'statuts');
  insert into public.fid_cadeaux (owner_id, libelle, cout_points, actif, description) select p_owner, libelle, cout_points, actif, description from jsonb_populate_recordset(null::public.fid_cadeaux, d->'cadeaux');

  -- clients de démonstration (adresses @example.com) laissés de côté
  select coalesce(array_agg((c->>'id')::uuid), '{}') into exclus from jsonb_array_elements(d->'clients') c where p_sans_exemples and c->>'email' ~* '@example\.(com|org|net)$';
  insert into public.fid_clients (id, owner_id, prenom, nom, email, telephone, date_naissance, qr_token, cgu_acceptees_le, consent_sms_promo, consent_sms_promo_le, derniere_visite, created_at,
      code_parrainage, parrainage_recompense, consent_push_promo, consent_push_promo_le)
    select id, p_owner, prenom, nom, email, telephone, date_naissance, qr_token, cgu_acceptees_le, consent_sms_promo, consent_sms_promo_le, derniere_visite, created_at,
      code_parrainage, parrainage_recompense, consent_push_promo, consent_push_promo_le
    from jsonb_populate_recordset(null::public.fid_clients, d->'clients') where not id = any(exclus);
  update public.fid_clients c set parrain_id = (x->>'parrain_id')::uuid from jsonb_array_elements(d->'clients') x
    where c.id = (x->>'id')::uuid and x->>'parrain_id' is not null and exists (select 1 from public.fid_clients p where p.id = (x->>'parrain_id')::uuid);
  insert into public.fid_mouvements_points (id, owner_id, client_id, points, motif, montant_eur, created_at, libelle)
    select id, p_owner, client_id, points, motif, montant_eur, created_at, libelle from jsonb_populate_recordset(null::public.fid_mouvements_points, d->'mouvements_points') where not client_id = any(exclus);
  insert into public.fid_abonnements (id, owner_id, client_id, stripe_customer_id, stripe_subscription_id, statut, debut, fin_periode, resilie_le, created_at, resiliation_demandee_le, execution_immediate, cgv_acceptees_le)
    select id, p_owner, client_id, stripe_customer_id, stripe_subscription_id, statut, debut, fin_periode, resilie_le, created_at, resiliation_demandee_le, execution_immediate, cgv_acceptees_le
    from jsonb_populate_recordset(null::public.fid_abonnements, d->'abonnements') where not client_id = any(exclus);
  insert into public.fid_cafes_abonnement (id, owner_id, client_id, jour, boisson, servi_le)
    select id, p_owner, client_id, jour, boisson, servi_le from jsonb_populate_recordset(null::public.fid_cafes_abonnement, d->'cafes_abonnement') where not client_id = any(exclus);
  insert into public.fid_changements_statut (owner_id, client_id, ancien, nouveau, sens, points, cree_le, vu)
    select p_owner, client_id, ancien, nouveau, sens, points, cree_le, vu from jsonb_populate_recordset(null::public.fid_changements_statut, d->'changements_statut') where not client_id = any(exclus);
  insert into public.fid_annonces (owner_id, titre, texte, groupe, groupe_libelle, clients, appareils, envoye_le)
    select p_owner, titre, texte, groupe, groupe_libelle, clients, appareils, envoye_le from jsonb_populate_recordset(null::public.fid_annonces, d->'annonces');
  insert into public.fid_pre_inscriptions (id, owner_id, telephone, jeton, cree_le, relance_le)
    select id, p_owner, telephone, jeton, cree_le, relance_le from jsonb_populate_recordset(null::public.fid_pre_inscriptions, d->'pre_inscriptions');
  insert into public.fid_bons_ticket (code_hash, owner_id, montant, ref, cree_le, expire_le, utilise_le, client_id, points, annule_le)
    select code_hash, p_owner, montant, ref, cree_le, expire_le, utilise_le, client_id, points, annule_le from jsonb_populate_recordset(null::public.fid_bons_ticket, d->'bons_ticket');
  update public.fid_clients set statut = fid.statut_pour(fid.points_cumules(id)) where owner_id = p_owner;

  -- Contrôle : mêmes clients, mêmes points, mêmes abonnements, client par client
  select count(*) into n1 from jsonb_array_elements(d->'clients') c where not (c->>'id')::uuid = any(exclus);
  select count(*) into n2 from public.fid_clients where owner_id = p_owner;
  select coalesce(sum((m->>'points')::int), 0) into s1 from jsonb_array_elements(d->'mouvements_points') m where not (m->>'client_id')::uuid = any(exclus);
  select coalesce(sum(points), 0) into s2 from public.fid_mouvements_points where owner_id = p_owner;
  select count(*) into a1 from jsonb_array_elements(d->'abonnements') a where not (a->>'client_id')::uuid = any(exclus);
  select count(*) into a2 from public.fid_abonnements where owner_id = p_owner;
  if n1 <> n2 or s1 <> s2 or a1 <> a2 then raise exception 'Écart : clients %/%, points %/%, abonnements %/%. Rien n''a été repris.', n1, n2, s1, s2, a1, a2; end if;
  if exists (select 1 from jsonb_array_elements(d->'clients') c join public.fid_clients f on f.id = (c->>'id')::uuid where f.qr_token <> c->>'qr_token' or f.statut <> c->>'statut') then
    raise exception 'Écart : un QR code ou un statut a changé. Rien n''a été repris.'; end if;
  return json_build_object('ok', true, 'clients', n2, 'clients_exemples_ignores', cardinality(exclus), 'points', s2, 'abonnements', a2, 'statuts', (select count(*) from public.fid_statuts where owner_id = p_owner));
end $$;
revoke all on function fid.importer(uuid, text, jsonb, boolean) from public, anon, authenticated;
select 'Reprise des Fidèles prête' as resultat;
