-- =====================================================================
-- Caisse du Bistrot — v6 (à exécuter APRÈS caisse_v5.sql, ré-exécutable)
-- • Logo des catégories (emoji ou petite image réduite à 96 px, gardée dans la base)
-- Rien ne change pour l'encaissement : les tickets restent numérotés, chaînés et signés comme avant.
-- =====================================================================

alter table public.caisse_categories add column if not exists logo text;
do $$ begin
  alter table public.caisse_categories add constraint caisse_categories_logo_check check (logo is null or length(logo) <= 60000);
exception when duplicate_object then null; end $$;

-- La caisse reçoit le logo de chaque catégorie
create or replace function public.caisse_init(p_token text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare a caisse_appareils; p caisse_parametres;
begin
  a := caisse_appareil(p_token);
  if a.id is null then return null; end if;
  update caisse_appareils set derniere_utilisation = now() where id = a.id;
  select * into p from caisse_parametres where owner_id = a.owner_id;
  return json_build_object(
    'appareil', a.nom,
    'parametres', json_build_object('enseigne', coalesce(p.enseigne, 'Le Bistrot'), 'raison_sociale', coalesce(p.raison_sociale, ''),
      'forme_capital', coalesce(p.forme_capital, ''), 'adresse', coalesce(p.adresse, ''), 'code_postal_ville', coalesce(p.code_postal_ville, ''),
      'telephone', coalesce(p.telephone, ''), 'siret', coalesce(p.siret, ''), 'rcs', coalesce(p.rcs, ''), 'naf', coalesce(p.naf, ''),
      'tva_intra', coalesce(p.tva_intra, ''), 'pied_ticket', coalesce(p.pied_ticket, ''), 'note_auto', coalesce(p.note_auto, true), 'numeros_places', coalesce(p.numeros_places, false),
      'imprimantes', coalesce(p.imprimantes, '{}'::jsonb)),
    'equipe', (select coalesce(json_agg(json_build_object('id', e.id, 'prenom', e.first_name, 'initiale', left(e.last_name, 1),
        'couleur', e.color, 'code_defini', e.pin_hash is not null) order by e.first_name), '[]'::json)
      from employees e where e.owner_id = a.owner_id and e.active),
    'categories', (select coalesce(json_agg(json_build_object('id', c.id, 'nom', c.nom, 'couleur', c.couleur, 'suite', c.suite, 'logo', c.logo) order by c.ordre, c.nom), '[]'::json)
      from caisse_categories c where c.owner_id = a.owner_id and c.actif),
    'articles', (select coalesce(json_agg(json_build_object('id', x.id, 'categorie', x.categorie_id, 'nom', x.nom, 'prix', x.prix, 'tva', x.tva,
        'destination', x.destination, 'couleur', x.couleur, 'options', x.options) order by x.ordre, x.nom), '[]'::json)
      from caisse_articles x where x.owner_id = a.owner_id and x.actif),
    'options', (select coalesce(json_agg(json_build_object('id', o.id, 'nom', o.nom, 'choix', o.choix, 'min', o.min, 'max', o.max) order by o.ordre, o.nom), '[]'::json)
      from caisse_options o where o.owner_id = a.owner_id),
    'salles', (select coalesce(json_agg(json_build_object('id', s.id, 'nom', s.nom, 'largeur', s.largeur, 'hauteur', s.hauteur) order by s.ordre, s.nom), '[]'::json)
      from caisse_salles s where s.owner_id = a.owner_id and s.actif),
    'tables', (select coalesce(json_agg(json_build_object('id', t.id, 'nom', t.nom, 'salle_id', t.salle_id, 'places', t.places, 'x', coalesce(t.x, 40),
        'y', coalesce(t.y, 40), 'largeur', t.largeur, 'hauteur', t.hauteur, 'forme', t.forme) order by t.ordre, t.nom), '[]'::json)
      from caisse_tables t where t.owner_id = a.owner_id and t.actif),
    'decors', (select coalesce(json_agg(json_build_object('id', d.id, 'salle_id', d.salle_id, 'type', d.type, 'libelle', d.libelle,
        'x', d.x, 'y', d.y, 'largeur', d.largeur, 'hauteur', d.hauteur)), '[]'::json)
      from caisse_decors d where d.owner_id = a.owner_id));
end $$;

revoke all on function public.caisse_init(text) from public;
grant execute on function public.caisse_init(text) to anon, authenticated;
