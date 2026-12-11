-- =====================================================================
-- La Carte — v4 : plats mis en avant (encadrés sur la carte) (ré-exécutable, après carte_v3.sql)
-- Règle de présentation : un encadré attire le regard en premier ; à réserver à 1 plat par rubrique au plus.
-- =====================================================================
alter table public.carte_plats add column if not exists en_avant boolean not null default false;

create or replace function public.carte_contenu(p_owner uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare g carte_reglages;
begin
  select * into g from carte_reglages where owner_id = p_owner;
  if not found then return null; end if;
  return json_build_object(
    'titre', g.titre, 'sous_titre', g.sous_titre, 'adresse', g.adresse, 'publiee', g.publiee,
    'mention_prix', g.mention_prix, 'mise_en_page', g.mise_en_page, 'typo', g.typo, 'mention_viandes', g.mention_viandes, 'mention_libre', g.mention_libre,
    'maj_le', greatest(g.maj_le, (select max(maj_le) from carte_plats where owner_id = g.owner_id)),
    'rubriques', coalesce((
      select json_agg(json_build_object('nom', r.nom, 'genre', r.genre, 'plats', r.plats) order by r.ordre, r.nom)
      from (
        select ru.nom, ru.genre, ru.ordre, (
          select json_agg(json_build_object(
                   'nom', p.nom, 'description', p.description,
                   'prix', case when g.suivre_caisse and x.id is not null then x.prix else p.prix end,
                   'detail', p.detail, 'allergenes', p.allergenes, 'allergenes_verifies', p.allergenes_verifies,
                   'fait_maison', p.fait_maison, 'vegetarien', p.vegetarien, 'origine', p.origine, 'en_avant', p.en_avant,
                   'vin', case when ru.genre = 'vins' then p.vin else '{}'::jsonb end,
                   'formats', public.carte_formats(p.formats, g.owner_id, g.suivre_caisse))
                 order by p.ordre, p.nom)
          from carte_plats p
          left join public.carte_articles_caisse(g.owner_id) x on x.id = p.caisse_article_id
          where p.rubrique_id = ru.id and p.visible
            and not (g.suivre_caisse and x.id is not null and not x.actif)   -- retiré de la vente en caisse : retiré de la carte
        ) as plats
        from carte_rubriques ru
        where ru.owner_id = g.owner_id and ru.visible
      ) r
      where r.plats is not null), '[]'::json));
end $$;
revoke all on function public.carte_contenu(uuid) from public, anon, authenticated;

select 'La Carte v4 installée' as resultat;
