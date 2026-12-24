-- Tests : prix reliés entre la carte, la caisse et les fiches de Brigade (base de TEST)
\set ON_ERROR_STOP 1
set client_min_messages = notice;
do $$ begin if coalesce((select nom from caisse_environnement), 'production') <> 'test' then raise exception 'ÉCHEC : base de TEST uniquement.'; end if; end $$;
create or replace function pg_temp.verifier(p_cond boolean, p_motif text) returns void language plpgsql as $$
begin if p_cond is not true then raise exception 'ÉCHEC : %', p_motif; end if; raise notice 'OK  %', p_motif; end $$;
insert into auth.users (id) values ('a8000000-0000-0000-0000-000000000001'), ('a8000000-0000-0000-0000-000000000009') on conflict do nothing;
select set_config('test.owner', 'a8000000-0000-0000-0000-000000000001', false), set_config('test.admin', '', false);
create or replace function pg_temp.fiche(i text) returns numeric language sql as $$ select (data->>'prixCarte')::numeric from brigade_docs where col = 'data/users/a8000000-0000-0000-0000-000000000001' and id = i $$;
create or replace function pg_temp.ecrire(i text, d jsonb) returns void language sql as $$
  insert into brigade_docs (owner_id, col, id, data) values ('a8000000-0000-0000-0000-000000000001', 'data/users/a8000000-0000-0000-0000-000000000001', i, d) on conflict (owner_id, col, id) do update set data = excluded.data $$;
insert into caisse_categories (id, owner_id, nom) values ('b8000000-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-000000000001', 'Bar');
insert into caisse_articles (id, owner_id, categorie_id, nom, prix, tva) values ('c8000000-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-000000000001', 'b8000000-0000-0000-0000-000000000001', 'Demi blonde', 4, 20);
insert into carte_reglages (owner_id) values ('a8000000-0000-0000-0000-000000000001');
insert into carte_rubriques (id, owner_id, nom, genre) values ('d8000000-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-000000000001', 'Plats', 'cuisine'), ('d8000000-0000-0000-0000-000000000002', 'a8000000-0000-0000-0000-000000000001', 'Vins', 'vins'), ('d8000000-0000-0000-0000-000000000003', 'a8000000-0000-0000-0000-000000000001', 'Bières', 'boissons');
insert into carte_plats (id, owner_id, rubrique_id, nom, prix, detail, formats, caisse_article_id) values
  ('e8000000-0000-0000-0000-000000000001', 'a8000000-0000-0000-0000-000000000001', 'd8000000-0000-0000-0000-000000000001', 'Tartare de bœuf', 18, '', '[]', null),
  ('e8000000-0000-0000-0000-000000000002', 'a8000000-0000-0000-0000-000000000001', 'd8000000-0000-0000-0000-000000000002', 'Morgon', 6, '12 cl', '[{"detail":"75 cl","prix":29}]', null),
  ('e8000000-0000-0000-0000-000000000003', 'a8000000-0000-0000-0000-000000000001', 'd8000000-0000-0000-0000-000000000003', 'Blonde', null, '25 cl', '[]', 'c8000000-0000-0000-0000-000000000001');
set role authenticated;
select pg_temp.ecrire('tartare1', '{"id":"tartare1","nom":"Tartare de boeuf","prixCarte":16,"ingredients":[]}');
select pg_temp.verifier(jsonb_array_length(carte_fiches_etat()) = 4, 'plats et contenances de la carte');
select pg_temp.verifier(pg_temp.fiche('tartare1') = 18, 'même nom : fiche reliée, prix de la carte repris');
select pg_temp.verifier(carte_fiche_creer('e8000000-0000-0000-0000-000000000002', '75 cl', '{"id":"morgon75","nom":"Morgon 75 cl","ingredients":[]}'), 'fiche créée pour une bouteille');
select pg_temp.verifier(not carte_fiche_creer('e8000000-0000-0000-0000-000000000002', '75 cl', '{"id":"morgon76","nom":"x","ingredients":[]}') and pg_temp.fiche('morgon75') = 29, 'jamais deux fiches pour la même ligne');
select carte_fiche_creer('e8000000-0000-0000-0000-000000000003', '', '{"id":"demi1234","nom":"Demi blonde","ingredients":[]}');
select pg_temp.verifier(pg_temp.fiche('demi1234') = 4, 'boisson de la caisse : prix de la caisse');
update carte_plats set prix = 19 where nom = 'Tartare de bœuf';
select pg_temp.verifier(pg_temp.fiche('tartare1') = 19, 'carte → fiche');
update carte_plats set formats = '[{"detail":"75 cl","prix":31}]' where nom = 'Morgon';
select pg_temp.verifier(pg_temp.fiche('morgon75') = 31, 'carte → fiche, pour une contenance');
update carte_plats set formats = '[{"detail":"Bouteille","prix":31}]' where nom = 'Morgon';
update carte_plats set formats = '[{"detail":"Bouteille","prix":32}]' where nom = 'Morgon';
select pg_temp.verifier(pg_temp.fiche('morgon75') = 32, 'contenance renommée : le lien reste');
update caisse_articles set prix = 4.5 where nom = 'Demi blonde' and owner_id = 'a8000000-0000-0000-0000-000000000001';
select pg_temp.verifier(pg_temp.fiche('demi1234') = 4.5, 'caisse → fiche');
select pg_temp.ecrire('tartare1', '{"id":"tartare1","nom":"Tartare de boeuf","prixCarte":20.5,"prixLu":19,"ingredients":[]}');
select pg_temp.ecrire('morgon75', '{"id":"morgon75","nom":"Morgon 75 cl","prixCarte":33,"ingredients":[]}');
select pg_temp.ecrire('demi1234', '{"id":"demi1234","nom":"Demi blonde","prixCarte":5,"prixLu":4.5,"ingredients":[]}');
select pg_temp.verifier((select prix from carte_plats where nom = 'Tartare de bœuf') = 20.5, 'fiche → carte');
select pg_temp.verifier((select formats->0->>'prix' from carte_plats where nom = 'Morgon') = '33' and (select prix from carte_plats where nom = 'Morgon') = 6, 'fiche → bonne contenance seulement');
select pg_temp.verifier((select prix from caisse_articles where id = 'c8000000-0000-0000-0000-000000000001') = 5, 'fiche → caisse quand la carte la suit');
-- fiche restée ouverte : la carte passe à 22, la personne enregistre une recette sans toucher au prix (20,50 affiché)
update carte_plats set prix = 22 where nom = 'Tartare de bœuf';
select pg_temp.ecrire('tartare1', '{"id":"tartare1","nom":"Tartare de boeuf","prixCarte":20.5,"prixLu":20.5,"ingredients":[{"nom":"Boeuf"}]}');
select pg_temp.verifier((select prix from carte_plats where nom = 'Tartare de bœuf') = 22 and pg_temp.fiche('tartare1') = 22, 'une fiche restée ouverte ne remet pas un ancien prix');
select pg_temp.verifier(not exists (select 1 from brigade_docs where data ? 'prixLu'), 'repère technique jamais gardé');
select pg_temp.ecrire('tartare1', '{"id":"tartare1","nom":"Tartare de boeuf","prixCarte":null,"ingredients":[]}');
select pg_temp.verifier((select prix from carte_plats where nom = 'Tartare de bœuf') = 22 and pg_temp.fiche('tartare1') = 22, 'prix vidé dans la fiche : la carte garde le sien');
select carte_prix_changer('e8000000-0000-0000-0000-000000000003', '', 5.2);
select pg_temp.verifier(pg_temp.fiche('demi1234') = 5.2 and (select prix from caisse_articles where id = 'c8000000-0000-0000-0000-000000000001') = 5.2, 'La Carte → caisse → fiche');
delete from brigade_docs where id = 'morgon75';
select pg_temp.verifier(not carte_fiche_creer('e8000000-0000-0000-0000-000000000002', 'Bouteille', '{"id":"morgon77","nom":"x","ingredients":[]}'), 'une fiche supprimée n''est pas recréée');
select pg_temp.ecrire('sansliens', '{"id":"sansliens","nom":"Autre plat","prixCarte":10,"ingredients":[]}');
select set_config('test.owner', 'a8000000-0000-0000-0000-000000000009', false);
select pg_temp.verifier(jsonb_array_length(carte_fiches_etat()) = 0, 'un autre établissement ne voit rien');
select carte_prix_changer('e8000000-0000-0000-0000-000000000001', '', 1);
reset role;
select pg_temp.verifier((select prix from carte_plats where nom = 'Tartare de bœuf') = 22, 'un autre établissement ne change rien');
select pg_temp.verifier(not has_function_privilege('anon', 'public.carte_fiches_etat()', 'execute') and not has_function_privilege('authenticated', 'public.carte_prix_ecrire(uuid, uuid, text, numeric)', 'execute'), 'fonctions internes fermées');
select 'CARTE ET FICHES : TOUS LES TESTS OK' as resultat;
