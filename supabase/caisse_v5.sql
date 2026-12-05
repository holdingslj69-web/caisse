-- =====================================================================
-- Caisse du Bistrot — v5 (à exécuter APRÈS caisse_v4.sql, ré-exécutable)
-- Liaison avec « Les Fidèles du Bistrot » (autre projet Supabase) :
--   • scan de la carte client sur la note, fiche (points, statut, abonnement, cadeaux, anniversaire)
--   • points crédités automatiquement à l'encaissement (mêmes règles que le comptoir fidélité)
--   • café de l'abonnement servi à 0 € (créneaux, boissons et un café par jour vérifiés par l'appli fidélité)
--   • cadeaux fidélité offerts sur la note, points retirés en cas d'avoir
-- Les clés de liaison ne sont PAS dans ce fichier : le gérant les saisit dans Réglages (stockées hors de portée de l'appli).
-- Les règles fiscales (inaltérabilité, chaînage, signatures, clôtures) sont inchangées.
-- =====================================================================

do $$ begin create extension if not exists http with schema extensions; exception when others then raise notice $n$extension http absente (test local)$n$; end $$;

create table if not exists public.caisse_fidelite (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  url text not null default '',
  cle_api text not null default '',
  code text not null default '',
  actif boolean not null default true,
  maj_le timestamptz not null default now()
);
alter table public.caisse_fidelite enable row level security;
revoke all on public.caisse_fidelite from anon, authenticated;

create table if not exists public.caisse_fidelite_ops (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  commande_id uuid, ticket_id uuid,
  jeton text not null,
  type text not null check (type in ('credit', 'debit', 'cafe', 'cadeau')),
  points int not null default 0,
  statut text not null check (statut in ('ok', 'erreur')),
  message text not null default '',
  cree_le timestamptz not null default now()
);
alter table public.caisse_fidelite_ops enable row level security;
revoke all on public.caisse_fidelite_ops from anon;
grant select on public.caisse_fidelite_ops to authenticated;
drop policy if exists caisse_fidelite_ops_lecture on public.caisse_fidelite_ops;
create policy caisse_fidelite_ops_lecture on public.caisse_fidelite_ops for select to authenticated
  using (owner_id = public.mon_etablissement() and public.peut_gerer());

alter table public.caisse_commandes add column if not exists client_jeton text;
alter table public.caisse_commandes add column if not exists client_nom text;

-- ------------------------------------------------------------------ Appel de l'appli fidélité (côté serveur, clés jamais envoyées aux appareils)
create or replace function public.caisse_fidelite_appel(p_owner uuid, p_fonction text, p_corps jsonb) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare l caisse_fidelite; rep extensions.http_response; res jsonb;
begin
  select * into l from caisse_fidelite where owner_id = p_owner and actif;
  if l.owner_id is null or l.url = '' or l.cle_api = '' or l.code = '' then
    raise exception 'FIDELITE: La liaison avec l''appli fidélité n''est pas configurée (espace gérant › Réglages).'; end if;
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', '6000');
  begin
    rep := extensions.http(('POST', rtrim(l.url, '/') || '/rest/v1/rpc/' || p_fonction,
      array[extensions.http_header('apikey', l.cle_api)], 'application/json',
      (coalesce(p_corps, '{}'::jsonb) || jsonb_build_object('p_code', l.code))::text)::extensions.http_request);
  exception when others then
    raise exception 'FIDELITE: Appli fidélité injoignable (%).', sqlerrm;
  end;
  begin res := rep.content::jsonb; exception when others then res := to_jsonb(rep.content); end;
  if rep.status >= 300 then
    raise exception 'FIDELITE: %', coalesce(res->>'message', 'erreur ' || rep.status);
  end if;
  return res;
end $$;

-- Crédit des points après un ticket ; une erreur est notée mais ne bloque jamais la vente
create or replace function public.caisse_fidelite_crediter(p_owner uuid, p_commande uuid, p_ticket uuid, p_jeton text, p_montant numeric, p_ref text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare res jsonb;
begin
  res := caisse_fidelite_appel(p_owner, 'caisse_crediter', jsonb_build_object('p_qr', p_jeton, 'p_montant', p_montant, 'p_ref', p_ref));
  insert into caisse_fidelite_ops (owner_id, commande_id, ticket_id, jeton, type, points, statut, message)
  values (p_owner, p_commande, p_ticket, p_jeton, 'credit', coalesce((res->>'points')::int, 0), 'ok', '');
  return res;
exception when others then
  insert into caisse_fidelite_ops (owner_id, commande_id, ticket_id, jeton, type, points, statut, message)
  values (p_owner, p_commande, p_ticket, p_jeton, 'credit', 0, 'erreur', left(regexp_replace(sqlerrm, '^FIDELITE: ', ''), 200));
  return jsonb_build_object('ok', false, 'message', regexp_replace(sqlerrm, '^FIDELITE: ', ''));
end $$;

-- Avoir : on retire les points gagnés sur le ticket annulé
create or replace function public.caisse_fidelite_annuler(p_owner uuid, p_ticket uuid, p_numero_avoir bigint) returns void
language plpgsql security definer set search_path = public as $$
declare op caisse_fidelite_ops; res jsonb;
begin
  select * into op from caisse_fidelite_ops where owner_id = p_owner and ticket_id = p_ticket and type = 'credit' and statut = 'ok' and points > 0 limit 1;
  if op.id is null then return; end if;
  begin
    res := caisse_fidelite_appel(p_owner, 'caisse_debiter', jsonb_build_object('p_qr', op.jeton, 'p_points', op.points, 'p_ref', 'avoir n°' || p_numero_avoir));
    insert into caisse_fidelite_ops (owner_id, ticket_id, jeton, type, points, statut) values (p_owner, p_ticket, op.jeton, 'debit', -op.points, 'ok');
  exception when others then
    insert into caisse_fidelite_ops (owner_id, ticket_id, jeton, type, points, statut, message)
    values (p_owner, p_ticket, op.jeton, 'debit', -op.points, 'erreur', left(regexp_replace(sqlerrm, '^FIDELITE: ', ''), 200));
  end;
end $$;

-- ------------------------------------------------------------------ Terminal : client sur la note
create or replace function public.caisse_client_scanner(p_token text, p_op text, p_commande uuid, p_qr text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; c caisse_commandes; f jsonb; j text := lower(substring(coalesce(p_qr, '') from '([0-9a-fA-F]{32})'));
begin
  select * into x from caisse_ctx(p_token, p_op);
  select * into c from caisse_commandes where id = p_commande and owner_id = x.owner and statut = 'ouverte';
  if c.id is null then raise exception 'Commande introuvable ou déjà réglée.'; end if;
  if j is null then raise exception 'Ce QR code n''est pas une carte Les Fidèles du Bistrot.'; end if;
  f := caisse_fidelite_appel(x.owner, 'caisse_fiche', jsonb_build_object('p_qr', j));
  if not coalesce((f->>'ok')::boolean, false) then raise exception '%', coalesce(f->>'message', 'Carte inconnue.'); end if;
  update caisse_commandes set client_jeton = j, client_nom = left(trim((f->>'prenom') || ' ' || coalesce(f->>'initiale', '') || case when coalesce(f->>'initiale', '') <> '' then '.' else '' end), 40), maj_le = now()
    where id = c.id;
  return json_build_object('fiche', f, 'commande', caisse_commande_json(c.id));
end $$;

create or replace function public.caisse_client_fiche(p_token text, p_op text, p_commande uuid) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; c caisse_commandes;
begin
  select * into x from caisse_ctx(p_token, p_op);
  select * into c from caisse_commandes where id = p_commande and owner_id = x.owner and statut = 'ouverte';
  if c.client_jeton is null then raise exception 'Aucun client sur cette note.'; end if;
  return caisse_fidelite_appel(x.owner, 'caisse_fiche', jsonb_build_object('p_qr', c.client_jeton));
end $$;

create or replace function public.caisse_client_retirer(p_token text, p_op text, p_commande uuid) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  update caisse_commandes set client_jeton = null, client_nom = null, maj_le = now() where id = p_commande and owner_id = x.owner and statut = 'ouverte';
  return caisse_commande_json(p_commande);
end $$;

-- Café de l'abonnement : la ligne passe à 0 € si l'appli fidélité valide (boisson, créneau, un par jour)
create or replace function public.caisse_client_cafe(p_token text, p_op text, p_commande uuid, p_ligne uuid) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; c caisse_commandes; l caisse_lignes; boisson text; nom text; res jsonb; cible uuid;
begin
  select * into x from caisse_ctx(p_token, p_op);
  select * into c from caisse_commandes where id = p_commande and owner_id = x.owner and statut = 'ouverte';
  if c.client_jeton is null then raise exception 'Scanne d''abord la carte du client.'; end if;
  select * into l from caisse_lignes where id = p_ligne and commande_id = c.id and statut = 'active';
  if l.id is null then raise exception 'Ligne introuvable.'; end if;
  if l.remise = 100 then raise exception 'Cet article est déjà offert.'; end if;
  nom := lower(translate(l.libelle, 'éèêëàâäîïôöûüç', 'eeeeaaaiioouuc'));
  boisson := case when nom ~ '^(double|cafe creme|cappuccino)' then null
    when nom ~ '(expresso|espresso)' then 'espresso' when nom ~ 'allong' then 'allonge' when nom ~ 'noisette' then 'noisette' end;
  if boisson is null then raise exception 'Seuls l''expresso, l''allongé et le noisette sont inclus dans l''abonnement.'; end if;
  res := caisse_fidelite_appel(x.owner, 'caisse_cafe', jsonb_build_object('p_qr', c.client_jeton, 'p_boisson', boisson));
  if res #>> '{}' <> 'OK' then
    insert into caisse_fidelite_ops (owner_id, commande_id, jeton, type, statut, message) values (x.owner, c.id, c.client_jeton, 'cafe', 'erreur', left(res #>> '{}', 200));
    raise exception '%', res #>> '{}';
  end if;
  cible := caisse_detacher(l.id, 1);
  update caisse_lignes set remise = 100, note = 'Abonnement café' where id = cible;
  insert into caisse_fidelite_ops (owner_id, commande_id, jeton, type, statut) values (x.owner, c.id, c.client_jeton, 'cafe', 'ok');
  perform caisse_journaliser(x.owner, 'offert', format('Café abonnement (%s) : %s à %s € offert', c.client_nom, l.libelle, l.prix),
    x.employe_nom, x.appareil_nom, jsonb_build_object('ligne', cible, 'commande', c.id, 'motif', 'abonnement_cafe'));
  update caisse_commandes set maj_le = now() where id = c.id;
  return caisse_commande_json(c.id);
end $$;

-- Cadeau fidélité : points retirés dans l'appli fidélité, l'article choisi passe à 0 €
create or replace function public.caisse_client_cadeau(p_token text, p_op text, p_commande uuid, p_cadeau int, p_ligne uuid) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; c caisse_commandes; l caisse_lignes; res jsonb; cible uuid;
begin
  select * into x from caisse_ctx(p_token, p_op);
  select * into c from caisse_commandes where id = p_commande and owner_id = x.owner and statut = 'ouverte';
  if c.client_jeton is null then raise exception 'Scanne d''abord la carte du client.'; end if;
  select * into l from caisse_lignes where id = p_ligne and commande_id = c.id and statut = 'active';
  if l.id is null then raise exception 'Choisis l''article offert sur la note.'; end if;
  if l.remise = 100 then raise exception 'Cet article est déjà offert.'; end if;
  res := caisse_fidelite_appel(x.owner, 'caisse_cadeau', jsonb_build_object('p_qr', c.client_jeton, 'p_cadeau', p_cadeau));
  if res #>> '{}' <> 'OK' then raise exception '%', res #>> '{}'; end if;
  cible := caisse_detacher(l.id, 1);
  update caisse_lignes set remise = 100, note = 'Cadeau fidélité' where id = cible;
  insert into caisse_fidelite_ops (owner_id, commande_id, jeton, type, statut) values (x.owner, c.id, c.client_jeton, 'cadeau', 'ok');
  perform caisse_journaliser(x.owner, 'offert', format('Cadeau fidélité (%s) : %s à %s € offert', c.client_nom, l.libelle, l.prix),
    x.employe_nom, x.appareil_nom, jsonb_build_object('ligne', cible, 'commande', c.id, 'motif', 'cadeau_fidelite', 'cadeau', p_cadeau));
  update caisse_commandes set maj_le = now() where id = c.id;
  return caisse_commande_json(c.id);
end $$;

-- ------------------------------------------------------------------ Espace gérant : réglage et test de la liaison
create or replace function public.caisse_fidelite_configurer(p_url text, p_cle_api text, p_code text) returns json
language plpgsql security definer set search_path = public as $$
declare proprio uuid := public.mon_etablissement();
begin
  if proprio is null or not public.est_admin() then raise exception 'Accès refusé.'; end if;
  if coalesce(trim(p_url), '') !~ '^https://[a-z0-9-]+\.supabase\.co/?$' then raise exception 'Adresse attendue : https://xxxx.supabase.co'; end if;
  insert into caisse_fidelite (owner_id, url, cle_api, code) values (proprio, trim(p_url), coalesce(trim(p_cle_api), ''), coalesce(trim(p_code), ''))
  on conflict (owner_id) do update set url = excluded.url,
    cle_api = case when excluded.cle_api <> '' then excluded.cle_api else caisse_fidelite.cle_api end,
    code = case when excluded.code <> '' then excluded.code else caisse_fidelite.code end,
    actif = true, maj_le = now();
  perform caisse_journaliser(proprio, 'liaison_fidelite', 'Liaison avec l''appli fidélité configurée', '', 'Espace gérant');
  return caisse_fidelite_etat();
end $$;

create or replace function public.caisse_fidelite_etat() returns json
language plpgsql security definer set search_path = public as $$
declare proprio uuid := public.mon_etablissement(); l caisse_fidelite;
begin
  if proprio is null or not public.peut_gerer() then raise exception 'Accès refusé.'; end if;
  select * into l from caisse_fidelite where owner_id = proprio;
  return json_build_object('url', coalesce(l.url, ''), 'cle_api', l.cle_api is not null and l.cle_api <> '', 'code', l.code is not null and l.code <> '',
    'actif', coalesce(l.actif, false),
    'erreurs_7j', (select count(*) from caisse_fidelite_ops where owner_id = proprio and statut = 'erreur' and cree_le > now() - interval '7 days'));
end $$;

create or replace function public.caisse_fidelite_tester() returns json
language plpgsql security definer set search_path = public as $$
declare proprio uuid := public.mon_etablissement();
begin
  if proprio is null or not public.est_admin() then raise exception 'Accès refusé.'; end if;
  return caisse_fidelite_appel(proprio, 'caisse_ping', '{}'::jsonb);
exception when others then
  return json_build_object('ok', false, 'message', regexp_replace(sqlerrm, '^FIDELITE: ', ''));
end $$;

-- ------------------------------------------------------------------ Fonctions de la v2/v3/v1 complétées
create or replace function public.caisse_commande_json(p_commande uuid) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object('id', c.id, 'table_id', c.table_id, 'table', coalesce(tb.nom, ''), 'libelle', c.libelle, 'couverts', c.couverts,
    'ouverte_le', c.ouverte_le, 'maj_le', c.maj_le, 'addition_le', c.addition_le, 'regle', c.regle,
    'client', c.client_nom, 'client_lie', c.client_jeton is not null,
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

create or replace function public.caisse_encaisser_lignes(p_token text, p_op text, p_commande uuid, p_reglements jsonb, p_lignes jsonb)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare x record; c caisse_commandes; sel jsonb; ids uuid[] := '{}'; lignes jsonb; total numeric; paye numeric; especes numeric; rendu numeric := 0;
  regs jsonb; t caisse_tickets; lid uuid; reste int; fid jsonb;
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
  -- Fidélité : points crédités dans l'appli fidélité (une panne de liaison ne bloque jamais l'encaissement)
  if c.client_jeton is not null and total > 0 then
    fid := caisse_fidelite_crediter(x.owner, c.id, t.id, c.client_jeton, total, 'ticket n°' || t.numero);
  end if;
  return json_build_object('ticket', caisse_ticket_json(t), 'reste', reste, 'commande', case when reste > 0 then caisse_commande_json(c.id) end,
    'fidelite', fid);
end $$;

create or replace function public.caisse_avoir_interne(p_owner uuid, p_ticket uuid, p_motif text, p_mode text,
  p_employee uuid, p_employe text, p_appareil text) returns public.caisse_tickets
language plpgsql security definer set search_path = public, extensions as $$
declare o caisse_tickets; lignes jsonb; t caisse_tickets;
begin
  if coalesce(trim(p_motif), '') = '' then raise exception 'Indique le motif de l''annulation.'; end if;
  if p_mode not in ('especes', 'cb', 'titre_resto', 'cheque', 'autre') then raise exception 'Moyen de remboursement inconnu.'; end if;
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
  return t;
end $$;

-- ------------------------------------------------------------------ Qui peut appeler quoi
do $$ declare f text; begin
  foreach f in array array['caisse_fidelite_appel(uuid,text,jsonb)', 'caisse_fidelite_crediter(uuid,uuid,uuid,text,numeric,text)',
    'caisse_fidelite_annuler(uuid,uuid,bigint)', 'caisse_commande_json(uuid)', 'caisse_avoir_interne(uuid,uuid,text,text,uuid,text,text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['caisse_client_scanner(text,text,uuid,text)', 'caisse_client_fiche(text,text,uuid)', 'caisse_client_retirer(text,text,uuid)',
    'caisse_client_cafe(text,text,uuid,uuid)', 'caisse_client_cadeau(text,text,uuid,int,uuid)', 'caisse_encaisser_lignes(text,text,uuid,jsonb,jsonb)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
  foreach f in array array['caisse_fidelite_configurer(text,text,text)', 'caisse_fidelite_etat()', 'caisse_fidelite_tester()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
