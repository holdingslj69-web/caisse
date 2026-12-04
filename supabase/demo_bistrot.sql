-- =====================================================================
-- Caisse du Bistrot — DONNÉES DE DÉMONSTRATION (carte + salles + plan)
-- À coller dans Supabase > SQL Editor > Run, APRÈS caisse_v1.sql et caisse_v2.sql.
-- Ne crée rien en double si on le relance. Pour tout retirer : demo_supprimer.sql
-- TVA sur place : nourriture et boissons sans alcool 10 %, boissons alcoolisées 20 %.
-- =====================================================================
do $$
declare
  proprio uuid;
  c record; s_salle uuid; s_terrasse uuid; s_mezz uuid;
  o_cuisson uuid; o_accomp uuid; o_supp uuid; o_sirop uuid;
begin
  if to_regclass('public.caisse_salles') is null then
    raise exception 'Lance d''abord caisse_v2.sql (la v2 de la caisse n''est pas installée).';
  end if;
  -- L'établissement : celui qui a des salariés dans Schedule
  select owner_id into proprio from public.employees group by owner_id order by count(*) desc limit 1;
  if proprio is null then raise exception 'Aucun établissement trouvé (ajoute d''abord ton équipe dans Schedule).'; end if;

  -- ---------------------------------------------------------------- Options
  insert into caisse_options (owner_id, nom, choix, min, max, ordre)
  select proprio, x.nom, x.choix::jsonb, x.mi, x.ma, x.o from (values
    ('Cuisson', '[{"nom":"Bleu","prix":0},{"nom":"Saignant","prix":0},{"nom":"À point","prix":0},{"nom":"Bien cuit","prix":0}]', 1, 1, 1),
    ('Accompagnement', '[{"nom":"Frites maison","prix":0},{"nom":"Gratin dauphinois","prix":0},{"nom":"Salade verte","prix":0},{"nom":"Légumes du moment","prix":0}]', 1, 1, 2),
    ('Suppléments', '[{"nom":"Bacon","prix":2},{"nom":"Œuf au plat","prix":1.5},{"nom":"Cheddar","prix":1.5},{"nom":"Sauce au poivre","prix":2}]', 0, 3, 3),
    ('Sirop', '[{"nom":"Menthe","prix":0},{"nom":"Grenadine","prix":0},{"nom":"Citron","prix":0},{"nom":"Pêche","prix":0}]', 1, 1, 4)
  ) x(nom, choix, mi, ma, o)
  where not exists (select 1 from caisse_options where owner_id = proprio and nom = x.nom);
  select id into o_cuisson from caisse_options where owner_id = proprio and nom = 'Cuisson';
  select id into o_accomp from caisse_options where owner_id = proprio and nom = 'Accompagnement';
  select id into o_supp from caisse_options where owner_id = proprio and nom = 'Suppléments';
  select id into o_sirop from caisse_options where owner_id = proprio and nom = 'Sirop';

  -- ---------------------------------------------------------------- Catégories (suite 0 = envoi direct)
  insert into caisse_categories (owner_id, nom, couleur, ordre, suite)
  select proprio, x.nom, x.couleur, x.o, x.suite from (values
    ('Apéritifs', '#b7791f', 1, 0), ('Bières', '#c99a2e', 2, 0), ('Vins au verre', '#8a2846', 3, 0), ('Pots & bouteilles', '#6d1f38', 4, 0),
    ('Softs', '#3b6ea8', 5, 0), ('Boissons chaudes', '#6b4f3a', 6, 0),
    ('Entrées', '#2f7d4f', 7, 1), ('Plats', '#c4622d', 8, 2), ('Fromages', '#a08f3c', 9, 3), ('Desserts', '#b35a8a', 10, 3)
  ) x(nom, couleur, o, suite)
  where not exists (select 1 from caisse_categories where owner_id = proprio and nom = x.nom);

  -- ---------------------------------------------------------------- Articles
  insert into caisse_articles (owner_id, categorie_id, nom, prix, tva, destination, ordre, options)
  select proprio, k.id, a.nom, a.prix, a.tva, a.dest, a.o,
    case a.opts when 'viande' then array[o_cuisson, o_accomp, o_supp] when 'burger' then array[o_cuisson, o_accomp, o_supp]
                when 'accomp' then array[o_accomp] when 'sirop' then array[o_sirop] else '{}'::uuid[] end
  from (values
    ('Apéritifs', 'Kir vin blanc', 5.00, 20, 'bar', 1, ''), ('Apéritifs', 'Kir royal', 9.50, 20, 'bar', 2, ''),
    ('Apéritifs', 'Spritz Apérol', 9.00, 20, 'bar', 3, ''), ('Apéritifs', 'Pastis', 4.50, 20, 'bar', 4, ''),
    ('Apéritifs', 'Martini', 6.00, 20, 'bar', 5, ''), ('Apéritifs', 'Coupe de champagne', 11.00, 20, 'bar', 6, ''),
    ('Bières', 'Demi pression', 4.00, 20, 'bar', 1, ''), ('Bières', 'Pinte pression', 8.00, 20, 'bar', 2, ''),
    ('Bières', 'Panaché', 4.00, 20, 'bar', 3, ''), ('Bières', 'Monaco', 4.50, 20, 'bar', 4, ''),
    ('Bières', 'IPA bouteille 33 cl', 6.50, 20, 'bar', 5, ''), ('Bières', 'Bière sans alcool', 5.00, 10, 'bar', 6, ''),
    ('Vins au verre', 'Brouilly', 6.50, 20, 'bar', 1, ''), ('Vins au verre', 'Côtes-du-Rhône', 5.50, 20, 'bar', 2, ''),
    ('Vins au verre', 'Mâcon-Villages', 6.00, 20, 'bar', 3, ''), ('Vins au verre', 'Saint-Joseph', 8.50, 20, 'bar', 4, ''),
    ('Vins au verre', 'Rosé de Provence', 6.00, 20, 'bar', 5, ''),
    ('Pots & bouteilles', 'Pot Côtes-du-Rhône 46 cl', 18.00, 20, 'bar', 1, ''), ('Pots & bouteilles', 'Pot Brouilly 46 cl', 22.00, 20, 'bar', 2, ''),
    ('Pots & bouteilles', 'Morgon (75 cl)', 34.00, 20, 'bar', 3, ''), ('Pots & bouteilles', 'Saint-Véran (75 cl)', 36.00, 20, 'bar', 4, ''),
    ('Pots & bouteilles', 'Crozes-Hermitage (75 cl)', 39.00, 20, 'bar', 5, ''), ('Pots & bouteilles', 'Champagne brut (75 cl)', 68.00, 20, 'bar', 6, ''),
    ('Softs', 'Coca-Cola', 4.50, 10, 'bar', 1, ''), ('Softs', 'Coca-Cola zéro', 4.50, 10, 'bar', 2, ''), ('Softs', 'Orangina', 4.50, 10, 'bar', 3, ''),
    ('Softs', 'Jus de fruits', 4.50, 10, 'bar', 4, ''), ('Softs', 'Limonade artisanale', 5.00, 10, 'bar', 5, ''),
    ('Softs', 'Sirop à l''eau', 3.00, 10, 'bar', 6, 'sirop'), ('Softs', 'Diabolo', 4.00, 10, 'bar', 7, 'sirop'),
    ('Softs', 'Eau pétillante 50 cl', 4.50, 10, 'bar', 8, ''), ('Softs', 'Eau plate 50 cl', 4.00, 10, 'bar', 9, ''),
    ('Boissons chaudes', 'Expresso', 2.20, 10, 'bar', 1, ''), ('Boissons chaudes', 'Allongé', 2.40, 10, 'bar', 2, ''),
    ('Boissons chaudes', 'Noisette', 2.50, 10, 'bar', 3, ''), ('Boissons chaudes', 'Double expresso', 3.80, 10, 'bar', 4, ''),
    ('Boissons chaudes', 'Café crème', 3.80, 10, 'bar', 5, ''), ('Boissons chaudes', 'Cappuccino', 4.50, 10, 'bar', 6, ''),
    ('Boissons chaudes', 'Chocolat chaud', 4.50, 10, 'bar', 7, ''), ('Boissons chaudes', 'Thé ou infusion', 3.80, 10, 'bar', 8, ''),
    ('Entrées', 'Œuf mayo', 6.50, 10, 'cuisine', 1, ''), ('Entrées', 'Salade lyonnaise', 11.00, 10, 'cuisine', 2, ''),
    ('Entrées', 'Terrine maison', 9.00, 10, 'cuisine', 3, ''), ('Entrées', 'Cervelas pistaché', 10.00, 10, 'cuisine', 4, ''),
    ('Entrées', 'Gâteau de foies de volaille', 10.00, 10, 'cuisine', 5, ''), ('Entrées', 'Velouté du moment', 8.00, 10, 'cuisine', 6, ''),
    ('Plats', 'Quenelle de brochet, sauce Nantua', 21.00, 10, 'cuisine', 1, ''), ('Plats', 'Andouillette 5A, sauce moutarde', 20.00, 10, 'cuisine', 2, 'accomp'),
    ('Plats', 'Tablier de sapeur', 19.00, 10, 'cuisine', 3, 'accomp'), ('Plats', 'Entrecôte 300 g', 29.00, 10, 'cuisine', 4, 'viande'),
    ('Plats', 'Burger du Bistrot', 18.00, 10, 'cuisine', 5, 'burger'), ('Plats', 'Plat du jour', 16.00, 10, 'cuisine', 6, ''),
    ('Plats', 'Poisson du marché', 22.00, 10, 'cuisine', 7, ''), ('Plats', 'Risotto végétarien', 17.00, 10, 'cuisine', 8, ''),
    ('Fromages', 'Cervelle de canut', 7.00, 10, 'cuisine', 1, ''), ('Fromages', 'Saint-Marcellin', 7.50, 10, 'cuisine', 2, ''),
    ('Fromages', 'Assiette de fromages', 11.00, 10, 'cuisine', 3, ''),
    ('Desserts', 'Tarte aux pralines', 8.00, 10, 'cuisine', 1, ''), ('Desserts', 'Île flottante', 7.50, 10, 'cuisine', 2, ''),
    ('Desserts', 'Mousse au chocolat', 7.50, 10, 'cuisine', 3, ''), ('Desserts', 'Crème brûlée', 8.00, 10, 'cuisine', 4, ''),
    ('Desserts', 'Café gourmand', 9.50, 10, 'cuisine', 5, '')
  ) a(cat, nom, prix, tva, dest, o, opts)
  join caisse_categories k on k.owner_id = proprio and k.nom = a.cat
  where not exists (select 1 from caisse_articles x where x.owner_id = proprio and x.nom = a.nom);

  -- ---------------------------------------------------------------- Salles
  insert into caisse_salles (owner_id, nom, ordre, largeur, hauteur)
  select proprio, x.nom, x.o, x.l, x.h from (values ('Salle', 1, 1200, 800), ('Terrasse', 2, 1200, 600), ('Mezzanine', 3, 900, 600)) x(nom, o, l, h)
  where not exists (select 1 from caisse_salles where owner_id = proprio and nom = x.nom);
  select id into s_salle from caisse_salles where owner_id = proprio and nom = 'Salle';
  select id into s_terrasse from caisse_salles where owner_id = proprio and nom = 'Terrasse';
  select id into s_mezz from caisse_salles where owner_id = proprio and nom = 'Mezzanine';

  -- ---------------------------------------------------------------- Plan : tables (nom, salle, places, forme, x, y, largeur, hauteur)
  insert into caisse_tables (owner_id, salle_id, salle, nom, places, forme, x, y, largeur, hauteur, ordre)
  select proprio, t.sid, t.snom, t.nom, t.places, t.forme, t.x, t.y, t.l, t.h, t.o from (values
    -- Salle : mange-debout au comptoir, tables le long des fenêtres, grande table au fond
    (s_salle, 'Salle', 'B1', 1, 'rond', 700, 150, 60, 60, 1), (s_salle, 'Salle', 'B2', 1, 'rond', 790, 150, 60, 60, 2),
    (s_salle, 'Salle', 'B3', 1, 'rond', 880, 150, 60, 60, 3), (s_salle, 'Salle', 'B4', 1, 'rond', 970, 150, 60, 60, 4),
    (s_salle, 'Salle', '1', 2, 'carre', 60, 60, 90, 90, 5), (s_salle, 'Salle', '2', 2, 'carre', 60, 190, 90, 90, 6),
    (s_salle, 'Salle', '3', 2, 'carre', 60, 320, 90, 90, 7), (s_salle, 'Salle', '4', 2, 'carre', 60, 450, 90, 90, 8),
    (s_salle, 'Salle', '5', 4, 'carre', 260, 260, 110, 110, 9), (s_salle, 'Salle', '6', 4, 'carre', 430, 260, 110, 110, 10),
    (s_salle, 'Salle', '7', 4, 'rond', 260, 430, 110, 110, 11), (s_salle, 'Salle', '8', 4, 'rond', 430, 430, 110, 110, 12),
    (s_salle, 'Salle', '9', 6, 'rect', 640, 330, 200, 100, 13), (s_salle, 'Salle', '10', 6, 'rect', 640, 480, 200, 100, 14),
    (s_salle, 'Salle', '11', 10, 'rect', 300, 640, 360, 110, 15), (s_salle, 'Salle', '12', 2, 'carre', 920, 380, 90, 90, 16),
    (s_salle, 'Salle', '13', 2, 'carre', 920, 520, 90, 90, 17),
    -- Terrasse
    (s_terrasse, 'Terrasse', 'T1', 2, 'rond', 80, 120, 80, 80, 20), (s_terrasse, 'Terrasse', 'T2', 2, 'rond', 220, 120, 80, 80, 21),
    (s_terrasse, 'Terrasse', 'T3', 2, 'rond', 360, 120, 80, 80, 22), (s_terrasse, 'Terrasse', 'T4', 2, 'rond', 500, 120, 80, 80, 23),
    (s_terrasse, 'Terrasse', 'T5', 2, 'rond', 640, 120, 80, 80, 24), (s_terrasse, 'Terrasse', 'T6', 2, 'rond', 780, 120, 80, 80, 25),
    (s_terrasse, 'Terrasse', 'T7', 4, 'carre', 120, 320, 110, 110, 26), (s_terrasse, 'Terrasse', 'T8', 4, 'carre', 320, 320, 110, 110, 27),
    (s_terrasse, 'Terrasse', 'T9', 4, 'carre', 520, 320, 110, 110, 28), (s_terrasse, 'Terrasse', 'T10', 6, 'rect', 740, 320, 200, 110, 29),
    -- Mezzanine (groupes, privatisations)
    (s_mezz, 'Mezzanine', 'M1', 8, 'rect', 120, 120, 300, 110, 30), (s_mezz, 'Mezzanine', 'M2', 8, 'rect', 120, 330, 300, 110, 31),
    (s_mezz, 'Mezzanine', 'M3', 4, 'rond', 560, 150, 120, 120, 32), (s_mezz, 'Mezzanine', 'M4', 4, 'rond', 560, 360, 120, 120, 33)
  ) t(sid, snom, nom, places, forme, x, y, l, h, o)
  where t.sid is not null and not exists (select 1 from caisse_tables z where z.owner_id = proprio and z.salle_id = t.sid and z.nom = t.nom);

  -- ---------------------------------------------------------------- Plan : comptoir, murs, portes, plantes, zones
  insert into caisse_decors (owner_id, salle_id, type, libelle, x, y, largeur, hauteur)
  select proprio, d.sid, d.type, d.lib, d.x, d.y, d.l, d.h from (values
    (s_salle, 'comptoir', 'Comptoir', 660, 40, 440, 80), (s_salle, 'mur', '', 1150, 0, 14, 800),
    (s_salle, 'porte', 'Entrée', 1000, 770, 120, 20), (s_salle, 'zone', 'Fenêtres', 20, 30, 170, 540),
    (s_salle, 'plante', '', 1080, 660, 50, 50), (s_salle, 'mur', '', 890, 300, 10, 300),
    (s_terrasse, 'zone', 'Rue de Sèze', 20, 520, 1160, 60), (s_terrasse, 'plante', '', 30, 30, 50, 50),
    (s_terrasse, 'plante', '', 1110, 30, 50, 50), (s_terrasse, 'porte', 'Vers la salle', 540, 0, 120, 20),
    (s_mezz, 'mur', '', 0, 560, 900, 14), (s_mezz, 'porte', 'Escalier', 760, 520, 110, 20)
  ) d(sid, type, lib, x, y, l, h)
  where d.sid is not null and not exists (select 1 from caisse_decors z where z.owner_id = proprio and z.salle_id = d.sid and z.type = d.type and z.x = d.x and z.y = d.y);

  raise notice 'Démo installée : % catégories, % articles, % tables.',
    (select count(*) from caisse_categories where owner_id = proprio), (select count(*) from caisse_articles where owner_id = proprio),
    (select count(*) from caisse_tables where owner_id = proprio);
end $$;
