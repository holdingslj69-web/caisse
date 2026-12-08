-- =====================================================================
-- Brigade — v3 : stock théorique (à exécuter après brigade_v2.sql, ré-exécutable)
-- • Ventes de la caisse depuis un instant donné (le dernier inventaire validé), article par article,
--   pour calculer ce qui est sorti du stock à travers les fiches techniques.
-- Lecture seule : rien n'est modifié dans les tickets.
-- =====================================================================

create or replace function public.brigade_ventes_depuis(p_depuis timestamptz) returns json
language plpgsql stable security definer set search_path = public, extensions as $$
declare proprio uuid := public.mon_etablissement();
begin
  if proprio is null or not public.peut_gerer() then raise exception 'Accès refusé.'; end if;
  if p_depuis is null or p_depuis < now() - interval '400 days' then p_depuis := now() - interval '400 days'; end if;
  return (select coalesce(json_agg(json_build_object('p', v.libelle, 'q', v.q) order by v.libelle), '[]'::json) from (
    select regexp_replace(l->>'libelle', '\s*\(1/[0-9]+\)$', '') as libelle,
      round(sum(coalesce((l->>'quantite')::numeric, 1)
        / coalesce((regexp_match(l->>'libelle', '\(1/([0-9]+)\)$'))[1]::numeric, 1)), 3) as q   -- les avoirs ont des quantités négatives
    from caisse_tickets t cross join jsonb_array_elements(t.lignes) l
    where t.owner_id = proprio and t.cree_le > p_depuis
    group by 1) v where v.q <> 0);
end $$;

revoke all on function public.brigade_ventes_depuis(timestamptz) from public, anon;
grant execute on function public.brigade_ventes_depuis(timestamptz) to authenticated;

select 'Brigade v3 installée : stock théorique (ventes de la caisse depuis le dernier inventaire)' as resultat;
