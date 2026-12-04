-- =====================================================================
-- Caisse du Bistrot — v2 (à exécuter APRÈS caisse_v1.sql, ré-exécutable)
-- Plan de salle (salles, positions et formes des tables, comptoir/murs),
-- suites et réclame, options (cuisson, accompagnements, suppléments),
-- encaissement par articles, transfert de table, addition provisoire,
-- chiffres clés pour l'iPad du gérant.
-- Les règles fiscales de la v1 (inaltérabilité, chaînage, signatures, clôtures) sont inchangées.
-- =====================================================================

-- ------------------------------------------------------------------ Salles et plan
create table if not exists public.caisse_salles (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  nom text not null check (char_length(nom) between 1 and 20),
  ordre int not null default 0,
  actif boolean not null default true,
  largeur int not null default 1200 check (largeur between 400 and 4000),
  hauteur int not null default 800 check (hauteur between 300 and 3000),
  created_at timestamptz not null default now()
);

alter table public.caisse_tables add column if not exists salle_id uuid references public.caisse_salles(id) on delete set null;
alter table public.caisse_tables add column if not exists x int;
alter table public.caisse_tables add column if not exists y int;
alter table public.caisse_tables add column if not exists largeur int not null default 90;
alter table public.caisse_tables add column if not exists hauteur int not null default 90;
alter table public.caisse_tables add column if not exists forme text not null default 'carre';
do $$ begin
  alter table public.caisse_tables add constraint caisse_tables_forme_check check (forme in ('carre', 'rond', 'rect'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.caisse_tables add constraint caisse_tables_taille_check check (largeur between 40 and 600 and hauteur between 40 and 600);
exception when duplicate_object then null; end $$;

create table if not exists public.caisse_decors (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  salle_id uuid not null references public.caisse_salles(id) on delete cascade,
  type text not null default 'comptoir' check (type in ('comptoir', 'mur', 'zone', 'plante', 'porte')),
  libelle text not null default '' check (char_length(libelle) <= 30),
  x int not null default 20, y int not null default 20,
  largeur int not null default 240 check (largeur between 10 and 4000),
  hauteur int not null default 60 check (hauteur between 10 and 3000),
  created_at timestamptz not null default now()
);

-- Reprise des tables de la v1 : une salle par nom de salle, tables rangées en grille
insert into public.caisse_salles (owner_id, nom, ordre)
select distinct t.owner_id, t.salle, 0 from public.caisse_tables t
where not exists (select 1 from public.caisse_salles s where s.owner_id = t.owner_id and s.nom = t.salle);
update public.caisse_tables t set salle_id = s.id from public.caisse_salles s
where t.salle_id is null and s.owner_id = t.owner_id and s.nom = t.salle;
with r as (select id, row_number() over (partition by salle_id order by ordre, nom) - 1 as n from public.caisse_tables where x is null)
update public.caisse_tables t set x = 40 + (r.n % 8) * 140, y = 40 + (r.n / 8) * 140 from r where r.id = t.id;

-- ------------------------------------------------------------------ Suites et options
alter table public.caisse_categories add column if not exists suite int not null default 0;  -- 0 = envoi direct
do $$ begin
  alter table public.caisse_categories add constraint caisse_categories_suite_check check (suite between 0 and 5);
exception when duplicate_object then null; end $$;

create table if not exists public.caisse_options (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default public.mon_etablissement() references auth.users(id) on delete cascade,
  nom text not null check (char_length(nom) between 1 and 30),          -- ex. Cuisson, Accompagnement, Suppléments
  choix jsonb not null default '[]'::jsonb,                              -- [{"nom":"Saignant","prix":0}, …]
  min int not null default 0 check (min between 0 and 10),               -- 1 = choix obligatoire
  max int not null default 1 check (max between 1 and 10),
  ordre int not null default 0,
  created_at timestamptz not null default now(),
  check (jsonb_typeof(choix) = 'array' and jsonb_array_length(choix) <= 30)
);
alter table public.caisse_articles add column if not exists options uuid[] not null default '{}';

alter table public.caisse_lignes add column if not exists suite int not null default 0;
alter table public.caisse_lignes add column if not exists options jsonb not null default '[]'::jsonb;
alter table public.caisse_lignes add column if not exists reclame_le timestamptz;
alter table public.caisse_lignes add column if not exists ticket_id uuid;
alter table public.caisse_lignes drop constraint if exists caisse_lignes_statut_check;
alter table public.caisse_lignes add constraint caisse_lignes_statut_check check (statut in ('active', 'annulee', 'payee'));
alter table public.caisse_lignes drop constraint if exists caisse_lignes_libelle_check;
alter table public.caisse_lignes add constraint caisse_lignes_libelle_check check (char_length(libelle) between 1 and 40);

alter table public.caisse_commandes add column if not exists addition_le timestamptz;
alter table public.caisse_commandes add column if not exists regle numeric(12,2) not null default 0;
alter table public.caisse_commandes add column if not exists maj_le timestamptz not null default now();

-- ------------------------------------------------------------------ Droits
grant select, insert, update, delete on public.caisse_salles, public.caisse_decors, public.caisse_options to authenticated;
revoke all on public.caisse_salles, public.caisse_decors, public.caisse_options from anon;
do $$ declare t text; begin
  foreach t in array array['caisse_salles', 'caisse_decors', 'caisse_options'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_lecture', t);
    execute format('create policy %I on public.%I for select to authenticated using (owner_id = public.mon_etablissement() and public.peut_gerer())', t || '_lecture', t);
    execute format('drop policy if exists %I on public.%I', t || '_ecriture', t);
    execute format('create policy %I on public.%I for all to authenticated using (owner_id = public.mon_etablissement() and public.est_admin()) with check (owner_id = public.mon_etablissement() and public.est_admin())', t || '_ecriture', t);
  end loop;
end $$;

-- ------------------------------------------------------------------ Démarrage du terminal (carte, plan, options)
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
      'tva_intra', coalesce(p.tva_intra, ''), 'pied_ticket', coalesce(p.pied_ticket, ''), 'note_auto', coalesce(p.note_auto, true),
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

-- ------------------------------------------------------------------ Commande (affichage)
create or replace function public.caisse_commande_json(p_commande uuid) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('id', c.id, 'table_id', c.table_id, 'table', coalesce(tb.nom, ''), 'libelle', c.libelle, 'couverts', c.couverts,
    'ouverte_le', c.ouverte_le, 'maj_le', c.maj_le, 'addition_le', c.addition_le, 'regle', c.regle,
    'serveur', coalesce(e.first_name, ''), 'serveur_id', c.employee_id,
    'lignes', (select coalesce(json_agg(json_build_object('id', l.id, 'article', l.article_id, 'libelle', l.libelle, 'prix', l.prix, 'tva', l.tva,
        'destination', l.destination, 'quantite', l.quantite, 'remise', l.remise, 'note', l.note, 'suite', l.suite, 'options', l.options,
        'envoye', l.envoye_le is not null, 'reclame', l.reclame_le is not null,
        'montant', round(l.prix * l.quantite * (1 - l.remise / 100), 2)) order by l.suite, l.created_at), '[]'::json)
      from caisse_lignes l where l.commande_id = c.id and l.statut = 'active'),
    'total', (select coalesce(sum(round(l.prix * l.quantite * (1 - l.remise / 100), 2)), 0) from caisse_lignes l where l.commande_id = c.id and l.statut = 'active'))
  from caisse_commandes c left join caisse_tables tb on tb.id = c.table_id left join employees e on e.id = c.employee_id
  where c.id = p_commande;
$$;

-- ------------------------------------------------------------------ Ajout d'articles avec suite et options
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
    insert into caisse_lignes (owner_id, commande_id, article_id, libelle, prix, tva, destination, quantite, note, employee_id, suite, options)
    values (x.owner, p_commande, art.id, art.nom, art.prix + supplement, art.tva, art.destination,
      greatest(1, least(999, coalesce((l->>'quantite')::int, 1))), left(coalesce(l->>'note', ''), 60), x.employee_id,
      greatest(0, least(5, coalesce((l->>'suite')::int, 0))), opts);
    n := n + 1;
  end loop;
  update caisse_commandes set maj_le = now() where id = p_commande;
  return caisse_commande_json(p_commande);
end $$;

-- Modification d'une ligne : quantité, remise / offert, note, suite
create or replace function public.caisse_ligne_modifier(p_token text, p_op text, p_ligne uuid, p_quantite int, p_remise numeric, p_note text, p_suite int)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare x record; l caisse_lignes; qte int := greatest(1, least(999, coalesce(p_quantite, 1))); rem numeric := greatest(0, least(100, coalesce(p_remise, 0)));
  su int;
begin
  select * into x from caisse_ctx(p_token, p_op);
  select l2.* into l from caisse_lignes l2 join caisse_commandes c on c.id = l2.commande_id
    where l2.id = p_ligne and l2.owner_id = x.owner and l2.statut = 'active' and c.statut = 'ouverte';
  if l.id is null then raise exception 'Ligne introuvable.'; end if;
  su := case when l.envoye_le is null then greatest(0, least(5, coalesce(p_suite, l.suite))) else l.suite end;
  if l.envoye_le is not null and qte < l.quantite then
    raise exception 'Article déjà envoyé : utilise « Annuler » pour retirer une quantité envoyée.'; end if;
  if rem <> l.remise then
    perform caisse_journaliser(x.owner, case when rem = 100 then 'offert' else 'remise' end,
      format('%s : %s %% sur %s × %s (%s €)', case when rem = 100 then 'Offert' else 'Remise' end, rem, l.quantite, l.libelle, l.prix),
      x.employe_nom, x.appareil_nom, jsonb_build_object('ligne', l.id, 'commande', l.commande_id, 'avant', l.remise, 'apres', rem));
  end if;
  update caisse_lignes set quantite = qte, remise = rem, note = left(coalesce(p_note, ''), 60), suite = su where id = l.id;
  update caisse_commandes set maj_le = now() where id = l.commande_id;
  return caisse_commande_json(l.commande_id);
end $$;

-- L'ancienne fonction reste utilisable (sans changer la suite)
create or replace function public.caisse_ligne_maj(p_token text, p_op text, p_ligne uuid, p_quantite int, p_remise numeric, p_note text) returns json
language sql security definer set search_path = public as $$
  select caisse_ligne_modifier(p_token, p_op, p_ligne, p_quantite, p_remise, p_note, null);
$$;

-- Séparer une quantité d'une ligne (pour payer, annuler ou transférer une partie) ; renvoie la ligne détachée
create or replace function public.caisse_detacher(p_ligne uuid, p_quantite int) returns uuid
language plpgsql security definer set search_path = public as $$
declare l caisse_lignes; nouvel uuid;
begin
  select * into l from caisse_lignes where id = p_ligne for update;
  if p_quantite is null or p_quantite >= l.quantite then return l.id; end if;
  update caisse_lignes set quantite = quantite - p_quantite where id = l.id;
  insert into caisse_lignes (owner_id, commande_id, article_id, libelle, prix, tva, destination, quantite, remise, note, statut, motif,
    employee_id, envoye_le, created_at, suite, options, reclame_le)
  values (l.owner_id, l.commande_id, l.article_id, l.libelle, l.prix, l.tva, l.destination, p_quantite, l.remise, l.note, l.statut, l.motif,
    l.employee_id, l.envoye_le, l.created_at, l.suite, l.options, l.reclame_le)
  returning id into nouvel;
  return nouvel;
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
    'bon', json_build_object('destination', l.destination, 'libelle', l.libelle, 'quantite', qte, 'options', l.options, 'suite', l.suite));
end $$;

-- ------------------------------------------------------------------ Envoi, suites et réclame
create or replace function public.caisse_bons(p_lignes uuid[]) returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_object_agg(destination, lignes), '{}'::json) from (
    select destination, json_agg(json_build_object('libelle', libelle, 'quantite', quantite, 'note', note, 'suite', suite,
      'options', (select coalesce(string_agg(o->>'nom', ', '), '') from jsonb_array_elements(options) o)) order by suite, created_at) lignes
    from caisse_lignes where id = any(p_lignes) and destination <> 'aucune' group by destination) g;
$$;

create or replace function public.caisse_envoyer(p_token text, p_op text, p_commande uuid) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; c caisse_commandes; ids uuid[]; maintenant timestamptz := now();
begin
  select * into x from caisse_ctx(p_token, p_op);
  select * into c from caisse_commandes where id = p_commande and owner_id = x.owner and statut = 'ouverte';
  if c.id is null then raise exception 'Commande introuvable ou déjà réglée.'; end if;
  select array_agg(id) into ids from caisse_lignes where commande_id = c.id and statut = 'active' and envoye_le is null;
  update caisse_lignes set envoye_le = maintenant,
    -- la première suite envoyée (ou l'envoi direct) part tout de suite en préparation
    reclame_le = case when suite <= 1 then maintenant else reclame_le end
  where id = any(coalesce(ids, '{}'));
  update caisse_commandes set maj_le = now() where id = c.id;
  return json_build_object('bons', caisse_bons(coalesce(ids, '{}')), 'table', coalesce((select nom from caisse_tables where id = c.table_id), c.libelle),
    'couverts', c.couverts, 'serveur', x.employe_nom, 'heure', maintenant, 'commande', caisse_commande_json(c.id));
end $$;

create or replace function public.caisse_reclamer(p_token text, p_op text, p_commande uuid, p_suite int) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; c caisse_commandes; ids uuid[]; maintenant timestamptz := now();
begin
  select * into x from caisse_ctx(p_token, p_op);
  select * into c from caisse_commandes where id = p_commande and owner_id = x.owner and statut = 'ouverte';
  if c.id is null then raise exception 'Commande introuvable ou déjà réglée.'; end if;
  select array_agg(id) into ids from caisse_lignes where commande_id = c.id and statut = 'active' and suite = p_suite and envoye_le is not null and reclame_le is null;
  if ids is null then raise exception 'Rien à réclamer pour cette suite (envoie-la d''abord).'; end if;
  update caisse_lignes set reclame_le = maintenant where id = any(ids);
  update caisse_commandes set maj_le = now() where id = c.id;
  return json_build_object('bons', caisse_bons(ids), 'suite', p_suite, 'table', coalesce((select nom from caisse_tables where id = c.table_id), c.libelle),
    'couverts', c.couverts, 'serveur', x.employe_nom, 'heure', maintenant, 'commande', caisse_commande_json(c.id));
end $$;

-- ------------------------------------------------------------------ Addition provisoire (avant paiement, tracée)
create or replace function public.caisse_addition(p_token text, p_op text, p_commande uuid) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; c caisse_commandes; total numeric;
begin
  select * into x from caisse_ctx(p_token, p_op);
  select * into c from caisse_commandes where id = p_commande and owner_id = x.owner and statut = 'ouverte';
  if c.id is null then raise exception 'Commande introuvable ou déjà réglée.'; end if;
  update caisse_commandes set addition_le = now(), maj_le = now() where id = c.id;
  select coalesce(sum(round(prix * quantite * (1 - remise / 100), 2)), 0) into total from caisse_lignes where commande_id = c.id and statut = 'active';
  perform caisse_journaliser(x.owner, 'note_provisoire', format('Addition provisoire %s : %s €',
    coalesce('table ' || (select nom from caisse_tables where id = c.table_id), c.libelle), total), x.employe_nom, x.appareil_nom,
    jsonb_build_object('commande', c.id, 'total', total));
  return caisse_commande_json(c.id);
end $$;

-- ------------------------------------------------------------------ Encaissement (tout ou partie des articles)
create or replace function public.caisse_encaisser_lignes(p_token text, p_op text, p_commande uuid, p_reglements jsonb, p_lignes jsonb)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare x record; c caisse_commandes; sel jsonb; ids uuid[] := '{}'; lignes jsonb; total numeric; paye numeric; especes numeric; rendu numeric := 0;
  regs jsonb; t caisse_tickets; lid uuid; reste int;
begin
  select * into x from caisse_ctx(p_token, p_op);
  select * into c from caisse_commandes where id = p_commande and owner_id = x.owner and statut = 'ouverte' for update;
  if c.id is null then raise exception 'Commande introuvable ou déjà réglée.'; end if;
  if p_lignes is null or jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) = 0 then
    select coalesce(array_agg(id), '{}') into ids from caisse_lignes where commande_id = c.id and statut = 'active';
  else
    for sel in select * from jsonb_array_elements(p_lignes) loop
      lid := (sel->>'id')::uuid;
      if not exists (select 1 from caisse_lignes where id = lid and commande_id = c.id and statut = 'active') then
        raise exception 'Article introuvable dans la note (elle a peut-être changé).'; end if;
      ids := ids || caisse_detacher(lid, (sel->>'quantite')::int);
    end loop;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('libelle', libelle, 'quantite', quantite, 'prix', prix, 'remise', remise, 'tva', tva,
      'options', (select coalesce(string_agg(o->>'nom' || case when (o->>'prix')::numeric <> 0 then ' (+' || to_char((o->>'prix')::numeric, 'FM990.00') || ')' else '' end, ', '), '') from jsonb_array_elements(options) o),
      'montant', round(prix * quantite * (1 - remise / 100), 2)) order by suite, created_at), '[]'::jsonb)
    into lignes from caisse_lignes where id = any(ids);
  if jsonb_array_length(lignes) = 0 then raise exception 'Rien à encaisser.'; end if;
  select sum((l->>'montant')::numeric) into total from jsonb_array_elements(lignes) l;
  select coalesce(jsonb_agg(jsonb_build_object('mode', r->>'mode', 'montant', round((r->>'montant')::numeric, 2))), '[]'::jsonb)
    into regs from jsonb_array_elements(coalesce(p_reglements, '[]'::jsonb)) r where (r->>'montant')::numeric > 0;
  if exists (select 1 from jsonb_array_elements(regs) r where r->>'mode' not in ('especes', 'cb', 'titre_resto', 'cheque', 'autre')) then
    raise exception 'Moyen de paiement inconnu.'; end if;
  select coalesce(sum((r->>'montant')::numeric), 0), coalesce(sum((r->>'montant')::numeric) filter (where r->>'mode' = 'especes'), 0)
    into paye, especes from jsonb_array_elements(regs) r;
  if paye < total then raise exception 'Il manque % € pour solder.', to_char(total - paye, 'FM999990.00'); end if;
  if paye > total then
    if paye - total > especes then raise exception 'Seules les espèces peuvent dépasser le montant (rendu monnaie).'; end if;
    rendu := paye - total;
  end if;
  select count(*) into reste from caisse_lignes where commande_id = c.id and statut = 'active' and not (id = any(ids));
  t := caisse_creer_ticket(x.owner, 'vente', lignes, regs, rendu, x.employee_id, x.employe_nom, x.appareil_nom, c.id,
    coalesce((select nom from caisse_tables where id = c.table_id), c.libelle), case when reste = 0 then c.couverts else 0 end);
  update caisse_lignes set statut = 'payee', ticket_id = t.id, envoye_le = coalesce(envoye_le, now()) where id = any(ids);
  if reste = 0 then
    update caisse_commandes set statut = 'payee', fermee_le = now(), ticket_id = t.id, regle = regle + total, maj_le = now() where id = c.id;
  else
    update caisse_commandes set regle = regle + total, maj_le = now() where id = c.id;
  end if;
  return json_build_object('ticket', caisse_ticket_json(t), 'reste', reste, 'commande', case when reste > 0 then caisse_commande_json(c.id) end);
end $$;

-- Compatibilité : l'encaissement complet passe par la nouvelle fonction
create or replace function public.caisse_encaisser(p_token text, p_op text, p_commande uuid, p_reglements jsonb) returns json
language sql security definer set search_path = public as $$
  select (caisse_encaisser_lignes(p_token, p_op, p_commande, p_reglements, null)->'ticket');
$$;

-- ------------------------------------------------------------------ Transfert vers une autre table (tout ou partie)
create or replace function public.caisse_transferer(p_token text, p_op text, p_commande uuid, p_lignes jsonb, p_table uuid, p_libelle text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; c caisse_commandes; dest uuid; ids uuid[] := '{}'; sel jsonb; nb int; destnom text;
begin
  select * into x from caisse_ctx(p_token, p_op);
  select * into c from caisse_commandes where id = p_commande and owner_id = x.owner and statut = 'ouverte' for update;
  if c.id is null then raise exception 'Commande introuvable ou déjà réglée.'; end if;
  if p_table is not null and p_table = c.table_id then raise exception 'C''est déjà cette table.'; end if;
  if p_table is not null then
    if not exists (select 1 from caisse_tables where id = p_table and owner_id = x.owner) then raise exception 'Table introuvable.'; end if;
    select id into dest from caisse_commandes where table_id = p_table and statut = 'ouverte';
  end if;
  if p_lignes is null or jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) = 0 then
    -- table entière : si la table d'arrivée est libre, on déplace simplement la commande
    if dest is null and p_table is not null then
      update caisse_commandes set table_id = p_table, maj_le = now() where id = c.id;
      perform caisse_journaliser(x.owner, 'transfert', format('Table %s déplacée vers la table %s',
        coalesce((select nom from caisse_tables where id = c.table_id), c.libelle), (select nom from caisse_tables where id = p_table)), x.employe_nom, x.appareil_nom,
        jsonb_build_object('commande', c.id));
      return json_build_object('source', null, 'destination', caisse_commande_json(c.id));
    end if;
    select coalesce(array_agg(id), '{}') into ids from caisse_lignes where commande_id = c.id and statut = 'active';
  else
    for sel in select * from jsonb_array_elements(p_lignes) loop
      if not exists (select 1 from caisse_lignes where id = (sel->>'id')::uuid and commande_id = c.id and statut = 'active') then
        raise exception 'Article introuvable dans la note.'; end if;
      ids := ids || caisse_detacher((sel->>'id')::uuid, (sel->>'quantite')::int);
    end loop;
  end if;
  if dest is null then
    insert into caisse_commandes (owner_id, table_id, libelle, couverts, employee_id, appareil_id)
    values (x.owner, p_table, case when p_table is null then left(coalesce(nullif(trim(p_libelle), ''), 'Comptoir'), 30) else '' end, 0, x.employee_id, x.appareil_id)
    returning id into dest;
  end if;
  update caisse_lignes set commande_id = dest where id = any(ids);
  update caisse_commandes set maj_le = now() where id in (c.id, dest);
  select count(*) into nb from caisse_lignes where commande_id = c.id and statut = 'active';
  if nb = 0 then
    update caisse_commandes set couverts = couverts + c.couverts where id = dest and dest <> c.id;
    update caisse_commandes set statut = 'abandonnee', fermee_le = now() where id = c.id;
  end if;
  destnom := coalesce('table ' || (select nom from caisse_tables where id = p_table), coalesce(nullif(trim(p_libelle), ''), 'comptoir'));
  perform caisse_journaliser(x.owner, 'transfert', format('Transfert de %s article(s) de %s vers %s', cardinality(ids),
    coalesce('table ' || (select nom from caisse_tables where id = c.table_id), c.libelle), destnom), x.employe_nom, x.appareil_nom,
    jsonb_build_object('source', c.id, 'destination', dest));
  return json_build_object('source', case when nb > 0 then caisse_commande_json(c.id) end, 'destination', caisse_commande_json(dest));
end $$;

-- ------------------------------------------------------------------ Chiffres clés (iPad du gérant)
create or replace function public.caisse_chiffres_cles() returns json
language plpgsql security definer set search_path = public as $$
declare proprio uuid := public.mon_etablissement(); j date; semaine date;
begin
  if proprio is null or not public.peut_gerer() then raise exception 'Accès refusé.'; end if;
  j := caisse_jour(proprio, now()); semaine := j - 7;
  return json_build_object(
    'jour', j,
    'aujourdhui', caisse_totaux(proprio, j, j),
    'semaine_derniere', caisse_totaux(proprio, semaine, semaine),
    'mois', caisse_totaux(proprio, date_trunc('month', j)::date, j),
    'mois_dernier', caisse_totaux(proprio, (date_trunc('month', j) - interval '1 month')::date, (j - interval '1 month')::date),
    'en_cours', (select json_build_object('tables', count(*), 'montant', coalesce(sum(t.total), 0), 'couverts', coalesce(sum(c.couverts), 0))
      from caisse_commandes c, lateral (select coalesce(sum(round(prix * quantite * (1 - remise / 100), 2)), 0) total from caisse_lignes l where l.commande_id = c.id and l.statut = 'active') t
      where c.owner_id = proprio and c.statut = 'ouverte'),
    'par_heure', (select coalesce(json_agg(json_build_object('heure', h, 'ttc', ttc) order by h), '[]'::json) from (
      select extract(hour from cree_le at time zone 'Europe/Paris')::int h, sum(total_ttc) ttc from caisse_tickets where owner_id = proprio and jour = j group by 1) x),
    'top', (select coalesce(json_agg(json_build_object('libelle', libelle, 'quantite', q, 'ttc', ttc) order by q desc), '[]'::json) from (
      select l->>'libelle' libelle, sum((l->>'quantite')::int) q, sum((l->>'montant')::numeric) ttc
      from caisse_tickets t, jsonb_array_elements(t.lignes) l where owner_id = proprio and jour = j group by 1 order by 2 desc limit 8) a),
    'par_serveur', (select coalesce(json_agg(json_build_object('serveur', employe_nom, 'ttc', ttc, 'nb', nb) order by ttc desc), '[]'::json) from (
      select employe_nom, sum(total_ttc) ttc, count(*) nb from caisse_tickets where owner_id = proprio and jour = j group by 1) s));
end $$;

-- ------------------------------------------------------------------ Qui peut appeler quoi
do $$ declare f text; begin
  foreach f in array array['caisse_detacher(uuid,int)', 'caisse_bons(uuid[])', 'caisse_commande_json(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['caisse_init(text)', 'caisse_ajouter(text,text,uuid,jsonb)', 'caisse_ligne_modifier(text,text,uuid,int,numeric,text,int)',
    'caisse_ligne_maj(text,text,uuid,int,numeric,text)', 'caisse_ligne_annuler(text,text,uuid,int,text)', 'caisse_envoyer(text,text,uuid)',
    'caisse_reclamer(text,text,uuid,int)', 'caisse_addition(text,text,uuid)', 'caisse_encaisser_lignes(text,text,uuid,jsonb,jsonb)',
    'caisse_encaisser(text,text,uuid,jsonb)', 'caisse_transferer(text,text,uuid,jsonb,uuid,text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
  execute 'revoke all on function public.caisse_chiffres_cles() from public, anon';
  execute 'grant execute on function public.caisse_chiffres_cles() to authenticated';
end $$;
