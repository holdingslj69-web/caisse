-- =====================================================================
-- Caisse du Bistrot — RETIRER LES DONNÉES DE DÉMONSTRATION
-- Supprime la carte, les options, les salles et le plan créés par demo_bistrot.sql.
-- Les tickets déjà encaissés restent (ils sont inaltérables) : ils gardent le nom des articles et des tables.
-- =====================================================================
do $$
declare proprio uuid;
begin
  select owner_id into proprio from public.employees group by owner_id order by count(*) desc limit 1;
  if exists (select 1 from caisse_commandes where owner_id = proprio and statut = 'ouverte') then
    raise exception 'Des commandes sont encore ouvertes sur la caisse : encaisse-les ou supprime-les d''abord.';
  end if;
  delete from caisse_tables where owner_id = proprio and salle_id in (select id from caisse_salles where owner_id = proprio and nom in ('Salle', 'Terrasse', 'Mezzanine'));
  delete from caisse_salles where owner_id = proprio and nom in ('Salle', 'Terrasse', 'Mezzanine');
  delete from caisse_articles where owner_id = proprio and categorie_id in (select id from caisse_categories where owner_id = proprio and nom in
    ('Apéritifs', 'Bières', 'Vins au verre', 'Pots & bouteilles', 'Softs', 'Boissons chaudes', 'Entrées', 'Plats', 'Fromages', 'Desserts'));
  delete from caisse_categories where owner_id = proprio and nom in
    ('Apéritifs', 'Bières', 'Vins au verre', 'Pots & bouteilles', 'Softs', 'Boissons chaudes', 'Entrées', 'Plats', 'Fromages', 'Desserts');
  delete from caisse_options where owner_id = proprio and nom in ('Cuisson', 'Accompagnement', 'Suppléments', 'Sirop');
  raise notice 'Données de démonstration retirées.';
end $$;
