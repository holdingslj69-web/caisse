-- =====================================================================
-- Caisse du Bistrot — v3 (à exécuter APRÈS caisse_v2.sql, ré-exécutable)
-- Numéros de place (« seat numbers ») : option à activer dans les réglages.
-- Chaque article peut être attribué à une place (P1, P2…) ; la place apparaît
-- sur les bons de cuisine et permet d'encaisser place par place.
-- =====================================================================

alter table public.caisse_parametres add column if not exists numeros_places boolean not null default false;
alter table public.caisse_lignes add column if not exists place int not null default 0;  -- 0 = pour la table (partagé)
do $$ begin
  alter table public.caisse_lignes add constraint caisse_lignes_place_check check (place between 0 and 40);
exception when duplicate_object then null; end $$;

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
    'categories', (select coalesce(json_agg(json_build_object('id', c.id, 'nom', c.nom, 'couleur', c.couleur, 'suite', c.suite) order by c.ordre, c.nom), '[]'::json)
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

create or replace function public.caisse_commande_json(p_commande uuid) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('id', c.id, 'table_id', c.table_id, 'table', coalesce(tb.nom, ''), 'libelle', c.libelle, 'couverts', c.couverts,
    'ouverte_le', c.ouverte_le, 'maj_le', c.maj_le, 'addition_le', c.addition_le, 'regle', c.regle,
    'serveur', coalesce(e.first_name, ''), 'serveur_id', c.employee_id,
    'lignes', (select coalesce(json_agg(json_build_object('id', l.id, 'article', l.article_id, 'libelle', l.libelle, 'prix', l.prix, 'tva', l.tva,
        'destination', l.destination, 'quantite', l.quantite, 'remise', l.remise, 'note', l.note, 'suite', l.suite, 'place', l.place, 'options', l.options,
        'envoye', l.envoye_le is not null, 'reclame', l.reclame_le is not null,
        'montant', round(l.prix * l.quantite * (1 - l.remise / 100), 2)) order by l.suite, l.created_at), '[]'::json)
      from caisse_lignes l where l.commande_id = c.id and l.statut = 'active'),
    'total', (select coalesce(sum(round(l.prix * l.quantite * (1 - l.remise / 100), 2)), 0) from caisse_lignes l where l.commande_id = c.id and l.statut = 'active'))
  from caisse_commandes c left join caisse_tables tb on tb.id = c.table_id left join employees e on e.id = c.employee_id
  where c.id = p_commande;
$$;

create or replace function public.caisse_detacher(p_ligne uuid, p_quantite int) returns uuid
language plpgsql security definer set search_path = public as $$
declare l caisse_lignes; nouvel uuid;
begin
  select * into l from caisse_lignes where id = p_ligne for update;
  if p_quantite is null or p_quantite >= l.quantite then return l.id; end if;
  update caisse_lignes set quantite = quantite - p_quantite where id = l.id;
  insert into caisse_lignes (owner_id, commande_id, article_id, libelle, prix, tva, destination, quantite, remise, note, statut, motif,
    employee_id, envoye_le, created_at, suite, options, reclame_le, place)
  values (l.owner_id, l.commande_id, l.article_id, l.libelle, l.prix, l.tva, l.destination, p_quantite, l.remise, l.note, l.statut, l.motif,
    l.employee_id, l.envoye_le, l.created_at, l.suite, l.options, l.reclame_le, l.place)
  returning id into nouvel;
  return nouvel;
end $$;

create or replace function public.caisse_bons(p_lignes uuid[]) returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_object_agg(destination, lignes), '{}'::json) from (
    select destination, json_agg(json_build_object('libelle', libelle, 'quantite', quantite, 'note', note, 'suite', suite, 'place', place,
      'options', (select coalesce(string_agg(o->>'nom', ', '), '') from jsonb_array_elements(options) o)) order by suite, place, created_at) lignes
    from caisse_lignes where id = any(p_lignes) and destination <> 'aucune' group by destination) g;
$$;

create or replace function public.caisse_ajouter(p_token text, p_op text, p_commande uuid, p_lignes jsonb) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; l jsonb; art caisse_articles; grp caisse_options; ch jsonb; opts jsonb; supplement numeric; n int := 0; nb int; g uuid;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not exists (select 1 from caisse_commandes where id = p_commande and owner_id = x.owner and statut = 'ouverte') then
    raise exception 'Commande introuvable ou déjà réglée.'; end if;
  if jsonb_array_length(coalesce(p_lignes, '[]'::jsonb)) > 60 then raise exception 'Trop d''articles d''un coup.'; end if;
  for l in select * from jsonb_array_elements(coalesce(p_lignes, '[]'::jsonb)) loop
    select * into art from caisse_articles where id = (l->>'article')::uuid and owner_id = x.owner and actif;
    if art.id is null then raise exception 'Article introuvable (la carte a peut-être changé, recharge la caisse).'; end if;
    -- Options : chaque choix doit exister dans un groupe rattaché à l'article ; prix des suppléments repris de la carte
    opts := '[]'::jsonb; supplement := 0;
    foreach g in array art.options loop
      select * into grp from caisse_options where id = g and owner_id = x.owner;
      continue when grp.id is null;
      nb := 0;
      for ch in select c from jsonb_array_elements(coalesce(l->'options', '[]'::jsonb)) o, jsonb_array_elements(grp.choix) c
          where (o->>'groupe')::uuid = grp.id and c->>'nom' = o->>'nom' loop
        nb := nb + 1;
        opts := opts || jsonb_build_object('groupe', grp.nom, 'nom', ch->>'nom', 'prix', coalesce((ch->>'prix')::numeric, 0));
        supplement := supplement + coalesce((ch->>'prix')::numeric, 0);
      end loop;
      if nb < grp.min then raise exception '« % » : choisis %.', art.nom, lower(grp.nom); end if;
      if nb > grp.max then raise exception '« % » : trop de choix pour %.', art.nom, lower(grp.nom); end if;
    end loop;
    insert into caisse_lignes (owner_id, commande_id, article_id, libelle, prix, tva, destination, quantite, note, employee_id, suite, options, place)
    values (x.owner, p_commande, art.id, art.nom, art.prix + supplement, art.tva, art.destination,
      greatest(1, least(999, coalesce((l->>'quantite')::int, 1))), left(coalesce(l->>'note', ''), 60), x.employee_id,
      greatest(0, least(5, coalesce((l->>'suite')::int, 0))), opts, greatest(0, least(40, coalesce((l->>'place')::int, 0))));
    n := n + 1;
  end loop;
  update caisse_commandes set maj_le = now() where id = p_commande;
  return caisse_commande_json(p_commande);
end $$;

create or replace function public.caisse_ligne_annuler(p_token text, p_op text, p_ligne uuid, p_quantite int, p_motif text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; l caisse_lignes; qte int; cible uuid;
begin
  select * into x from caisse_ctx(p_token, p_op);
  select l2.* into l from caisse_lignes l2 join caisse_commandes c on c.id = l2.commande_id
    where l2.id = p_ligne and l2.owner_id = x.owner and l2.statut = 'active' and c.statut = 'ouverte';
  if l.id is null then raise exception 'Ligne introuvable.'; end if;
  qte := greatest(1, least(l.quantite, coalesce(p_quantite, l.quantite)));
  perform caisse_journaliser(x.owner, case when l.envoye_le is null then 'suppression_ligne' else 'annulation_ligne' end,
    format('%s %s × %s (%s €)%s', case when l.envoye_le is null then 'Suppression' else 'Annulation après envoi' end, qte, l.libelle, l.prix,
      case when coalesce(trim(p_motif), '') <> '' then ' — ' || trim(p_motif) else '' end),
    x.employe_nom, x.appareil_nom, jsonb_build_object('ligne', l.id, 'commande', l.commande_id, 'quantite', qte, 'montant', round(l.prix * qte, 2)));
  cible := caisse_detacher(l.id, qte);
  update caisse_lignes set statut = 'annulee', motif = left(coalesce(p_motif, ''), 80) where id = cible;
  update caisse_commandes set maj_le = now() where id = l.commande_id;
  return json_build_object('commande', caisse_commande_json(l.commande_id), 'annulation_envoyee', l.envoye_le is not null,
    'bon', json_build_object('destination', l.destination, 'libelle', l.libelle, 'quantite', qte, 'options', l.options, 'suite', l.suite, 'place', l.place));
end $$;

-- Changer la place d'un article (même déjà envoyé : c'est une indication pour le service)
create or replace function public.caisse_ligne_place(p_token text, p_op text, p_ligne uuid, p_place int) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; l caisse_lignes;
begin
  select * into x from caisse_ctx(p_token, p_op);
  select l2.* into l from caisse_lignes l2 join caisse_commandes c on c.id = l2.commande_id
    where l2.id = p_ligne and l2.owner_id = x.owner and l2.statut = 'active' and c.statut = 'ouverte';
  if l.id is null then raise exception 'Ligne introuvable.'; end if;
  update caisse_lignes set place = greatest(0, least(40, coalesce(p_place, 0))) where id = l.id;
  update caisse_commandes set maj_le = now() where id = l.commande_id;
  return caisse_commande_json(l.commande_id);
end $$;

do $$ begin
  execute 'revoke all on function public.caisse_ligne_place(text,text,uuid,int) from public';
  execute 'grant execute on function public.caisse_ligne_place(text,text,uuid,int) to anon, authenticated';
  execute 'revoke all on function public.caisse_detacher(uuid,int) from public, anon, authenticated';
  execute 'revoke all on function public.caisse_bons(uuid[]) from public, anon, authenticated';
  execute 'revoke all on function public.caisse_commande_json(uuid) from public, anon, authenticated';
end $$;
