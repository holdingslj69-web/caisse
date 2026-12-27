-- ======================================================================
-- Le Bistrot — BOUTIQUE EN LIGNE, v1 (ré-exécutable, après site_v1.sql)
-- Vins à emporter et traiteur, payés en ligne (Stripe), retirés sur place.
-- • boutique_produits : fiches produits (en vente sur le site ou non, quantité disponible)
-- • boutique_commander : le client commande → le stock est mis de côté 35 min le temps du paiement
-- • boutique_payee : appelée par la fonction serveur boutique-paiement quand Stripe confirme le paiement
-- • caisse_boutique_remettre : au retrait, la caisse enregistre la vente (ticket normal, règlement « autre » = payé en ligne)
--   → la vente entre dans la chaîne fiscale de la caisse comme toute autre vente.
-- 📌 Vin à emporter : licence à emporter obligatoire ; vente interdite aux mineurs (art. L3342-1 CSP : vérifier l'âge au retrait).
-- 📌 TVA (vin 20 %, traiteur 5,5 % ou 10 %), CGV et droit de rétractation : à faire vérifier par l'expert-comptable ou un juriste.
-- ======================================================================

alter table public.site_reglages add column if not exists boutique jsonb not null default
  '{"vin": false, "traiteur": false, "licence_emporter": false, "creneaux": ["11:00","12:00","17:00","18:00","19:00"], "jours_fermes": [0], "delai_vin_heures": 2, "delai_traiteur_heures": 24, "jours_max": 14, "message": "", "vendeur": "", "cgv": ""}'::jsonb;

create table if not exists public.boutique_produits (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  categorie text not null check (categorie in ('vin', 'traiteur')),
  nom text not null check (char_length(nom) between 1 and 80),
  description text not null default '' check (char_length(description) <= 600),
  photo text not null default '' check (photo = '' or photo ~ '^https://'),
  prix numeric(10,2) not null check (prix > 0 and prix < 10000),
  tva numeric(4,2) not null check (tva in (5.5, 10, 20)),
  stock int check (stock is null or stock >= 0),            -- null = sans limite (traiteur fait à la commande)
  en_ligne boolean not null default false,
  caisse_article_id uuid references public.caisse_articles(id) on delete set null,
  vin jsonb not null default '{}'::jsonb,                    -- couleur, appellation, millésime, contenance, domaine
  allergenes text[] not null default '{}',
  ordre int not null default 0,
  cree_le timestamptz not null default now(),
  maj_le timestamptz not null default now(),
  constraint boutique_produits_allergenes check (allergenes <@ array['gluten','crustaces','oeufs','poissons','arachides','soja','lait','fruits_a_coque','celeri','moutarde','sesame','sulfites','lupin','mollusques']::text[])
);
create index if not exists boutique_produits_owner on public.boutique_produits (owner_id, categorie, ordre);
alter table public.boutique_produits enable row level security;
revoke all on public.boutique_produits from anon, authenticated;
grant select, insert, update, delete on public.boutique_produits to authenticated;
drop policy if exists boutique_produits_gerant on public.boutique_produits;
create policy boutique_produits_gerant on public.boutique_produits for all to authenticated
  using (owner_id = public.mon_etablissement() and public.acces_appli('site'))
  with check (owner_id = public.mon_etablissement() and public.acces_appli('site'));

create sequence if not exists public.boutique_numero;
create table if not exists public.boutique_commandes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  numero int not null default nextval('public.boutique_numero'),
  jeton text not null unique default replace(gen_random_uuid()::text, '-', ''),   -- lien de suivi donné au client
  statut text not null default 'attente_paiement' check (statut in ('attente_paiement', 'payee', 'prete', 'remise', 'annulee', 'expiree')),
  nom text not null check (char_length(nom) between 1 and 60),
  telephone text check (telephone is null or char_length(telephone) <= 20),
  email text check (email is null or char_length(email) <= 120),
  retrait_jour date not null,
  retrait_heure text not null,
  lignes jsonb not null,                                     -- [{produit, nom, categorie, quantite, prix, tva}]
  total numeric(10,2) not null check (total > 0),
  contient_vin boolean not null default false,
  majeur_confirme boolean not null default false,
  note text not null default '' check (char_length(note) <= 300),
  stripe_session text,
  paye_le timestamptz,
  paiement_montant numeric(10,2),
  a_verifier text not null default '',
  prete_le timestamptz,
  remise_le timestamptz,
  remise_par text,
  age_verifie boolean,
  caisse_commande_id uuid references public.caisse_commandes(id) on delete set null,
  expire_le timestamptz not null default now() + interval '35 minutes',
  cree_le timestamptz not null default now()
);
create index if not exists boutique_commandes_owner on public.boutique_commandes (owner_id, statut, retrait_jour);
alter table public.boutique_commandes enable row level security;
revoke all on public.boutique_commandes from anon, authenticated;
grant select on public.boutique_commandes to authenticated;
drop policy if exists boutique_commandes_gerant on public.boutique_commandes;
create policy boutique_commandes_gerant on public.boutique_commandes for select to authenticated
  using (owner_id = public.mon_etablissement() and public.acces_appli('site'));

-- ------------------------------------------------------------------ Stock mis de côté : rendu si le paiement n'a pas abouti
create or replace function public.boutique_liberer(p_owner uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c boutique_commandes; l jsonb;
begin
  for c in select * from boutique_commandes where owner_id = p_owner and statut = 'attente_paiement' and expire_le < now() for update skip locked loop
    for l in select * from jsonb_array_elements(c.lignes) loop
      update boutique_produits set stock = stock + (l->>'quantite')::int where id = (l->>'produit')::uuid and stock is not null;
    end loop;
    update boutique_commandes set statut = 'expiree' where id = c.id;
  end loop;
  -- RGPD : téléphone et e-mail effacés 13 mois après le retrait ; nom et montants gardés (pièce comptable, 10 ans)
  update boutique_commandes set telephone = null, email = null
    where owner_id = p_owner and (telephone is not null or email is not null) and retrait_jour < (now() at time zone 'Europe/Paris')::date - 395;
end $$;

-- ------------------------------------------------------------------ Visiteurs
create or replace function public.boutique_catalogue(p_lien text) returns json
language plpgsql security definer set search_path = public as $$
declare g site_reglages; b jsonb; v_vin boolean; v_tra boolean;
begin
  select * into g from site_reglages where lien = lower(trim(p_lien)) and publie is not null;
  if not found then return null; end if;
  b := g.boutique;
  v_vin := coalesce((b->>'vin')::boolean, false) and coalesce((b->>'licence_emporter')::boolean, false);
  v_tra := coalesce((b->>'traiteur')::boolean, false);
  if not v_vin and not v_tra then return json_build_object('ouverte', false); end if;
  perform boutique_liberer(g.owner_id);
  return json_build_object('ouverte', true, 'vin', v_vin, 'traiteur', v_tra,
    'creneaux', b->'creneaux', 'jours_fermes', b->'jours_fermes', 'jours_max', b->'jours_max',
    'delai_vin_heures', b->'delai_vin_heures', 'delai_traiteur_heures', b->'delai_traiteur_heures', 'message', b->>'message',
    'vendeur', b->>'vendeur', 'cgv', b->>'cgv',
    'produits', coalesce((select json_agg(json_build_object('id', p.id, 'categorie', p.categorie, 'nom', p.nom, 'description', p.description, 'photo', p.photo,
        'prix', p.prix, 'stock', p.stock, 'vin', p.vin, 'allergenes', p.allergenes) order by p.categorie, p.ordre, p.nom)
      from boutique_produits p where p.owner_id = g.owner_id and p.en_ligne and coalesce(p.stock, 1) > 0
        and ((p.categorie = 'vin' and v_vin) or (p.categorie = 'traiteur' and v_tra))), '[]'::json));
end $$;

create or replace function public.boutique_commander(p_lien text, p_lignes jsonb, p_nom text, p_telephone text, p_email text,
  p_jour date, p_heure text, p_note text, p_majeur boolean, p_cgv boolean, p_consentement boolean, p_piege text default '')
returns json
language plpgsql security definer set search_path = public, extensions as $$
declare g site_reglages; b jsonb; auj date := (now() at time zone 'Europe/Paris')::date; l jsonb; p boutique_produits;
  q int; tot numeric := 0; lignes jsonb := '[]'; a_vin boolean := false; a_tra boolean := false; delai int;
  tel text := regexp_replace(coalesce(p_telephone, ''), '[^0-9+]', '', 'g'); c boutique_commandes; n int;
begin
  select * into g from site_reglages where lien = lower(trim(p_lien)) and publie is not null;
  if not found then raise exception 'Boutique introuvable.'; end if;
  b := g.boutique;
  if coalesce(p_piege, '') <> '' then raise exception 'Commande refusée.'; end if;
  perform boutique_liberer(g.owner_id);
  if not coalesce(p_cgv, false) then raise exception 'Merci d''accepter les conditions de vente.'; end if;
  if not coalesce(p_consentement, false) then raise exception 'Merci d''accepter l''utilisation de vos coordonnées pour la commande.'; end if;
  if char_length(trim(coalesce(p_nom, ''))) < 2 then raise exception 'Indiquez votre nom.'; end if;
  if char_length(tel) < 10 or char_length(tel) > 16 then raise exception 'Indiquez un numéro de téléphone valide.'; end if;
  if coalesce(p_email, '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Indiquez une adresse e-mail valide (pour le reçu).'; end if;
  if jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) = 0 then raise exception 'Votre panier est vide.'; end if;
  if jsonb_array_length(p_lignes) > 30 then raise exception 'Trop d''articles différents.'; end if;
  if (select count(*) from boutique_commandes where owner_id = g.owner_id and telephone = tel and cree_le > now() - interval '1 hour') >= 6
     or (select count(*) from boutique_commandes where owner_id = g.owner_id and statut = 'attente_paiement') >= 40 then
    raise exception 'Trop de commandes en attente : réessayez dans quelques minutes.'; end if;
  for l in select * from jsonb_array_elements(p_lignes) loop
    q := coalesce((l->>'quantite')::int, 0);
    if q < 1 or q > 48 then raise exception 'Quantité invalide.'; end if;
    select * into p from boutique_produits where id = (l->>'produit')::uuid and owner_id = g.owner_id and en_ligne for update;
    if p.id is null then raise exception 'Un produit n''est plus disponible : rechargez la page.'; end if;
    if p.categorie = 'vin' and not (coalesce((b->>'vin')::boolean, false) and coalesce((b->>'licence_emporter')::boolean, false)) then raise exception 'La vente de vin en ligne est fermée.'; end if;
    if p.categorie = 'traiteur' and not coalesce((b->>'traiteur')::boolean, false) then raise exception 'Le traiteur en ligne est fermé.'; end if;
    if p.stock is not null then
      if p.stock < q then raise exception 'Plus que % « % » disponible(s).', p.stock, p.nom; end if;
      update boutique_produits set stock = stock - q where id = p.id;
    end if;
    a_vin := a_vin or p.categorie = 'vin'; a_tra := a_tra or p.categorie = 'traiteur';
    tot := tot + p.prix * q;
    lignes := lignes || jsonb_build_object('produit', p.id, 'nom', p.nom, 'categorie', p.categorie, 'quantite', q, 'prix', p.prix, 'tva', p.tva);
  end loop;
  if a_vin and not coalesce(p_majeur, false) then raise exception 'La vente d''alcool est interdite aux mineurs : confirmez avoir 18 ans ou plus.'; end if;
  -- Retrait : jour ouvert, créneau proposé, délai de préparation
  if p_heure !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then raise exception 'Heure de retrait invalide.'; end if;
  if jsonb_array_length(coalesce(b->'creneaux', '[]')) > 0 and not (b->'creneaux') ? p_heure then raise exception 'Cet horaire de retrait n''est pas proposé.'; end if;
  if p_jour is null or p_jour < auj or p_jour > auj + coalesce((b->>'jours_max')::int, 14) then raise exception 'Choisissez un jour de retrait dans les % prochains jours.', coalesce(b->>'jours_max', '14'); end if;
  if exists (select 1 from jsonb_array_elements_text(coalesce(b->'jours_fermes', '[]')) x where x::int = extract(dow from p_jour)::int) then raise exception 'Nous sommes fermés ce jour-là.'; end if;
  delai := greatest(case when a_vin then coalesce((b->>'delai_vin_heures')::int, 2) else 0 end, case when a_tra then coalesce((b->>'delai_traiteur_heures')::int, 24) else 0 end);
  if p_jour + p_heure::time < (now() at time zone 'Europe/Paris') + make_interval(hours => delai) then
    raise exception 'Il nous faut % h pour préparer : choisissez un retrait plus tard.', delai; end if;
  insert into boutique_commandes (owner_id, nom, telephone, email, retrait_jour, retrait_heure, lignes, total, contient_vin, majeur_confirme, note)
  values (g.owner_id, left(trim(p_nom), 60), tel, left(trim(p_email), 120), p_jour, p_heure, lignes, round(tot, 2), a_vin, coalesce(p_majeur, false), left(trim(coalesce(p_note, '')), 300))
  returning * into c;
  return json_build_object('id', c.id, 'jeton', c.jeton, 'numero', c.numero, 'total', c.total);
end $$;

create or replace function public.boutique_suivi(p_jeton text) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('numero', c.numero, 'statut', c.statut, 'nom', split_part(c.nom, ' ', 1), 'retrait_jour', c.retrait_jour, 'retrait_heure', c.retrait_heure,
    'lignes', (select json_agg(json_build_object('nom', l->>'nom', 'quantite', (l->>'quantite')::int, 'prix', (l->>'prix')::numeric)) from jsonb_array_elements(c.lignes) l),
    'total', c.total, 'contient_vin', c.contient_vin, 'adresse', (select g.publie->'identite'->>'adresse' from site_reglages g where g.owner_id = c.owner_id),
    'telephone_resto', (select g.publie->'identite'->>'telephone' from site_reglages g where g.owner_id = c.owner_id))
  from boutique_commandes c where c.jeton = p_jeton and p_jeton ~ '^[0-9a-f]{32}$';
$$;

-- ------------------------------------------------------------------ Paiement (fonction serveur boutique-paiement, clé de service uniquement)
create or replace function public.boutique_pour_paiement(p_id uuid, p_jeton text) returns json
language plpgsql security definer set search_path = public as $$
declare c boutique_commandes;
begin
  select * into c from boutique_commandes where id = p_id and jeton = p_jeton;
  if c.id is null then raise exception 'Commande introuvable.'; end if;
  if c.statut <> 'attente_paiement' or c.expire_le < now() + interval '1 minute' then raise exception 'Cette commande a expiré : recommencez, merci.'; end if;
  return json_build_object('id', c.id, 'numero', c.numero, 'email', c.email, 'lignes', c.lignes, 'total', c.total, 'expire_le', c.expire_le,
    'enseigne', (select g.publie->'identite'->>'nom' from site_reglages g where g.owner_id = c.owner_id));
end $$;

create or replace function public.boutique_session(p_id uuid, p_session text) returns void
language sql security definer set search_path = public as $$
  update boutique_commandes set stripe_session = p_session where id = p_id and statut = 'attente_paiement';
$$;

create or replace function public.boutique_payee(p_id uuid, p_session text, p_montant numeric) returns json
language plpgsql security definer set search_path = public as $$
declare c boutique_commandes; l jsonb; av text := '';
begin
  select * into c from boutique_commandes where id = p_id for update;
  if c.id is null then raise exception 'Commande introuvable.'; end if;
  if c.statut in ('payee', 'prete', 'remise') then return json_build_object('deja', true); end if;    -- Stripe peut prévenir deux fois
  if c.stripe_session is not null and c.stripe_session <> p_session then av := 'Paiement reçu sur une autre session Stripe. '; end if;
  if round(p_montant, 2) <> c.total then av := av || format('Montant payé %s € au lieu de %s €. ', p_montant, c.total); end if;
  if c.statut in ('expiree', 'annulee') then
    -- payé trop tard : on reprend le stock (sans passer sous zéro) et on signale au gérant
    for l in select * from jsonb_array_elements(c.lignes) loop
      update boutique_produits set stock = greatest(0, stock - (l->>'quantite')::int) where id = (l->>'produit')::uuid and stock is not null;
    end loop;
    av := av || 'Payée après expiration : vérifier le stock. ';
  end if;
  update boutique_commandes set statut = 'payee', paye_le = now(), paiement_montant = p_montant, stripe_session = coalesce(stripe_session, p_session), a_verifier = trim(av)
    where id = p_id;
  return json_build_object('ok', true, 'email', c.email, 'numero', c.numero);
end $$;

create or replace function public.boutique_abandon(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c boutique_commandes;
begin
  select * into c from boutique_commandes where id = p_id;
  if c.id is null or c.statut <> 'attente_paiement' then return; end if;
  update boutique_commandes set expire_le = now() - interval '1 second' where id = p_id;
  perform boutique_liberer(c.owner_id);
end $$;

-- ------------------------------------------------------------------ Équipe : caisse (jeton de l'appareil) et espace gérant
create or replace function public.boutique_commande_json(c boutique_commandes) returns jsonb language sql stable as $$
  select jsonb_build_object('id', c.id, 'numero', c.numero, 'statut', c.statut, 'nom', c.nom, 'telephone', c.telephone, 'email', c.email,
    'retrait_jour', c.retrait_jour, 'retrait_heure', c.retrait_heure, 'lignes', c.lignes, 'total', c.total, 'contient_vin', c.contient_vin,
    'note', c.note, 'a_verifier', c.a_verifier, 'paye_le', c.paye_le, 'remise_le', c.remise_le, 'remise_par', c.remise_par, 'age_verifie', c.age_verifie);
$$;

create or replace function public.caisse_boutique_liste(p_token text, p_op text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if to_regclass('public.site_reglages') is null then return '[]'::json; end if;
  perform boutique_liberer(x.owner);
  return coalesce((select json_agg(boutique_commande_json(c) order by c.retrait_jour, c.retrait_heure, c.numero)
    from boutique_commandes c where c.owner_id = x.owner
      and (c.statut in ('payee', 'prete') or (c.statut = 'remise' and c.remise_le > now() - interval '12 hours'))), '[]'::json);
end $$;

create or replace function public.caisse_boutique_prete(p_token text, p_op text, p_id uuid) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; c boutique_commandes;
begin
  select * into x from caisse_ctx(p_token, p_op);
  update boutique_commandes set statut = 'prete', prete_le = now() where id = p_id and owner_id = x.owner and statut = 'payee' returning * into c;
  if c.id is null then raise exception 'Commande introuvable ou déjà prête.'; end if;
  return boutique_commande_json(c)::json;
end $$;

-- Remise au client : la vente est enregistrée dans la caisse (ticket ordinaire, règlement « autre » = payé en ligne)
create or replace function public.caisse_boutique_remettre(p_token text, p_op text, p_id uuid, p_age_verifie boolean) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; c boutique_commandes; cmd json; cid uuid; l jsonb; r json; qui text;
begin
  select * into x from caisse_ctx(p_token, p_op);
  select * into c from boutique_commandes where id = p_id and owner_id = x.owner for update;
  if c.id is null or c.statut not in ('payee', 'prete') then raise exception 'Commande introuvable, non payée ou déjà remise.'; end if;
  if c.contient_vin and not coalesce(p_age_verifie, false) then raise exception 'Vin : vérifie que le client a 18 ans ou plus (pièce d''identité) avant de remettre la commande.'; end if;
  cmd := caisse_commande_ouvrir(p_token, p_op, null, left('Web n°' || c.numero || ' ' || c.nom, 30), 0);
  cid := (cmd->>'id')::uuid;
  for l in select * from jsonb_array_elements(c.lignes) loop
    insert into caisse_lignes (owner_id, commande_id, libelle, prix, tva, destination, quantite, employee_id)
    values (x.owner, cid, left(l->>'nom', 40), (l->>'prix')::numeric, (l->>'tva')::numeric, 'aucune', (l->>'quantite')::int, x.employee_id);
  end loop;
  perform set_config('caisse.deja_paye', '1', true);   -- déjà payée en ligne : pas besoin du droit « encaisser » (caisse_v32.sql)
  r := caisse_encaisser_lignes(p_token, p_op, cid, jsonb_build_array(jsonb_build_object('mode', 'autre', 'montant', c.total)), null);
  select coalesce(nullif(trim(first_name || ' ' || left(coalesce(last_name, ''), 1)), ''), 'Équipe') into qui from employees where id = x.employee_id;
  update boutique_commandes set statut = 'remise', remise_le = now(), remise_par = coalesce(qui, 'Équipe'), age_verifie = case when c.contient_vin then true end,
    caisse_commande_id = cid where id = c.id;
  return json_build_object('commande', boutique_commande_json((select b from boutique_commandes b where b.id = c.id)), 'ticket', r->'ticket');
end $$;

-- Espace réservé / espace gérant : commandes des 60 derniers jours et à venir
create or replace function public.boutique_commandes_gerant() returns json
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement();
begin
  if o is null or not public.acces_appli('site') then raise exception 'Réservé au gérant et aux responsables.'; end if;
  perform boutique_liberer(o);
  return coalesce((select json_agg(boutique_commande_json(c) order by c.retrait_jour desc, c.retrait_heure desc)
    from boutique_commandes c where c.owner_id = o and c.statut <> 'attente_paiement' and c.statut <> 'expiree' and c.retrait_jour > (now() at time zone 'Europe/Paris')::date - 60), '[]'::json);
end $$;

create or replace function public.boutique_reglages(p_b jsonb) returns json
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); b jsonb;
begin
  if o is null or not public.acces_appli('site') then raise exception 'Espace réservé au gérant.'; end if;
  if coalesce((p_b->>'vin')::boolean, false) and not coalesce((p_b->>'licence_emporter')::boolean, false) then
    raise exception 'Pour vendre du vin à emporter, cochez d''abord « J''ai la licence à emporter ».'; end if;
  b := jsonb_build_object(
    'vin', coalesce((p_b->>'vin')::boolean, false), 'traiteur', coalesce((p_b->>'traiteur')::boolean, false),
    'licence_emporter', coalesce((p_b->>'licence_emporter')::boolean, false),
    'creneaux', coalesce((select jsonb_agg(distinct x order by x) from jsonb_array_elements_text(coalesce(p_b->'creneaux', '[]')) x where x ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'), '[]'::jsonb),
    'jours_fermes', coalesce((select jsonb_agg(distinct x::int) from jsonb_array_elements_text(coalesce(p_b->'jours_fermes', '[]')) x where x ~ '^[0-6]$'), '[]'::jsonb),
    'delai_vin_heures', least(greatest(coalesce((p_b->>'delai_vin_heures')::int, 2), 0), 168),
    'delai_traiteur_heures', least(greatest(coalesce((p_b->>'delai_traiteur_heures')::int, 24), 0), 336),
    'jours_max', least(greatest(coalesce((p_b->>'jours_max')::int, 14), 1), 90),
    'message', left(coalesce(p_b->>'message', ''), 300), 'vendeur', left(coalesce(p_b->>'vendeur', ''), 600), 'cgv', left(coalesce(p_b->>'cgv', ''), 12000));
  update site_reglages set boutique = b, maj_le = now() where owner_id = o;
  return b::json;
end $$;

-- site_moi : ajoute les réglages de la boutique et le nombre de commandes à préparer
create or replace function public.site_moi() returns json
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); g site_reglages; base text; n int := 0;
begin
  if o is null or not public.acces_appli('site') then raise exception 'Espace réservé au gérant.'; end if;
  perform public.site_menage();
  select * into g from site_reglages where owner_id = o;
  if not found then
    base := 'lespetitspotins';
    while exists (select 1 from site_reglages where lien = base || case when n = 0 then '' else '-' || n end) loop n := n + 1; end loop;
    insert into site_reglages (owner_id, lien) values (o, base || case when n = 0 then '' else '-' || n end) returning * into g;
  end if;
  return json_build_object('owner', o, 'lien', g.lien, 'brouillon', g.brouillon, 'publie', g.publie, 'publie_le', g.publie_le, 'resa', g.resa, 'maj_le', g.maj_le,
    'boutique', g.boutique,
    'carte_lien', (select lien from carte_reglages where owner_id = o and publiee),
    'demandes', (select count(*) from caisse_reservations where owner_id = o and statut = 'demande' and jour >= (now() at time zone 'Europe/Paris')::date),
    'a_preparer', (select count(*) from boutique_commandes where owner_id = o and statut = 'payee'));
end $$;

revoke all on function public.boutique_liberer(uuid), public.boutique_commande_json(boutique_commandes) from public, anon, authenticated;
revoke all on function public.boutique_catalogue(text), public.boutique_suivi(text) from public;
grant execute on function public.boutique_catalogue(text), public.boutique_suivi(text) to anon, authenticated;
revoke all on function public.boutique_commander(text, jsonb, text, text, text, date, text, text, boolean, boolean, boolean, text) from public;
grant execute on function public.boutique_commander(text, jsonb, text, text, text, date, text, text, boolean, boolean, boolean, text) to anon, authenticated;
revoke all on function public.boutique_pour_paiement(uuid, text), public.boutique_session(uuid, text), public.boutique_payee(uuid, text, numeric), public.boutique_abandon(uuid) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.boutique_pour_paiement(uuid, text), public.boutique_session(uuid, text), public.boutique_payee(uuid, text, numeric), public.boutique_abandon(uuid) to service_role;
  end if;
end $$;
revoke all on function public.caisse_boutique_liste(text, text), public.caisse_boutique_prete(text, text, uuid), public.caisse_boutique_remettre(text, text, uuid, boolean) from public;
grant execute on function public.caisse_boutique_liste(text, text), public.caisse_boutique_prete(text, text, uuid), public.caisse_boutique_remettre(text, text, uuid, boolean) to anon, authenticated;
revoke all on function public.boutique_commandes_gerant(), public.boutique_reglages(jsonb), public.site_moi() from public, anon;
grant execute on function public.boutique_commandes_gerant(), public.boutique_reglages(jsonb), public.site_moi() to authenticated;

select 'Boutique en ligne v1 installée' as resultat;
