-- ============================================================================
-- Caisse du Bistrot — v24 : informations légales publiques (pied de page de toutes les applis)
-- À exécuter après caisse_v23.sql, dans le SQL Editor de Supabase. Ré-exécutable.
--
-- La page legal.html (À propos, mentions légales, CGV, confidentialité) est ouverte à tous,
-- sans compte : elle lit seulement l'identité légale de l'établissement, déjà imprimée sur chaque ticket
-- (enseigne, société, adresse, SIRET, RCS, TVA, téléphone), plus ce que le gérant choisit d'afficher
-- dans Espace gérant › Réglages › Informations légales (directeur de la publication, e-mail de contact,
-- médiateur de la consommation, lieu d'hébergement des données).
-- Rien d'autre n'est lisible : ni les ventes, ni l'équipe, ni les réglages de la caisse.
-- Rien n'est écrit dans les tickets, clôtures, archives ou le journal (aucun effet fiscal).
-- ============================================================================

alter table public.caisse_parametres add column if not exists legal jsonb not null default '{}'::jsonb;

-- Une seule fiche « établissement » dans la base (le Bistrot) : on la renvoie. S'il y en avait plusieurs,
-- on ne devine pas laquelle montrer : la page affiche alors seulement les textes généraux.
create or replace function public.caisse_infos_legales() returns json
language sql stable security definer set search_path = public as $$
  select case when (select count(*) from caisse_parametres) = 1 then (
    select json_build_object(
      'enseigne', nullif(trim(p.enseigne), ''),
      'raison_sociale', nullif(trim(p.raison_sociale), ''),
      'forme_capital', nullif(trim(p.forme_capital), ''),
      'adresse', nullif(trim(p.adresse), ''),
      'code_postal_ville', nullif(trim(p.code_postal_ville), ''),
      'telephone', nullif(trim(p.telephone), ''),
      'siret', nullif(trim(p.siret), ''),
      'rcs', nullif(trim(p.rcs), ''),
      'tva_intra', nullif(trim(p.tva_intra), ''),
      'directeur_publication', nullif(trim(p.legal->>'directeur_publication'), ''),
      'email_contact', nullif(trim(p.legal->>'email_contact'), ''),
      'mediateur', nullif(trim(p.legal->>'mediateur'), ''),
      'hebergement_donnees', nullif(trim(p.legal->>'hebergement_donnees'), ''),
      'editeur', nullif(trim(p.attestation->>'editeur_raison'), ''),
      'maj', coalesce(p.legal->>'maj', to_char(p.updated_at at time zone 'Europe/Paris', 'YYYY-MM-DD')))
    from caisse_parametres p) end;
$$;

revoke all on function public.caisse_infos_legales() from public;
grant execute on function public.caisse_infos_legales() to anon, authenticated;

notify pgrst, 'reload schema';
