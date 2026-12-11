-- =====================================================================
-- La Carte — v3 : réglages généraux du texte (ré-exécutable, après carte_v2.sql)
-- Pour chaque sorte de ligne (nom de la carte, rubriques, nom des plats, prix, descriptions, infos) :
-- police, taille, couleur, italique, gras, majuscules. S'applique à la carte principale et aux cartes spéciales.
-- =====================================================================
alter table public.carte_reglages add column if not exists typo jsonb not null default '{}'::jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'carte_reglages_typo_ok') then
    alter table public.carte_reglages add constraint carte_reglages_typo_ok check (jsonb_typeof(typo) = 'object' and length(typo::text) <= 3000);
  end if;
end $$;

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
                   'fait_maison', p.fait_maison, 'vegetarien', p.vegetarien, 'origine', p.origine,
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

create or replace function public.carte_contenu_speciale(p_id uuid) returns json
language plpgsql stable security definer set search_path = public as $$
declare s carte_speciales; g carte_reglages;
begin
  select * into s from carte_speciales where id = p_id;
  if not found then return null; end if;
  select * into g from carte_reglages where owner_id = s.owner_id;
  return json_build_object(
    'titre', s.nom, 'sous_titre', s.sous_titre, 'adresse', coalesce(g.adresse, ''), 'publiee', s.publiee,
    'mention_prix', coalesce(g.mention_prix, 'Prix nets en euros, taxes et service compris.'),
    'mention_viandes', coalesce(g.mention_viandes, ''), 'mention_libre', s.mention_libre,
    'mise_en_page', s.mise_en_page, 'typo', coalesce(g.typo, '{}'::jsonb), 'formule', s.formule, 'nom_restaurant', coalesce(g.titre, ''),
    'speciale', json_build_object('type', s.type, 'du', s.du, 'au', s.au),
    'maj_le', s.maj_le,
    'rubriques', coalesce((select json_agg(r) from jsonb_array_elements(s.rubriques) r where jsonb_array_length(coalesce(r->'plats', '[]'::jsonb)) > 0), '[]'::json));
end $$;
revoke all on function public.carte_contenu_speciale(uuid) from public, anon, authenticated;

select 'La Carte v3 installée' as resultat;
