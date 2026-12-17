-- Suite pour restaurateurs · 0003 · Caisse (reprise du modèle de la « Caisse du Bistrot »)
-- Tickets à numéro continu, chaînés (SHA-256), inaltérables ; journal des événements techniques (JET) ; clôtures.
-- OBLIGATION : depuis le 1er septembre 2026, une caisse doit être certifiée NF525 (AFNOR) ou LNE.
-- Tant que etablissements.caisse_certifiee est faux, chaque ticket porte mode = 'test' et l'appli affiche « En test ».
-- La signature électronique (clé privée de l'éditeur) est à ajouter côté serveur au moment de la certification.

select app.table_module('caisse_appareils', 'caisse', $c$ nom text not null default '', autorise boolean not null default false, autorise_le timestamptz$c$, true);

-- Commandes en cours (tables ouvertes) : modifiables tant qu'elles ne sont pas encaissées.
select app.table_module('caisse_commandes', 'caisse', $c$
  table_nom text, couverts integer not null default 1, lignes jsonb not null default '[]'::jsonb,
  salarie_id uuid references public.salaries(id), reservation_id uuid references public.reservations(id),
  client_id uuid references public.clients(id),
  statut text not null default 'ouverte' check (statut in ('ouverte','encaissee','annulee'))$c$);

create table if not exists public.caisse_tickets (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id),
  etablissement_id uuid not null references public.etablissements(id),
  numero bigint not null default 0,
  type text not null default 'vente' check (type in ('vente','avoir')),
  mode text not null default 'test' check (mode in ('test','certifie')),
  jour date not null default current_date,
  lignes jsonb not null default '[]'::jsonb,
  total_ttc numeric not null default 0, total_ht numeric not null default 0, total_tva numeric not null default 0,
  detail_tva jsonb not null default '[]'::jsonb,
  reglements jsonb not null default '[]'::jsonb,
  couverts integer, table_nom text,
  salarie_id uuid, appareil_id uuid, client_id uuid, commande_id uuid,
  ticket_origine uuid, motif text,
  hash_precedent text not null default '', hash text not null default '',
  cree_le timestamptz not null default now(),
  unique (etablissement_id, numero)
);

create table if not exists public.caisse_journal (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id),
  etablissement_id uuid not null references public.etablissements(id),
  numero bigint not null default 0,
  code text not null default '', libelle text not null default '', donnees jsonb not null default '{}'::jsonb,
  salarie_id uuid, appareil_id uuid,
  hash_precedent text not null default '', hash text not null default '',
  cree_le timestamptz not null default now(),
  unique (etablissement_id, numero)
);

create table if not exists public.caisse_clotures (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations(id),
  etablissement_id uuid not null references public.etablissements(id),
  numero bigint not null default 0,
  type text not null default 'jour' check (type in ('jour','mois','annee')),
  debut date not null default current_date, fin date not null default current_date,
  totaux jsonb not null default '{}'::jsonb,
  mode text not null default 'test',
  hash_precedent text not null default '', hash text not null default '',
  cree_le timestamptz not null default now(),
  unique (etablissement_id, numero)
);

-- Lecture seule pour les membres ayant le droit « caisse » ; écriture uniquement via les fonctions ci-dessous.
do $$ declare t text; begin
  foreach t in array array['caisse_tickets','caisse_journal','caisse_clotures'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy lire on public.%I for select to authenticated using (app.peut(etablissement_id, ''caisse'', ''lire''))', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('revoke insert, update, delete on public.%I from authenticated', t);
  end loop;
end $$;

-- Inaltérabilité : aucune modification ni suppression, même par le propriétaire de la base.
create or replace function app.inalterable() returns trigger language plpgsql as $$
begin raise exception 'donnée de caisse inaltérable (%): utiliser un avoir', tg_table_name; end $$;
create trigger t_inalterable before update or delete on public.caisse_tickets for each row execute function app.inalterable();
create trigger t_inalterable before update or delete on public.caisse_journal for each row execute function app.inalterable();
create trigger t_inalterable before update or delete on public.caisse_clotures for each row execute function app.inalterable();

-- Numérotation continue + chaînage, calculés en base (verrou par établissement).
create or replace function app.chainer() returns trigger
language plpgsql security definer set search_path = public, app as $$
declare prec record; contenu text;
begin
  perform pg_advisory_xact_lock(hashtext(tg_table_name || new.etablissement_id::text));
  select organisation_id into new.organisation_id from public.etablissements where id = new.etablissement_id;
  execute format('select numero, hash from public.%I where etablissement_id = $1 order by numero desc limit 1', tg_table_name)
    into prec using new.etablissement_id;
  new.numero := coalesce(prec.numero, 0) + 1;
  new.hash_precedent := coalesce(prec.hash, '');
  new.cree_le := now();
  contenu := new.hash_precedent || '|' || new.numero || '|' || (to_jsonb(new) - 'hash' - 'hash_precedent' - 'id')::text;
  new.hash := encode(sha256(convert_to(contenu, 'UTF8')), 'hex');
  return new;
end $$;
create trigger t_chainer before insert on public.caisse_tickets for each row execute function app.chainer();
create trigger t_chainer before insert on public.caisse_journal for each row execute function app.chainer();
create trigger t_chainer before insert on public.caisse_clotures for each row execute function app.chainer();

create or replace function app.journal_caisse(etab uuid, code text, libelle text, donnees jsonb default '{}'::jsonb) returns void
language plpgsql security definer set search_path = public, app as $$
begin
  if not app.peut(etab, 'caisse', 'modifier') then raise exception 'droit caisse requis'; end if;
  insert into public.caisse_journal(organisation_id, etablissement_id, code, libelle, donnees)
  values ((select organisation_id from public.etablissements where id = etab), etab, code, libelle, donnees);
end $$;

-- Encaissement : totaux recalculés côté serveur, ventes et événements émis pour les autres modules.
-- lignes : [{article_id, libelle, quantite, prix (TTC unitaire), tva, remise}]
create or replace function app.encaisser(etab uuid, p_lignes jsonb, p_reglements jsonb, p_table text default null,
  p_couverts integer default null, p_salarie uuid default null, p_appareil uuid default null,
  p_client uuid default null, p_commande uuid default null, p_type text default 'vente', p_origine uuid default null, p_motif text default null)
returns uuid language plpgsql security definer set search_path = public, app as $$
declare org uuid; certif boolean; tid uuid; l jsonb; ttc numeric := 0; ht numeric := 0; m numeric; taux numeric;
  dtva jsonb; jour_c date; bascule int; signe int := case when p_type = 'avoir' then -1 else 1 end;
begin
  if not app.peut(etab, 'caisse', 'modifier') then raise exception 'droit caisse requis'; end if;
  select organisation_id, caisse_certifiee, coalesce((reglages->>'heure_bascule')::int, 5) into org, certif, bascule
    from public.etablissements where id = etab;
  if p_appareil is not null and not exists(select 1 from public.caisse_appareils a where a.id = p_appareil and a.etablissement_id = etab and a.autorise) then
    raise exception 'appareil non autorisé comme caisse';
  end if;
  jour_c := (now() at time zone 'Europe/Paris' - make_interval(hours => bascule))::date;
  for l in select * from jsonb_array_elements(p_lignes) loop
    m := signe * round((l->>'quantite')::numeric * (l->>'prix')::numeric - coalesce((l->>'remise')::numeric, 0), 2);
    taux := coalesce((l->>'tva')::numeric, 10);
    ttc := ttc + m; ht := ht + round(m / (1 + taux / 100), 2);
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('taux', t, 'ttc', s, 'ht', round(s / (1 + t / 100), 2), 'tva', s - round(s / (1 + t / 100), 2))), '[]')
    into dtva from (select coalesce((x->>'tva')::numeric, 10) t,
                           sum(signe * round((x->>'quantite')::numeric * (x->>'prix')::numeric - coalesce((x->>'remise')::numeric, 0), 2)) s
                    from jsonb_array_elements(p_lignes) x group by 1) q;
  insert into public.caisse_tickets(organisation_id, etablissement_id, type, mode, jour, lignes, total_ttc, total_ht, total_tva, detail_tva,
    reglements, couverts, table_nom, salarie_id, appareil_id, client_id, commande_id, ticket_origine, motif)
  values (org, etab, p_type, case when certif then 'certifie' else 'test' end, jour_c, p_lignes, ttc, ht, ttc - ht, dtva,
    p_reglements, p_couverts, p_table, p_salarie, p_appareil, p_client, p_commande, p_origine, p_motif)
  returning id into tid;
  -- ventes (socle) : alimente Accueil, Stock, Cave, La Carte, Compta
  insert into public.ventes(organisation_id, etablissement_id, jour, article_id, libelle, quantite, montant_ttc, montant_ht, taux_tva, source, ticket_id)
  select org, etab, jour_c, nullif(x->>'article_id','')::uuid, coalesce(x->>'libelle',''), signe * (x->>'quantite')::numeric,
         signe * round((x->>'quantite')::numeric * (x->>'prix')::numeric - coalesce((x->>'remise')::numeric,0), 2),
         round(signe * round((x->>'quantite')::numeric * (x->>'prix')::numeric - coalesce((x->>'remise')::numeric,0), 2) / (1 + coalesce((x->>'tva')::numeric,10)/100), 2),
         coalesce((x->>'tva')::numeric, 10), 'caisse', tid
  from jsonb_array_elements(p_lignes) x;
  insert into public.evenements(organisation_id, etablissement_id, type, source, charge)
  values (org, etab, 'caisse.' || p_type, 'caisse', jsonb_build_object('ticket_id', tid, 'total_ttc', ttc, 'client_id', p_client, 'table', p_table, 'commande_id', p_commande));
  if p_commande is not null then
    update public.caisse_commandes set statut = 'encaissee' where id = p_commande and etablissement_id = etab;
  end if;
  return tid;
end $$;

-- Clôture journalière (ticket Z) : totaux figés, chaînés ; part vers la Compta par un événement.
create or replace function app.cloturer_jour(etab uuid, p_jour date) returns uuid
language plpgsql security definer set search_path = public, app as $$
declare org uuid; tot jsonb; cid uuid; certif boolean;
begin
  if not app.peut(etab, 'caisse', 'valider') then raise exception 'droit de clôture requis'; end if;
  if exists(select 1 from public.caisse_clotures where etablissement_id = etab and type = 'jour' and debut = p_jour) then
    raise exception 'journée déjà clôturée';
  end if;
  select organisation_id, caisse_certifiee into org, certif from public.etablissements where id = etab;
  select jsonb_build_object(
    'nb_tickets', count(*), 'total_ttc', coalesce(sum(total_ttc),0), 'total_ht', coalesce(sum(total_ht),0), 'total_tva', coalesce(sum(total_tva),0),
    'couverts', coalesce(sum(couverts),0), 'premier_ticket', min(numero), 'dernier_ticket', max(numero),
    'total_perpetuel', (select coalesce(sum(total_ttc),0) from public.caisse_tickets where etablissement_id = etab and jour <= p_jour))
  into tot from public.caisse_tickets where etablissement_id = etab and jour = p_jour;
  insert into public.caisse_clotures(organisation_id, etablissement_id, type, debut, fin, totaux, mode)
  values (org, etab, 'jour', p_jour, p_jour, tot, case when certif then 'certifie' else 'test' end) returning id into cid;
  insert into public.evenements(organisation_id, etablissement_id, type, source, charge)
  values (org, etab, 'caisse.cloture', 'caisse', jsonb_build_object('cloture_id', cid, 'jour', p_jour, 'totaux', tot));
  return cid;
end $$;

-- Vérification d'intégrité (recalcul du chaînage), comme l'export fiscal actuel.
create or replace function app.verifier_caisse(etab uuid) returns jsonb
language plpgsql security definer set search_path = public, app as $$
declare r record; prec text := ''; n bigint := 0; err jsonb := '[]'::jsonb; contenu text;
begin
  if not app.peut(etab, 'caisse', 'lire') then raise exception 'droit caisse requis'; end if;
  for r in select * from public.caisse_tickets where etablissement_id = etab order by numero loop
    n := n + 1;
    if r.numero <> n then err := err || jsonb_build_object('ticket', r.numero, 'erreur', 'trou de numérotation'); end if;
    if r.hash_precedent <> prec then err := err || jsonb_build_object('ticket', r.numero, 'erreur', 'chaînage rompu'); end if;
    contenu := r.hash_precedent || '|' || r.numero || '|' || (to_jsonb(r) - 'hash' - 'hash_precedent' - 'id')::text;
    if encode(sha256(convert_to(contenu, 'UTF8')), 'hex') <> r.hash then err := err || jsonb_build_object('ticket', r.numero, 'erreur', 'empreinte invalide'); end if;
    prec := r.hash;
  end loop;
  return jsonb_build_object('ok', jsonb_array_length(err) = 0, 'tickets', n, 'erreurs', err);
end $$;

grant execute on all functions in schema app to authenticated;
