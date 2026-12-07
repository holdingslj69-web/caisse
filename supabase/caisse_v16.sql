-- =====================================================================
-- Caisse du Bistrot — v16 : attestation individuelle (BOI-LETTRE-000242), à exécuter APRÈS caisse_v15.sql (ré-exécutable)
-- Les informations de l'attestation (éditeur, utilisateur, dates) sont gardées avec les paramètres :
-- chaque modification est inscrite au journal sécurisé (trigger caisse_parametres_trace, v15).
-- Chaque attestation générée (projet ou définitive) est tracée au journal avec sa version et son empreinte.
-- Aucun mécanisme fiscal n'est modifié : la version reste 15.x.
-- =====================================================================

alter table public.caisse_parametres add column if not exists attestation jsonb not null default '{}'::jsonb;

create or replace function public.caisse_attestation_generee(p_version text, p_empreinte text, p_projet boolean) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := public.mon_etablissement(); nom text;
begin
  if proprio is null or not public.est_admin() then raise exception 'Réservé à l''administrateur.'; end if;
  select coalesce((select trim(first_name || ' ' || left(last_name, 1)) from employees where user_id = auth.uid()), 'Gérant') into nom;
  perform caisse_journaliser(proprio, 'attestation',
    format('Attestation individuelle %s générée pour la version %s', case when p_projet then '(PROJET)' else 'définitive' end, left(coalesce(p_version, ''), 20)),
    nom, 'Espace gérant', jsonb_build_object('version', p_version, 'empreinte', p_empreinte, 'projet', p_projet));
end $$;
revoke all on function public.caisse_attestation_generee(text, text, boolean) from public, anon;
grant execute on function public.caisse_attestation_generee(text, text, boolean) to authenticated;

select 'Caisse v16 installée : attestation individuelle' as resultat;
