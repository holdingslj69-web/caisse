-- Caisse v30 : note client par QR code, étapes 2 et 3
--   · Étape 2 : le client paie sa note sur son téléphone (Stripe, fonction serveur « note-paiement »).
--     La vente s'enregistre à la caisse dès qu'un appareil connecté tourne avec le service ouvert (sinon à l'ouverture suivante),
--     règlement « Payé par téléphone » ; un responsable coche ensuite « Vérifié ».
--   · Étape 3 : « Parti sans payer » : le reste de la note est mis en compte au nom du client (carte des Fidèles).
--     La vente est enregistrée le jour même (ticket normal, règlement « En compte · Parti sans payer ») ;
--     le règlement ultérieur (comptoir ou téléphone) solde le compte sans créer de nouvelle vente.
-- À exécuter après caisse_v29.sql (ré-exécutable).
-- Décision de Yannis (17/12/2026) : l'alcool peut rester en compte, la note portant toujours la mention « Parti sans payer ».

-- ================================================================== 1. Tables
alter table public.caisse_commandes add column if not exists lien_client text;
drop function if exists public.caisse_comptes_liste(text, text, text);
create unique index if not exists caisse_commandes_lien_client on public.caisse_commandes (lien_client) where lien_client is not null;

create table if not exists public.caisse_comptes_dus (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  client_jeton text not null check (client_jeton ~ '^[0-9a-f]{32}$'),
  client_nom text not null default '',
  commande_id uuid references public.caisse_commandes(id) on delete set null,
  ticket_id uuid,
  ticket_numero bigint,
  jour date not null,
  montant numeric(10,2) not null check (montant > 0),
  mention text not null default 'Parti sans payer' check (mention = 'Parti sans payer'),
  statut text not null default 'du' check (statut in ('du', 'regle', 'annule')),
  regle_le timestamptz,
  regle_jour date,
  regle_mode text check (regle_mode is null or regle_mode in ('especes', 'cb', 'titre_resto', 'cheque', 'en_ligne')),
  regle_par text not null default '',
  paiement_id uuid,
  cree_par text not null default '',
  cree_le timestamptz not null default now()
);
create index if not exists caisse_comptes_dus_client on public.caisse_comptes_dus (owner_id, client_jeton, statut);

create table if not exists public.caisse_paiements_en_ligne (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  type text not null check (type in ('note', 'compte')),
  commande_id uuid references public.caisse_commandes(id) on delete set null,
  dettes uuid[] not null default '{}',
  lignes jsonb not null default '[]'::jsonb,      -- articles de la note au moment du paiement (id, quantité)
  montant numeric(10,2) not null check (montant > 0),
  client_nom text not null default '',
  stripe_session text unique,
  statut text not null default 'cree' check (statut in ('cree', 'paye', 'enregistre', 'erreur', 'abandonne')),
  message text not null default '',
  paye_le timestamptz,
  enregistre_le timestamptz,
  ticket_id uuid,
  verifie_le timestamptz,
  verifie_par text not null default '',
  cree_le timestamptz not null default now()
);
create index if not exists caisse_paiements_en_ligne_etat on public.caisse_paiements_en_ligne (owner_id, statut);

do $$ declare t text; begin
  foreach t in array array['caisse_comptes_dus', 'caisse_paiements_en_ligne'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists %I_lecture on public.%I', t, t);
    execute format('create policy %I_lecture on public.%I for select to authenticated using (owner_id = public.mon_etablissement() and public.peut_gerer())', t, t);
  end loop;
end $$;

-- ================================================================== 2. Encaissement (même fonction que caisse_v5.sql, avec deux règlements en plus)
--   « compte »   : En compte · Parti sans payer (client avec sa carte des Fidèles seulement) → une dette au nom du client
--   « en_ligne » : Payé par téléphone (seulement par caisse_en_ligne_traiter, jamais saisi à la main)
create or replace function public.caisse_encaisser_lignes(p_token text, p_op text, p_commande uuid, p_reglements jsonb, p_lignes jsonb)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare x record; c caisse_commandes; sel jsonb; ids uuid[] := '{}'; lignes jsonb; total numeric; paye numeric; especes numeric; rendu numeric := 0;
  regs jsonb; t caisse_tickets; lid uuid; reste int; fid jsonb; en_compte numeric := 0; en_ligne_ok boolean := coalesce(current_setting('caisse.en_ligne', true), '') = '1';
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
  if exists (select 1 from jsonb_array_elements(regs) r where r->>'mode' not in ('especes', 'cb', 'titre_resto', 'cheque', 'autre', 'compte', 'en_ligne')) then
    raise exception 'Moyen de paiement inconnu.'; end if;
  if exists (select 1 from jsonb_array_elements(regs) r where r->>'mode' = 'en_ligne') and not en_ligne_ok then
    raise exception 'Le paiement par téléphone s''enregistre tout seul : choisis un autre moyen de paiement.'; end if;
  select coalesce(sum((r->>'montant')::numeric), 0) into en_compte from jsonb_array_elements(regs) r where r->>'mode' = 'compte';
  if en_compte > 0 and c.client_jeton is null then
    raise exception 'Mettre en compte : scanne d''abord la carte des Fidèles du client.'; end if;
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
  -- Fidélité : points crédités dans l'appli fidélité (une panne de liaison ne bloque jamais l'encaissement)
  -- Parti sans payer : la dette au nom du client (la vente est enregistrée aujourd'hui, le règlement viendra plus tard)
  if en_compte > 0 then
    insert into caisse_comptes_dus (owner_id, client_jeton, client_nom, commande_id, ticket_id, ticket_numero, jour, montant, cree_par)
    values (x.owner, c.client_jeton, coalesce(c.client_nom, c.libelle, ''), c.id, t.id, t.numero, t.jour, en_compte, x.employe_nom);
    perform caisse_journaliser(x.owner, 'parti_sans_payer',
      format('Parti sans payer : %s € mis en compte au nom de %s (ticket n°%s)', to_char(en_compte, 'FM999990.00'), coalesce(c.client_nom, c.libelle, 'client'), t.numero),
      x.employe_nom, x.appareil_nom, jsonb_build_object('ticket', t.id, 'montant', en_compte, 'client', c.client_jeton));
  end if;
  -- Points fidélité : seulement sur ce qui est payé (la partie en compte rapporte ses points quand elle est réglée)
  if c.client_jeton is not null and total - en_compte > 0 then
    fid := caisse_fidelite_crediter(x.owner, c.id, t.id, c.client_jeton, total - en_compte, 'ticket n°' || t.numero);
  end if;
  return json_build_object('ticket', caisse_ticket_json(t), 'reste', reste, 'commande', case when reste > 0 then caisse_commande_json(c.id) end,
    'fidelite', fid);
end $$;

-- Avoir (même fonction que caisse_v5.sql) : remboursement possible « en compte » ou « par téléphone » ; la dette d'un ticket annulé disparaît
create or replace function public.caisse_avoir_interne(p_owner uuid, p_ticket uuid, p_motif text, p_mode text,
  p_employee uuid, p_employe text, p_appareil text) returns public.caisse_tickets
language plpgsql security definer set search_path = public, extensions as $$
declare o caisse_tickets; lignes jsonb; t caisse_tickets;
begin
  if coalesce(trim(p_motif), '') = '' then raise exception 'Indique le motif de l''annulation.'; end if;
  if p_mode not in ('especes', 'cb', 'titre_resto', 'cheque', 'autre', 'compte', 'en_ligne') then raise exception 'Moyen de remboursement inconnu.'; end if;
  select * into o from caisse_tickets where id = p_ticket and owner_id = p_owner for update;
  if o.id is null or o.type <> 'vente' then raise exception 'Ticket introuvable.'; end if;
  if exists (select 1 from caisse_tickets where ticket_origine = o.id) then raise exception 'Ce ticket a déjà été annulé.'; end if;
  select jsonb_agg(l || jsonb_build_object('quantite', -(l->>'quantite')::int, 'montant', -(l->>'montant')::numeric))
    into lignes from jsonb_array_elements(o.lignes) l;
  t := caisse_creer_ticket(p_owner, 'avoir', lignes, jsonb_build_array(jsonb_build_object('mode', p_mode, 'montant', -o.total_ttc)), 0,
    p_employee, p_employe, p_appareil, o.commande_id, o.table_nom, 0, o.id, left(trim(p_motif), 120));
  perform caisse_journaliser(p_owner, 'avoir', format('Avoir n°%s annulant le ticket n°%s (%s €) — %s', t.numero, o.numero, o.total_ttc, trim(p_motif)),
    p_employe, p_appareil, jsonb_build_object('ticket', o.id, 'avoir', t.id));
  perform caisse_fidelite_annuler(p_owner, o.id, t.numero);
  -- Ticket mis en compte (Parti sans payer) et pas encore réglé : la dette est annulée avec lui
  update caisse_comptes_dus set statut = 'annule' where owner_id = p_owner and ticket_id = o.id and statut = 'du';
  return t;
end $$;

-- ================================================================== 3. Comptes clients (Parti sans payer)
create or replace function public.caisse_compte_json(d caisse_comptes_dus) returns jsonb language sql stable as $$
  select jsonb_build_object('id', d.id, 'client', d.client_nom, 'client_jeton', d.client_jeton, 'jour', d.jour, 'montant', d.montant,
    'mention', d.mention, 'statut', d.statut, 'ticket_numero', d.ticket_numero, 'regle_le', d.regle_le, 'regle_mode', d.regle_mode, 'cree_par', d.cree_par);
$$;

-- Comptes à régler : tous, ou ceux du client d'une note (sa carte)
create or replace function public.caisse_comptes_liste(p_token text, p_op text, p_commande uuid default null) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; j text;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if p_commande is not null then
    select client_jeton into j from caisse_commandes where id = p_commande and owner_id = x.owner;
    if j is null then return '[]'::json; end if;
  end if;
  return coalesce((select json_agg(caisse_compte_json(d) order by d.client_nom, d.jour) from caisse_comptes_dus d
    where d.owner_id = x.owner and d.statut = 'du' and (j is null or d.client_jeton = j)), '[]'::json);
end $$;

-- Totaux des comptes réglés un jour donné, par moyen de paiement (le téléphone n'entre ni dans le tiroir ni dans le terminal)
create or replace function public.caisse_comptes_regles_jour(p_owner uuid, p_jour date) returns jsonb language sql stable as $$
  select coalesce(jsonb_object_agg(regle_mode, s), '{}'::jsonb) from (
    select regle_mode, sum(montant) s from caisse_comptes_dus where owner_id = p_owner and statut = 'regle' and regle_jour = p_jour
      and regle_mode <> 'en_ligne' group by regle_mode) q;
$$;

-- Le client règle au comptoir ce qu'il doit (pas de nouvelle vente : la vente est déjà dans la journée où il est parti)
create or replace function public.caisse_compte_regler(p_token text, p_op text, p_dettes uuid[], p_mode text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; d caisse_comptes_dus; total numeric := 0; nb int := 0;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_service_ouvert(x.owner) then raise exception 'Ouvre d''abord la caisse (service du jour).'; end if;
  if p_mode not in ('especes', 'cb', 'titre_resto', 'cheque') then raise exception 'Moyen de paiement inconnu.'; end if;
  for d in select * from caisse_comptes_dus where owner_id = x.owner and id = any(p_dettes) and statut = 'du' for update loop
    update caisse_comptes_dus set statut = 'regle', regle_le = now(), regle_jour = caisse_jour(x.owner, now()), regle_mode = p_mode, regle_par = x.employe_nom
      where id = d.id;
    perform caisse_journaliser(x.owner, 'reglement_compte',
      format('Règlement de compte (Parti sans payer du %s, ticket n°%s) : %s € de %s, %s', to_char(d.jour, 'DD/MM/YYYY'), d.ticket_numero,
        to_char(d.montant, 'FM999990.00'), d.client_nom, p_mode), x.employe_nom, x.appareil_nom, jsonb_build_object('dette', d.id, 'montant', d.montant, 'mode', p_mode));
    perform caisse_fidelite_crediter(x.owner, d.commande_id, d.ticket_id, d.client_jeton, d.montant, 'règlement du ticket n°' || d.ticket_numero);
    total := total + d.montant; nb := nb + 1;
  end loop;
  if nb = 0 then raise exception 'Rien à régler (déjà réglé ?).'; end if;
  return json_build_object('nb', nb, 'total', total);
end $$;

-- ================================================================== 4. Lien du client (sa note sur son téléphone)
create or replace function public.caisse_note_lien(p_token text, p_op text, p_commande uuid) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare x record; c caisse_commandes; l text;
begin
  select * into x from caisse_ctx(p_token, p_op);
  select * into c from caisse_commandes where id = p_commande and owner_id = x.owner;
  if c.id is null then raise exception 'Commande introuvable.'; end if;
  if c.client_jeton is null then raise exception 'Paiement par téléphone : scanne d''abord la carte des Fidèles du client.'; end if;
  if c.lien_client is not null then return c.lien_client; end if;
  l := encode(gen_random_bytes(18), 'hex');
  update caisse_commandes set lien_client = l where id = c.id;
  return l;
end $$;

-- Page publique du client (note.html#<lien>) : sa note, ce qu'il doit, rien d'autre (prénom seulement, aucun autre client)
create or replace function public.note_client_voir(p_lien text) returns json
language plpgsql stable security definer set search_path = public as $$
declare c caisse_commandes; p caisse_parametres; total numeric;
begin
  if coalesce(p_lien, '') !~ '^[0-9a-f]{36}$' then raise exception 'Lien inconnu.'; end if;
  select * into c from caisse_commandes where lien_client = p_lien;
  if c.id is null then raise exception 'Lien inconnu.'; end if;
  select * into p from caisse_parametres where owner_id = c.owner_id;
  select coalesce(sum(round(prix * quantite * (1 - remise / 100), 2)), 0) into total from caisse_lignes where commande_id = c.id and statut = 'active';
  return json_build_object(
    'enseigne', coalesce(p.enseigne, 'Le Bistrot'),
    'client', split_part(coalesce(c.client_nom, ''), ' ', 1),
    'statut', c.statut,
    'lignes', (select coalesce(json_agg(json_build_object('libelle', libelle, 'quantite', quantite, 'montant', round(prix * quantite * (1 - remise / 100), 2)) order by created_at), '[]'::json)
      from caisse_lignes where commande_id = c.id and statut = 'active'),
    'total', total,
    'paiement_en_cours', exists (select 1 from caisse_paiements_en_ligne where commande_id = c.id and type = 'note' and statut = 'paye'),
    'dettes', (select coalesce(json_agg(json_build_object('jour', jour, 'montant', montant, 'mention', mention) order by jour), '[]'::json)
      from caisse_comptes_dus where owner_id = c.owner_id and client_jeton = c.client_jeton and statut = 'du'),
    'dettes_en_cours', exists (select 1 from caisse_paiements_en_ligne e where e.owner_id = c.owner_id and e.type = 'compte' and e.statut = 'paye'
      and e.dettes && array(select id from caisse_comptes_dus where owner_id = c.owner_id and client_jeton = c.client_jeton and statut = 'du')));
end $$;

-- ================================================================== 5. Paiement par téléphone (appelé par la fonction serveur note-paiement)
-- Prépare un paiement : le montant vient toujours de la base, jamais du téléphone
create or replace function public.note_paiement_preparer(p_lien text, p_quoi text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare c caisse_commandes; p caisse_parametres; total numeric; lignes jsonb; dettes uuid[]; pid uuid;
begin
  if coalesce(p_lien, '') !~ '^[0-9a-f]{36}$' then raise exception 'Lien inconnu.'; end if;
  select * into c from caisse_commandes where lien_client = p_lien;
  if c.id is null then raise exception 'Lien inconnu.'; end if;
  select * into p from caisse_parametres where owner_id = c.owner_id;
  if p_quoi = 'note' then
    if c.statut <> 'ouverte' then raise exception 'Cette note est déjà réglée.'; end if;
    if exists (select 1 from caisse_paiements_en_ligne where commande_id = c.id and type = 'note' and statut = 'paye') then
      raise exception 'Paiement déjà reçu : il arrive à la caisse.'; end if;
    select coalesce(sum(round(prix * quantite * (1 - remise / 100), 2)), 0), coalesce(jsonb_agg(jsonb_build_object('id', id, 'quantite', quantite)), '[]'::jsonb)
      into total, lignes from caisse_lignes where commande_id = c.id and statut = 'active';
    if total <= 0 then raise exception 'Rien à payer pour l''instant.'; end if;
    insert into caisse_paiements_en_ligne (owner_id, type, commande_id, lignes, montant, client_nom)
      values (c.owner_id, 'note', c.id, lignes, total, coalesce(c.client_nom, '')) returning id into pid;
    return json_build_object('id', pid, 'montant', total, 'libelle', coalesce(p.enseigne, 'Le Bistrot') || ' — note de ' || split_part(coalesce(c.client_nom, ''), ' ', 1));
  elsif p_quoi = 'compte' then
    select coalesce(sum(montant), 0), coalesce(array_agg(id), '{}') into total, dettes
      from caisse_comptes_dus where owner_id = c.owner_id and client_jeton = c.client_jeton and statut = 'du';
    if total <= 0 then raise exception 'Rien à régler.'; end if;
    insert into caisse_paiements_en_ligne (owner_id, type, commande_id, dettes, montant, client_nom)
      values (c.owner_id, 'compte', c.id, dettes, total, coalesce(c.client_nom, '')) returning id into pid;
    return json_build_object('id', pid, 'montant', total, 'libelle', coalesce(p.enseigne, 'Le Bistrot') || ' — règlement de compte (parti sans payer)');
  end if;
  raise exception 'Demande inconnue.';
end $$;

create or replace function public.note_paiement_session(p_id uuid, p_session text) returns void
language sql security definer set search_path = public as $$
  update caisse_paiements_en_ligne set stripe_session = p_session where id = p_id and statut = 'cree';
$$;

-- Avis de Stripe : paiement reçu (deux avis pour le même paiement : sans effet)
create or replace function public.note_paiement_recu(p_id uuid, p_session text, p_montant numeric) returns void
language plpgsql security definer set search_path = public as $$
declare e caisse_paiements_en_ligne;
begin
  select * into e from caisse_paiements_en_ligne where id = p_id for update;
  if e.id is null or e.statut <> 'cree' then return; end if;
  if round(p_montant, 2) <> e.montant then
    update caisse_paiements_en_ligne set statut = 'erreur', paye_le = now(), stripe_session = coalesce(stripe_session, p_session),
      message = format('Montant reçu (%s €) différent du montant attendu (%s €) : à vérifier dans Stripe.', p_montant, e.montant) where id = e.id;
    return;
  end if;
  update caisse_paiements_en_ligne set statut = 'paye', paye_le = now(), stripe_session = coalesce(stripe_session, p_session) where id = e.id;
end $$;

create or replace function public.note_paiement_abandon(p_id uuid) returns void
language sql security definer set search_path = public as $$
  update caisse_paiements_en_ligne set statut = 'abandonne' where id = p_id and statut = 'cree';
$$;

-- ================================================================== 6. À la caisse : enregistrer les paiements reçus, puis les vérifier
-- Appelée par chaque appareil de caisse à chaque actualisation. Rien ne se fait tant que la caisse n'est pas ouverte :
-- un paiement reçu la nuit s'enregistre à l'ouverture suivante.
create or replace function public.caisse_en_ligne_traiter(p_token text, p_op text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; e caisse_paiements_en_ligne; c caisse_commandes; r json; d caisse_comptes_dus; nb int := 0;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if caisse_service_ouvert(x.owner) then
    for e in select * from caisse_paiements_en_ligne where owner_id = x.owner and statut = 'paye' order by paye_le for update skip locked loop
      begin
        if e.type = 'note' then
          select * into c from caisse_commandes where id = e.commande_id;
          if c.id is null or c.statut <> 'ouverte' then raise exception 'Note déjà réglée à la caisse : le client a payé deux fois, rembourse-le dans Stripe.'; end if;
          perform set_config('caisse.en_ligne', '1', true);
          r := caisse_encaisser_lignes(p_token, p_op, e.commande_id, jsonb_build_array(jsonb_build_object('mode', 'en_ligne', 'montant', e.montant)), e.lignes);
          perform set_config('caisse.en_ligne', '', true);
          update caisse_paiements_en_ligne set statut = 'enregistre', enregistre_le = now(), ticket_id = ((r->'ticket')->>'id')::uuid where id = e.id;
        else
          for d in select * from caisse_comptes_dus where id = any(e.dettes) and statut = 'du' loop
            update caisse_comptes_dus set statut = 'regle', regle_le = e.paye_le, regle_jour = caisse_jour(x.owner, now()), regle_mode = 'en_ligne',
              regle_par = 'Téléphone du client', paiement_id = e.id where id = d.id;
            perform caisse_journaliser(x.owner, 'reglement_compte',
              format('Règlement de compte par téléphone (Parti sans payer du %s, ticket n°%s) : %s € de %s', to_char(d.jour, 'DD/MM/YYYY'), d.ticket_numero,
                to_char(d.montant, 'FM999990.00'), d.client_nom), x.employe_nom, x.appareil_nom, jsonb_build_object('dette', d.id, 'paiement', e.id, 'montant', d.montant));
            perform caisse_fidelite_crediter(x.owner, d.commande_id, d.ticket_id, d.client_jeton, d.montant, 'règlement du ticket n°' || d.ticket_numero);
          end loop;
          update caisse_paiements_en_ligne set statut = 'enregistre', enregistre_le = now() where id = e.id;
        end if;
        nb := nb + 1;
      exception when others then
        perform set_config('caisse.en_ligne', '', true);
        update caisse_paiements_en_ligne set statut = 'erreur', message = left(regexp_replace(sqlerrm, '^[A-Z]+: ', ''), 200) where id = e.id;
      end;
    end loop;
  end if;
  return json_build_object('enregistres', nb, 'service_ouvert', caisse_service_ouvert(x.owner),
    'a_verifier', (select count(*) from caisse_paiements_en_ligne where owner_id = x.owner and statut in ('enregistre', 'erreur') and verifie_le is null),
    'en_attente', (select count(*) from caisse_paiements_en_ligne where owner_id = x.owner and statut = 'paye'));
end $$;

create or replace function public.caisse_en_ligne_liste(p_token text, p_op text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  return coalesce((select json_agg(json_build_object('id', e.id, 'type', e.type, 'client', e.client_nom, 'montant', e.montant, 'statut', e.statut,
      'message', e.message, 'paye_le', e.paye_le, 'enregistre_le', e.enregistre_le, 'ticket_numero', (select numero from caisse_tickets where id = e.ticket_id))
    order by e.paye_le desc) from caisse_paiements_en_ligne e
    where e.owner_id = x.owner and e.verifie_le is null and e.statut in ('paye', 'enregistre', 'erreur')), '[]'::json);
end $$;

-- « Vérifié ✓ » : responsables seulement (manager, administrateur, propriétaire)
create or replace function public.caisse_en_ligne_verifier(p_token text, p_op text, p_id uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if coalesce(x.niveau, '') not in ('manager', 'admin', 'proprietaire') then raise exception 'Seul un responsable peut vérifier un paiement par téléphone.'; end if;
  update caisse_paiements_en_ligne set verifie_le = now(), verifie_par = x.employe_nom
    where id = p_id and owner_id = x.owner and statut in ('enregistre', 'erreur') and verifie_le is null;
  if not found then raise exception 'Paiement introuvable ou pas encore enregistré.'; end if;
end $$;

-- Pour la fermeture : ce que les clients ont payé par téléphone aujourd'hui (pour information : ni tiroir, ni terminal)
create or replace function public.caisse_en_ligne_jour(p_owner uuid, p_jour date) returns jsonb language sql stable as $$
  select jsonb_build_object('total', coalesce(sum(montant), 0), 'nb', count(*), 'a_verifier', count(*) filter (where verifie_le is null))
  from caisse_paiements_en_ligne where owner_id = p_owner and statut in ('enregistre', 'erreur') and caisse_jour(p_owner, coalesce(enregistre_le, paye_le)) = p_jour;
$$;

-- Fermeture (mêmes fonctions que caisse_v28.sql) : les comptes réglés au comptoir (espèces, carte, chèque…) sont attendus dans le tiroir et le terminal
create or replace function public.caisse_fermeture_preparer(p_token text, p_op text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; j date; derniere caisse_fermetures; o caisse_ouvertures;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'fermeture') then raise exception 'Ton profil ne permet pas de fermer la caisse.'; end if;
  j := caisse_jour(x.owner, now());
  select * into derniere from caisse_fermetures where owner_id = x.owner order by numero desc limit 1;
  o := caisse_ouverture_en_cours(x.owner);
  return json_build_object(
    'jour', j,
    'totaux', caisse_totaux(x.owner, j, j),
    'pourboires', caisse_pourboires_jour(x.owner, j),
    'comptes_regles', caisse_comptes_regles_jour(x.owner, j),
    'paiements_telephone', caisse_en_ligne_jour(x.owner, j),
    'fond_initial', coalesce(o.fond_compte, derniere.fond_laisse, 0),
    'ouverture', case when o.id is not null then json_build_object('numero', o.numero, 'cree_le', o.cree_le, 'employe_nom', o.employe_nom) end,
    'derniere', case when derniere.id is not null then json_build_object('numero', derniere.numero, 'jour', derniere.jour, 'cree_le', derniere.cree_le) end,
    'journee_deja_cloturee', caisse_jour(x.owner, now()) > caisse_jour_naturel(x.owner, now()),
    'deja_aujourdhui', (select count(*) from caisse_fermetures where owner_id = x.owner and jour = j),
    'tables_ouvertes', (select coalesce(json_agg(json_build_object('nom', coalesce(t.nom, c.libelle), 'serveur', coalesce(e.first_name, ''),
        'total', (select coalesce(sum(round(l.prix * l.quantite * (1 - l.remise / 100), 2)), 0) from caisse_lignes l where l.commande_id = c.id and l.statut = 'active'))
        order by c.ouverte_le), '[]'::json)
      from caisse_commandes c left join caisse_tables t on t.id = c.table_id left join employees e on e.id = c.employee_id
      where c.owner_id = x.owner and c.statut = 'ouverte'
        and exists (select 1 from caisse_lignes l where l.commande_id = c.id and l.statut = 'active')));
end $$;

create or replace function public.caisse_fermeture_valider(p_token text, p_op text, p_donnees jsonb) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; j date; z caisse_clotures; fin_journee boolean := coalesce((p_donnees->>'fin_de_journee')::boolean, true); tot jsonb; derniere caisse_fermetures; f caisse_fermetures; n bigint;
  billets jsonb := '{}'; k text; v numeric; especes_comptees numeric := 0;
  fond_initial numeric; sorties numeric; theo jsonb; compte jsonb; ecarts jsonb; m text; pb jsonb; cr jsonb;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'fermeture') then raise exception 'Ton profil ne permet pas de fermer la caisse.'; end if;
  j := caisse_jour(x.owner, now());
  if fin_journee and j = caisse_jour_naturel(x.owner, now()) then
    select count(*) into n from caisse_commandes c where c.owner_id = x.owner and c.statut = 'ouverte'
      and exists (select 1 from caisse_lignes l where l.commande_id = c.id and l.statut = 'active');
    if n > 0 then raise exception 'TABLES: % table(s) encore ouverte(s) avec des articles : encaisse-les avant la fin de journée (ou fais une fin de service).', n; end if;
    perform caisse_liberer_tables_vides(x.owner, x.employe_nom, x.appareil_nom);
  end if;
  tot := caisse_totaux(x.owner, j, j);
  pb := caisse_pourboires_jour(x.owner, j);
  cr := caisse_comptes_regles_jour(x.owner, j);
  select * into derniere from caisse_fermetures where owner_id = x.owner order by numero desc limit 1;
  fond_initial := round(greatest(0, coalesce((p_donnees->>'fond_initial')::numeric, (caisse_ouverture_en_cours(x.owner)).fond_compte, derniere.fond_laisse, 0)), 2);
  sorties := round(greatest(0, coalesce((p_donnees->>'sorties')::numeric, 0)), 2);
  for k, v in select key, value::numeric from jsonb_each_text(coalesce(p_donnees->'billets', '{}'::jsonb)) loop
    if k not in ('500','200','100','50','20','10','5','2','1','0.5','0.2','0.1','0.05','0.02','0.01') then raise exception 'Valeur inconnue : %', k; end if;
    if v < 0 or v <> trunc(v) then raise exception 'Nombre de % € incorrect.', k; end if;
    if v > 0 then billets := billets || jsonb_build_object(k, v); especes_comptees := especes_comptees + k::numeric * v; end if;
  end loop;
  if (p_donnees->>'especes_total') is not null and billets = '{}'::jsonb then
    especes_comptees := round(greatest(0, (p_donnees->>'especes_total')::numeric), 2);
  end if;
  theo := jsonb_build_object('especes', round(fond_initial + coalesce((tot->'reglements'->>'especes')::numeric, 0) - sorties
    - coalesce((pb->>'rendus_especes')::numeric, 0) + coalesce((cr->>'especes')::numeric, 0), 2));
  compte := jsonb_build_object('especes', round(especes_comptees, 2));
  foreach m in array array['cb', 'titre_resto', 'cheque', 'autre'] loop
    theo := theo || jsonb_build_object(m, round(coalesce((tot->'reglements'->>m)::numeric, 0)
      + case when m = 'cb' then coalesce((pb->>'cb')::numeric, 0) else 0 end + coalesce((cr->>m)::numeric, 0), 2));
    compte := compte || jsonb_build_object(m, round(coalesce((p_donnees->'compte'->>m)::numeric, (theo->>m)::numeric, 0), 2));
  end loop;
  select jsonb_object_agg(key, round((compte->>key)::numeric - value::numeric, 2)) into ecarts from jsonb_each_text(theo);
  perform caisse_compteurs_verrou(x.owner);
  select coalesce(max(numero), 0) + 1 into n from caisse_fermetures where owner_id = x.owner;
  insert into caisse_fermetures (owner_id, numero, jour, employe_nom, appareil_nom, totaux, billets, compte, theorique, ecarts,
      fond_initial, sorties, sorties_libelle, fond_laisse, remise_banque, tables_ouvertes, commentaire)
    values (x.owner, n, j, x.employe_nom, x.appareil_nom, tot || jsonb_build_object('pourboires', pb, 'comptes_regles', cr), billets, compte, theo, ecarts, fond_initial, sorties,
      left(coalesce(p_donnees->>'sorties_libelle', ''), 120),
      round(least(especes_comptees, greatest(0, coalesce((p_donnees->>'fond_laisse')::numeric, fond_initial))), 2),
      round(especes_comptees - least(especes_comptees, greatest(0, coalesce((p_donnees->>'fond_laisse')::numeric, fond_initial))), 2),
      (select count(*) from caisse_commandes c where c.owner_id = x.owner and c.statut = 'ouverte'
         and exists (select 1 from caisse_lignes l where l.commande_id = c.id and l.statut = 'active')),
      left(coalesce(p_donnees->>'commentaire', ''), 200))
    returning * into f;
  perform caisse_journaliser(x.owner, 'fermeture_caisse',
    format('Fermeture de caisse n°%s du %s : CA %s €, écart espèces %s €', f.numero, to_char(j, 'DD/MM/YYYY'), tot->>'total_ttc', ecarts->>'especes'),
    x.employe_nom, x.appareil_nom, jsonb_build_object('fermeture', f.id, 'ecarts', ecarts, 'remise_banque', f.remise_banque));
  if fin_journee then z := caisse_fin_de_journee(x.owner, j, x.employe_nom, x.appareil_nom); end if;
  return (to_jsonb(f) || jsonb_build_object('cumul', (select cumul from caisse_compteurs where owner_id = x.owner),
    'fin_de_journee', z.id is not null,
    'cloture', case when z.id is not null then jsonb_build_object('numero', z.numero, 'jour', z.debut, 'hash', z.hash, 'totaux', z.totaux) end,
    'message', case when fin_journee and z.id is null then 'La journée du ' || to_char(caisse_jour_naturel(x.owner, now()), 'DD/MM/YYYY')
      || ' est déjà clôturée : cette fermeture vaut fin de service, ses ventes iront dans la clôture de la journée suivante.' end))::json;
end $$;

-- ================================================================== 7. Droits
do $$ declare f text; begin
  foreach f in array array['caisse_encaisser_lignes(text,text,uuid,jsonb,jsonb)', 'caisse_comptes_liste(text,text,uuid)', 'caisse_compte_regler(text,text,uuid[],text)',
    'caisse_note_lien(text,text,uuid)', 'caisse_en_ligne_traiter(text,text)', 'caisse_en_ligne_liste(text,text)', 'caisse_en_ligne_verifier(text,text,uuid)',
    'caisse_fermeture_preparer(text,text)', 'caisse_fermeture_valider(text,text,jsonb)', 'note_client_voir(text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
  foreach f in array array['caisse_avoir_interne(uuid,uuid,text,text,uuid,text,text)', 'caisse_compte_json(caisse_comptes_dus)', 'caisse_comptes_regles_jour(uuid,date)',
    'caisse_en_ligne_jour(uuid,date)', 'note_paiement_preparer(text,text)', 'note_paiement_session(uuid,text)', 'note_paiement_recu(uuid,text,numeric)', 'note_paiement_abandon(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.note_paiement_preparer(text, text), public.note_paiement_session(uuid, text), public.note_paiement_recu(uuid, text, numeric),
      public.note_paiement_abandon(uuid) to service_role;
  end if;
end $$;

select 'Caisse v30 installée : paiement par téléphone et « Parti sans payer »' as resultat;
