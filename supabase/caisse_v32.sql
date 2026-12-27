-- =====================================================================
-- Caisse du Bistrot — v32 : corrections issues de l'année d'activité simulée (à exécuter APRÈS caisse_v31.sql, ré-exécutable)
--   1. Vitesse : clôtures automatiques et service ouvert sans relire tout l'historique ; clôtures du mois faites la nuit.
--   2. Fermeture : le tiroir est comparé aux ventes DEPUIS la dernière ouverture (plus de faux manque le soir après une
--      fermeture du midi) ; service qui dépasse 5 h du matin ; fermeture oubliée rattrapée le lendemain.
--   3. Envois répétés sans danger (coupure internet) : articles, notes et encaissements portent une clé unique.
--   4. Paiement commencé gardé sur la note (coupure de courant entre le terminal de carte et « Valider »).
--   5. Avoirs : remboursement par les moyens d'origine, avoir d'une partie du ticket, jamais d'espèces pour un impayé.
--   6. Droits « encaisser » et « transférer » vérifiés par la base ; montants impossibles refusés ; divisions au centime.
--   7. Points fidélité : hors de l'encaissement, et rattrapés tout seuls après une panne.
--   8. Dossier de contrôle fiscal et vérification d'intégrité par morceaux (plus de coupure sur une grosse année).
-- Aucune donnée fiscale déjà enregistrée n'est modifiée.
-- =====================================================================

-- ------------------------------------------------------------------ 1. Colonnes, index et tables

create index if not exists caisse_tickets_origine on public.caisse_tickets (ticket_origine) where ticket_origine is not null;
create index if not exists caisse_lignes_ticket on public.caisse_lignes (ticket_id);

alter table public.caisse_lignes add column if not exists cle uuid;
create unique index if not exists caisse_lignes_cle on public.caisse_lignes (owner_id, cle) where cle is not null;
alter table public.caisse_commandes add column if not exists cle uuid;
create unique index if not exists caisse_commandes_cle on public.caisse_commandes (owner_id, cle) where cle is not null;
alter table public.caisse_commandes add column if not exists paiement jsonb;      -- paiement commencé, pas encore validé (hors données fiscales)
alter table public.caisse_sessions add column if not exists debut timestamptz not null default now();

-- Réponse d'un encaissement, gardée 3 jours : le même envoi répété après une coupure rend le même ticket, jamais un second
create table if not exists public.caisse_encaissements (
  owner_id uuid not null references auth.users(id) on delete cascade,
  cle uuid not null,
  commande_id uuid,
  ticket_id uuid,
  reponse jsonb,
  cree_le timestamptz not null default now(),
  primary key (owner_id, cle));
-- Vérifications d'intégrité faites la nuit par la base (sans limite de temps)
create table if not exists public.caisse_verifications (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  le timestamptz not null default now(),
  resultat jsonb not null);
create table if not exists public.caisse_essais_appairage (le timestamptz not null default now());
do $$ declare t text; begin
  foreach t in array array['caisse_encaissements', 'caisse_verifications', 'caisse_essais_appairage'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
end $$;

alter table public.caisse_fidelite_ops add column if not exists montant numeric(12,2);
alter table public.caisse_fidelite_ops add column if not exists ref text;
alter table public.caisse_fidelite_ops add column if not exists essais int not null default 0;
alter table public.caisse_fidelite_ops drop constraint if exists caisse_fidelite_ops_statut_check;
alter table public.caisse_fidelite_ops add constraint caisse_fidelite_ops_statut_check check (statut in ('ok', 'erreur', 'a_faire', 'annule'));
create index if not exists caisse_fidelite_ops_a_faire on public.caisse_fidelite_ops (cree_le) where type = 'credit' and statut in ('a_faire', 'erreur');
create index if not exists caisse_fidelite_ops_ticket on public.caisse_fidelite_ops (ticket_id);
create index if not exists caisse_pourboires_ticket on public.caisse_pourboires (ticket_id);

-- Un prix doit être un vrai nombre
alter table public.caisse_articles drop constraint if exists caisse_articles_prix_normal;
alter table public.caisse_articles add constraint caisse_articles_prix_normal check (prix < 100000) not valid;

-- ------------------------------------------------------------------ 2. Journée d'exploitation, service en cours, clôtures automatiques

-- Un service commencé la veille et encore actif après l'heure de bascule (5 h) reste sur sa journée jusqu'à la fermeture, au plus tard 2 h après.
create or replace function public.caisse_jour(p_owner uuid, p_ts timestamptz) returns date
language plpgsql stable security definer set search_path = public as $$
declare d date := caisse_jour_naturel(p_owner, p_ts); o caisse_ouvertures;
begin
  if p_ts > now() - interval '12 hours' then
    select * into o from caisse_ouvertures where owner_id = p_owner order by numero desc limit 1;
    if o.id is not null and o.jour = d - 1 and caisse_jour_naturel(p_owner, p_ts - interval '2 hours') < d   -- jamais plus de 2 h après la bascule (7 h) : le café du matin est sur le nouveau jour
       and not exists (select 1 from caisse_fermetures f where f.owner_id = p_owner and f.cree_le >= o.cree_le)
       and not exists (select 1 from caisse_clotures z where z.owner_id = p_owner and z.type = 'jour' and z.debut = o.jour)
       and (exists (select 1 from caisse_tickets t where t.owner_id = p_owner and t.jour = o.jour and t.cree_le > p_ts - interval '3 hours')
         or exists (select 1 from caisse_commandes c where c.owner_id = p_owner and c.statut = 'ouverte' and c.maj_le > p_ts - interval '3 hours')) then
      return o.jour;
    end if;
  end if;
  return d + case when exists (select 1 from caisse_clotures z where z.owner_id = p_owner and z.type = 'jour' and z.debut = d) then 1 else 0 end;
end $$;

create or replace function public.caisse_ouverture_en_cours(p_owner uuid) returns caisse_ouvertures
language sql stable security definer set search_path = public as $$
  select o.* from (select * from caisse_ouvertures where owner_id = p_owner order by numero desc limit 1) o
   where o.jour = caisse_jour(p_owner, now())
     and not exists (select 1 from caisse_fermetures f where f.owner_id = p_owner and f.cree_le >= o.cree_le);
$$;

-- Dernière ouverture jamais suivie d'une fermeture, quel que soit le jour (service en cours, ou fermeture oubliée)
create or replace function public.caisse_ouverture_non_fermee(p_owner uuid) returns caisse_ouvertures
language sql stable security definer set search_path = public as $$
  select o.* from (select * from caisse_ouvertures where owner_id = p_owner order by numero desc limit 1) o
   where not exists (select 1 from caisse_fermetures f where f.owner_id = p_owner and f.cree_le >= o.cree_le);
$$;

create or replace function public.caisse_clotures_auto(p_owner uuid, p_jour date) returns integer
language plpgsql security definer set search_path = public as $$
declare d date; n int := 0; a_faire date[] := '{}';
begin
  -- Les journées de vente sont remontées depuis la dernière ; on s'arrête à la première déjà clôturée
  select jour into d from caisse_tickets where owner_id = p_owner and jour < p_jour order by jour desc limit 1;
  while d is not null and not exists (select 1 from caisse_clotures where owner_id = p_owner and type = 'jour' and debut = d) loop
    a_faire := d || a_faire;
    d := (select max(jour) from caisse_tickets where owner_id = p_owner and jour < d);
  end loop;
  foreach d in array a_faire loop
    perform caisse_creer_cloture(p_owner, 'jour', d, d); n := n + 1;
  end loop;
  -- Mois et exercices terminés : lus dans les clôtures journalières (une ligne par jour), pas dans tous les tickets
  for d in select distinct date_trunc('month', debut)::date from caisse_clotures j where owner_id = p_owner and type = 'jour'
      and (date_trunc('month', debut) + interval '1 month')::date <= p_jour
      and not exists (select 1 from caisse_clotures z where z.owner_id = p_owner and z.type = 'mois' and z.debut = date_trunc('month', j.debut)::date) order by 1 loop
    perform caisse_creer_cloture(p_owner, 'mois', d, (d + interval '1 month' - interval '1 day')::date); n := n + 1;
  end loop;
  for d in select distinct caisse_debut_exercice(p_owner, debut) from caisse_clotures m where owner_id = p_owner and type = 'mois'
      and (caisse_debut_exercice(p_owner, debut) + interval '1 year')::date <= p_jour
      and not exists (select 1 from caisse_clotures z where z.owner_id = p_owner and z.type = 'annee' and z.debut = caisse_debut_exercice(p_owner, m.debut)) order by 1 loop
    perform caisse_creer_cloture(p_owner, 'annee', d, (d + interval '1 year' - interval '1 day')::date); n := n + 1;
  end loop;
  return n;
end $$;

-- Archive : seuls les événements proches de la période sont relus (même contenu qu'avant)

CREATE OR REPLACE FUNCTION public.caisse_contenu_archive(p_owner uuid, p_type text, p_debut date, p_fin date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare r jsonb;
begin
  r := jsonb_build_object(
    'logiciel', 'Caisse du Bistrot', 'version', '16', 'environnement', coalesce(caisse_env(), 'production'),
    'type', p_type, 'periode', jsonb_build_object('debut', p_debut, 'fin', p_fin), 'genere_le', caisse_horodatage(clock_timestamp()),
    'etablissement', (select to_jsonb(p) - 'owner_id' - 'imprimantes' from caisse_parametres p where owner_id = p_owner),
    'clotures', (select coalesce(jsonb_agg(to_jsonb(z) - 'owner_id' order by numero), '[]'::jsonb) from caisse_clotures z
      where owner_id = p_owner and debut >= p_debut and fin <= p_fin));
  if p_type = 'annee' then
    -- archive annuelle : récapitulatif signé des archives mensuelles (qui contiennent le détail)
    r := r || jsonb_build_object('archives_mensuelles', (select coalesce(jsonb_agg(jsonb_build_object('numero', numero, 'debut', debut, 'fin', fin,
        'empreinte', empreinte, 'hash', hash, 'signature', signature) order by debut), '[]'::jsonb)
      from caisse_archives where owner_id = p_owner and type = 'mois' and debut >= p_debut and fin <= p_fin));
  else
    r := r || jsonb_build_object(
      'tickets', (select coalesce(jsonb_agg(to_jsonb(t) - 'owner_id' order by numero), '[]'::jsonb) from caisse_tickets t
        where owner_id = p_owner and jour between p_debut and p_fin),
      'journal', (select coalesce(jsonb_agg(to_jsonb(j) - 'owner_id' order by numero), '[]'::jsonb) from caisse_journal j
        where owner_id = p_owner and cree_le between ((p_debut - 2)::timestamp at time zone 'Europe/Paris') and ((p_fin + 3)::timestamp at time zone 'Europe/Paris')
          and caisse_jour(p_owner, cree_le) between p_debut and p_fin),
      'fermetures', case when to_regclass('public.caisse_fermetures') is null then '[]'::jsonb else
        (select coalesce(jsonb_agg(to_jsonb(f) - 'owner_id' order by numero), '[]'::jsonb) from caisse_fermetures f where owner_id = p_owner and jour between p_debut and p_fin) end,
      'ouvertures', case when to_regclass('public.caisse_ouvertures') is null then '[]'::jsonb else
        (select coalesce(jsonb_agg(to_jsonb(o) - 'owner_id' order by numero), '[]'::jsonb) from caisse_ouvertures o where owner_id = p_owner and jour between p_debut and p_fin) end);
  end if;
  return r || jsonb_build_object('chaines', jsonb_build_object(
    'dernier_ticket', (select jsonb_build_object('numero', numero, 'hash', hash) from caisse_tickets where owner_id = p_owner and jour <= p_fin order by numero desc limit 1),
    'derniere_cloture', (select jsonb_build_object('numero', numero, 'hash', hash) from caisse_clotures where owner_id = p_owner and fin <= p_fin order by numero desc limit 1),
    'grand_total', (select jsonb_build_object('cumul', cumul, 'cumul_abs', cumul_abs) from caisse_tickets where owner_id = p_owner and jour <= p_fin order by numero desc limit 1)));
end $function$;

CREATE OR REPLACE FUNCTION public.caisse_creer_ticket(p_owner uuid, p_type text, p_lignes jsonb, p_reglements jsonb, p_rendu numeric, p_employee uuid, p_employe text, p_appareil text, p_commande uuid, p_table text, p_couverts integer, p_origine uuid DEFAULT NULL::uuid, p_motif text DEFAULT ''::text)
 RETURNS caisse_tickets
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare c caisse_compteurs; t caisse_tickets; maintenant timestamptz;
begin
  perform caisse_compteurs_verrou(p_owner);
  maintenant := clock_timestamp();   -- heure prise une fois son tour venu : l'ordre des heures suit l'ordre des numéros
  perform caisse_clotures_auto(p_owner, caisse_jour(p_owner, maintenant));
  c := caisse_compteurs_verrou(p_owner);
  t.id := gen_random_uuid(); t.owner_id := p_owner; t.numero := c.ticket_num + 1; t.type := p_type;
  t.cree_le := maintenant; t.jour := caisse_jour(p_owner, maintenant);
  t.appareil_nom := coalesce(p_appareil, ''); t.employee_id := p_employee; t.employe_nom := coalesce(p_employe, '');
  t.commande_id := p_commande; t.table_nom := coalesce(p_table, ''); t.couverts := coalesce(p_couverts, 0);
  select coalesce(jsonb_agg(l || jsonb_build_object(
      'prix_unitaire_ttc', coalesce((l->>'prix')::numeric, 0),
      'montant_ttc', (l->>'montant')::numeric,
      'montant_ht', round((l->>'montant')::numeric / (1 + coalesce((l->>'tva')::numeric, 0) / 100), 2),
      'taux_tva', coalesce((l->>'tva')::numeric, 0)) order by n), '[]'::jsonb)
    into t.lignes from jsonb_array_elements(p_lignes) with ordinality x(l, n);
  select coalesce(sum((l->>'montant')::numeric), 0) into t.total_ttc from jsonb_array_elements(t.lignes) l;
  select coalesce(jsonb_agg(jsonb_build_object('taux', taux, 'ttc', ttc, 'ht', round(ttc / (1 + taux / 100), 2),
           'tva', ttc - round(ttc / (1 + taux / 100), 2)) order by taux), '[]'::jsonb)
    into t.detail_tva
    from (select (l->>'tva')::numeric taux, sum((l->>'montant')::numeric) ttc from jsonb_array_elements(t.lignes) l group by 1) x;
  select coalesce(sum((d->>'ht')::numeric), 0), coalesce(sum((d->>'tva')::numeric), 0) into t.total_ht, t.total_tva
    from jsonb_array_elements(t.detail_tva) d;
  t.reglements := p_reglements; t.rendu := coalesce(p_rendu, 0);
  t.ticket_origine := p_origine; t.motif := coalesce(p_motif, '');
  t.cumul := c.cumul + t.total_ttc; t.cumul_abs := c.cumul_abs + abs(t.total_ttc);
  t.hash_precedent := c.ticket_hash;
  t.hash := caisse_sha(caisse_texte_ticket(t));
  t.signature := caisse_signer(p_owner, t.hash);
  insert into caisse_tickets select t.*;
  update caisse_compteurs set ticket_num = t.numero, ticket_hash = t.hash, cumul = t.cumul, cumul_abs = t.cumul_abs where owner_id = p_owner;
  return t;
end $function$;

create or replace function public.caisse_fin_de_journee(p_owner uuid, p_jour date, p_employe text, p_appareil text) returns caisse_clotures
language plpgsql security definer set search_path = public, extensions as $$
declare z caisse_clotures;
begin
  if p_jour > caisse_jour_naturel(p_owner, now())
     or exists (select 1 from caisse_clotures where owner_id = p_owner and type = 'jour' and debut = p_jour) then return z; end if;   -- journée déjà close
  perform caisse_clotures_auto(p_owner, p_jour);        -- les journées d'avant d'abord : l'ordre des clôtures suit le calendrier
  perform caisse_creer_cloture(p_owner, 'jour', p_jour, p_jour);
  select * into z from caisse_clotures where owner_id = p_owner and type = 'jour' and debut = p_jour;
  perform caisse_journaliser(p_owner, 'fin_de_journee', format('Fin de journée du %s : clôture Z n°%s, %s € TTC',
    to_char(p_jour, 'DD/MM/YYYY'), z.numero, z.totaux->>'total_ttc'), p_employe, p_appareil, jsonb_build_object('cloture', z.id));
  return z;
end $$;

-- L'heure de fin de journée ne change pas pendant un service
create or replace function public.caisse_bascule_en_service() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.heure_bascule is distinct from old.heure_bascule and caisse_service_ouvert(new.owner_id) then
    raise exception 'La caisse est ouverte : ferme-la avant de changer l''heure de fin de journée.'; end if;
  return new;
end $$;
drop trigger if exists caisse_parametres_bascule on public.caisse_parametres;
create trigger caisse_parametres_bascule before update on public.caisse_parametres for each row execute function public.caisse_bascule_en_service();

-- ------------------------------------------------------------------ 3. Ouverture et fermeture : ce qui doit être dans le tiroir

-- Encaissements d'un service (depuis une heure donnée) : espèces nettes du rendu, avoirs déduits, pourboires et comptes réglés
create or replace function public.caisse_service_totaux(p_owner uuid, p_depuis timestamptz) returns jsonb
language sql stable security definer set search_path = public as $$
  with t as (select * from caisse_tickets where owner_id = p_owner and jour >= (coalesce(p_depuis, '2000-01-01'::timestamptz) at time zone 'Europe/Paris')::date - 1
               and cree_le > coalesce(p_depuis, '2000-01-01'::timestamptz)),
  r as (select x->>'mode' as mode, (x->>'montant')::numeric as montant, coalesce((x->>'trop_percu')::numeric, 0) as trop from t, jsonb_array_elements(t.reglements) x),
  m as (select mode, sum(montant) - case when mode = 'especes' then (select coalesce(sum(rendu), 0) from t) else 0 end as s from r group by mode)
  select jsonb_build_object(
    'depuis', p_depuis, 'nb_tickets', (select count(*) from t), 'total_ttc', (select coalesce(sum(total_ttc), 0) from t),
    'reglements', (select coalesce(jsonb_object_agg(mode, s), '{}'::jsonb) from m),
    'titres_trop_percu', (select coalesce(sum(trop), 0) from r),
    'pourboires', (select jsonb_build_object('cb', coalesce(sum(p.montant), 0), 'rendus_especes', coalesce(sum(p.montant) filter (where p.rendu_especes), 0))
      from caisse_pourboires p join t on t.id = p.ticket_id where p.owner_id = p_owner),
    'comptes_regles', (select coalesce(jsonb_object_agg(q.regle_mode, q.s), '{}'::jsonb) from (select regle_mode, sum(montant) s from caisse_comptes_dus
      where owner_id = p_owner and statut = 'regle' and regle_mode <> 'en_ligne' and regle_le > coalesce(p_depuis, '2000-01-01'::timestamptz) group by regle_mode) q));
$$;

-- Montant attendu d'un moyen de paiement pour ce service (le fond de caisse s'ajoute à part pour les espèces)
create or replace function public.caisse_service_attendu(p_s jsonb, p_mode text) returns numeric
language sql immutable as $$
  select round(coalesce((p_s->'reglements'->>p_mode)::numeric, 0) + coalesce((p_s->'comptes_regles'->>p_mode)::numeric, 0)
    + case p_mode when 'especes' then -coalesce((p_s->'pourboires'->>'rendus_especes')::numeric, 0)
                  when 'cb' then coalesce((p_s->'pourboires'->>'cb')::numeric, 0)
                  when 'titre_resto' then coalesce((p_s->>'titres_trop_percu')::numeric, 0) else 0 end, 2);
$$;

-- Fond attendu à l'ouverture : fond laissé, corrigé des espèces bougées depuis (avoir caisse fermée) ; fermeture oubliée : tout le tiroir
create or replace function public.caisse_fond_attendu(p_owner uuid) returns numeric
language plpgsql stable security definer set search_path = public as $$
declare o caisse_ouvertures := caisse_ouverture_non_fermee(p_owner); f caisse_fermetures;
begin
  if o.id is not null then return greatest(0, o.fond_compte + caisse_service_attendu(caisse_service_totaux(p_owner, o.cree_le), 'especes')); end if;
  select * into f from caisse_fermetures where owner_id = p_owner order by numero desc limit 1;
  if f.id is null then return null; end if;
  return greatest(0, f.fond_laisse + caisse_service_attendu(caisse_service_totaux(p_owner, f.cree_le), 'especes'));
end $$;

-- Tables vides libérées une par une, en revérifiant chacune (un article peut arriver au même instant)
create or replace function public.caisse_liberer_tables_vides(p_owner uuid, p_employe text, p_appareil text) returns integer
language plpgsql security definer set search_path = public, extensions as $$
declare n int := 0; noms text[] := '{}'; c record;
begin
  for c in select id from caisse_commandes where owner_id = p_owner and statut = 'ouverte'
      and not exists (select 1 from caisse_lignes l where l.commande_id = caisse_commandes.id and l.statut = 'active') for update loop
    if exists (select 1 from caisse_lignes l where l.commande_id = c.id and l.statut = 'active') then continue; end if;
    update caisse_commandes k set statut = 'abandonnee', fermee_le = now() where k.id = c.id and k.statut = 'ouverte';
    n := n + 1;
    noms := noms || (select coalesce(t.nom, nullif(k.libelle, ''), 'comptoir') from caisse_commandes k left join caisse_tables t on t.id = k.table_id where k.id = c.id);
  end loop;
  if n > 0 then
    perform caisse_journaliser(p_owner, 'tables_liberees', format('Fin de journée : %s table(s) vide(s) libérée(s) (%s)', n, array_to_string(noms, ', ')),
      p_employe, p_appareil, '{}'::jsonb);
  end if;
  return n;
end $$;

CREATE OR REPLACE FUNCTION public.caisse_fermeture_preparer(p_token text, p_op text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare x record; j date; derniere caisse_fermetures; o caisse_ouvertures; s jsonb; naturel date;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'fermeture') then raise exception 'Ton profil ne permet pas de fermer la caisse.'; end if;
  o := caisse_ouverture_non_fermee(x.owner);
  naturel := caisse_jour_naturel(x.owner, now());
  j := coalesce(o.jour, caisse_jour(x.owner, now()));   -- la fermeture porte sur la journée du service ouvert, même après minuit ou le lendemain
  select * into derniere from caisse_fermetures where owner_id = x.owner order by numero desc limit 1;
  s := caisse_service_totaux(x.owner, coalesce(o.cree_le, derniere.cree_le));
  return json_build_object(
    'jour', j,
    'totaux', caisse_totaux(x.owner, j, j),
    'service', s,
    'attendu', (select jsonb_object_agg(m, caisse_service_attendu(s, m)) from unnest(array['especes', 'cb', 'titre_resto', 'cheque', 'autre']) m),
    'compte_avant', (select coalesce(jsonb_object_agg(m, (select coalesce(sum((f.compte->>m)::numeric), 0) from caisse_fermetures f where f.owner_id = x.owner and f.jour = j)), '{}'::jsonb)
      from unnest(array['cb', 'titre_resto', 'cheque', 'autre']) m),
    'en_retard', o.id is not null and o.jour < naturel and o.jour <> caisse_jour(x.owner, now()),
    'pourboires', s->'pourboires',
    'comptes_regles', s->'comptes_regles',
    'paiements_telephone', caisse_en_ligne_jour(x.owner, j),
    'fond_initial', coalesce(o.fond_compte, derniere.fond_laisse, 0),
    'ouverture', case when o.id is not null then json_build_object('numero', o.numero, 'cree_le', o.cree_le, 'employe_nom', o.employe_nom) end,
    'derniere', case when derniere.id is not null then json_build_object('numero', derniere.numero, 'jour', derniere.jour, 'cree_le', derniere.cree_le) end,
    'journee_deja_cloturee', j > naturel or exists (select 1 from caisse_clotures where owner_id = x.owner and type = 'jour' and debut = j),
    'deja_aujourdhui', (select count(*) from caisse_fermetures where owner_id = x.owner and jour = j),
    'tables_ouvertes', (select coalesce(json_agg(json_build_object('nom', coalesce(t.nom, c.libelle), 'serveur', coalesce(e.first_name, ''),
        'total', (select coalesce(sum(round(l.prix * l.quantite * (1 - l.remise / 100), 2)), 0) from caisse_lignes l where l.commande_id = c.id and l.statut = 'active'))
        order by c.ouverte_le), '[]'::json)
      from caisse_commandes c left join caisse_tables t on t.id = c.table_id left join employees e on e.id = c.employee_id
      where c.owner_id = x.owner and c.statut = 'ouverte'
        and exists (select 1 from caisse_lignes l where l.commande_id = c.id and l.statut = 'active')));
end $function$;

CREATE OR REPLACE FUNCTION public.caisse_fermeture_valider(p_token text, p_op text, p_donnees jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare x record; j date; z caisse_clotures; fin_journee boolean := coalesce((p_donnees->>'fin_de_journee')::boolean, true); tot jsonb; derniere caisse_fermetures; f caisse_fermetures; n bigint;
  billets jsonb := '{}'; k text; v numeric; especes_comptees numeric := 0;
  fond_initial numeric; sorties numeric; theo jsonb; compte jsonb; ecarts jsonb; m text; pb jsonb; cr jsonb; s jsonb; o caisse_ouvertures; saisi numeric; depuis_matin boolean := coalesce(p_donnees->>'montants', '') = 'journee';
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'fermeture') then raise exception 'Ton profil ne permet pas de fermer la caisse.'; end if;
  if exists (select 1 from jsonb_each_text((p_donnees - 'billets' - 'compte') || coalesce(p_donnees->'billets', '{}'::jsonb) || coalesce(p_donnees->'compte', '{}'::jsonb)) k2
      where lower(trim(k2.value)) in ('nan', 'infinity', '-infinity')) then raise exception 'Un montant saisi n''est pas un nombre.'; end if;
  perform caisse_compteurs_verrou(x.owner);   -- aucune vente ne peut se glisser entre le calcul et l'enregistrement
  o := caisse_ouverture_non_fermee(x.owner);
  j := coalesce(o.jour, caisse_jour(x.owner, now()));
  if fin_journee and j <= caisse_jour_naturel(x.owner, now()) then
    select count(*) into n from caisse_commandes c where c.owner_id = x.owner and c.statut = 'ouverte'
      and exists (select 1 from caisse_lignes l where l.commande_id = c.id and l.statut = 'active');
    if n > 0 then raise exception 'TABLES: % table(s) encore ouverte(s) avec des articles : encaisse-les avant la fin de journée (ou fais une fin de service).', n; end if;
    perform caisse_liberer_tables_vides(x.owner, x.employe_nom, x.appareil_nom);
  end if;
  tot := caisse_totaux(x.owner, j, j);
  select * into derniere from caisse_fermetures where owner_id = x.owner order by numero desc limit 1;
  s := caisse_service_totaux(x.owner, coalesce(o.cree_le, derniere.cree_le));
  pb := caisse_pourboires_jour(x.owner, j);
  cr := caisse_comptes_regles_jour(x.owner, j);
  fond_initial := round(greatest(0, coalesce((p_donnees->>'fond_initial')::numeric, o.fond_compte, derniere.fond_laisse, 0)), 2);
  sorties := round(greatest(0, coalesce((p_donnees->>'sorties')::numeric, 0)), 2);
  for k, v in select key, value::numeric from jsonb_each_text(coalesce(p_donnees->'billets', '{}'::jsonb)) loop
    if k not in ('500','200','100','50','20','10','5','2','1','0.5','0.2','0.1','0.05','0.02','0.01') then raise exception 'Valeur inconnue : %', k; end if;
    if v < 0 or v <> trunc(v) then raise exception 'Nombre de % € incorrect.', k; end if;
    if v > 0 then billets := billets || jsonb_build_object(k, v); especes_comptees := especes_comptees + k::numeric * v; end if;
  end loop;
  if (p_donnees->>'especes_total') is not null and billets = '{}'::jsonb then
    especes_comptees := round(greatest(0, (p_donnees->>'especes_total')::numeric), 2);
  end if;
  theo := jsonb_build_object('especes', round(fond_initial - sorties + caisse_service_attendu(s, 'especes'), 2));
  compte := jsonb_build_object('especes', round(especes_comptees, 2));
  foreach m in array array['cb', 'titre_resto', 'cheque', 'autre'] loop
    theo := theo || jsonb_build_object(m, caisse_service_attendu(s, m));
    saisi := (p_donnees->'compte'->>m)::numeric;
    -- Montant lu pour toute la journée (ticket du terminal) : on retire ce qui a déjà été compté aux fermetures d'avant
    if saisi is not null and depuis_matin then
      saisi := saisi - (select coalesce(sum((k3.compte->>m)::numeric), 0) from caisse_fermetures k3 where k3.owner_id = x.owner and k3.jour = j); end if;
    compte := compte || jsonb_build_object(m, round(coalesce(saisi, (theo->>m)::numeric, 0), 2));
  end loop;
  select jsonb_object_agg(key, round((compte->>key)::numeric - value::numeric, 2)) into ecarts from jsonb_each_text(theo);
  select coalesce(max(numero), 0) + 1 into n from caisse_fermetures where owner_id = x.owner;
  insert into caisse_fermetures (owner_id, numero, jour, cree_le, employe_nom, appareil_nom, totaux, billets, compte, theorique, ecarts,
      fond_initial, sorties, sorties_libelle, fond_laisse, remise_banque, tables_ouvertes, commentaire)
    values (x.owner, n, j, clock_timestamp(), x.employe_nom, x.appareil_nom, tot || jsonb_build_object('pourboires', pb, 'comptes_regles', cr, 'service', s), billets, compte, theo, ecarts, fond_initial, sorties,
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
    'message', case when fin_journee and z.id is null then 'La journée du ' || to_char(least(j, caisse_jour_naturel(x.owner, now())), 'DD/MM/YYYY')
      || ' est déjà clôturée : cette fermeture vaut fin de service, ses ventes iront dans la clôture de la journée suivante.' end))::json;
end $function$;

CREATE OR REPLACE FUNCTION public.caisse_ouverture_valider(p_token text, p_op text, p_donnees jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare x record; o caisse_ouvertures; n bigint; premiere boolean; j date; billets jsonb := '{}'; k text; v numeric; compte numeric := 0; attendu numeric; oubli caisse_ouvertures;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'fermeture') then raise exception 'Ton profil ne permet pas d''ouvrir la caisse.'; end if;
  perform caisse_compteurs_verrou(x.owner);   -- sérialise : deux iPad ne peuvent pas ouvrir en même temps
  o := caisse_ouverture_en_cours(x.owner);
  oubli := caisse_ouverture_non_fermee(x.owner);
  if o.id is not null then raise exception 'La caisse est déjà ouverte (ouverture n°% par %).', o.numero, o.employe_nom; end if;
  for k, v in select key, value::numeric from jsonb_each_text(coalesce(p_donnees->'billets', '{}'::jsonb)) loop
    if k not in ('500','200','100','50','20','10','5','2','1','0.5','0.2','0.1','0.05','0.02','0.01') then raise exception 'Valeur inconnue : %', k; end if;
    if v < 0 or v <> trunc(v) then raise exception 'Nombre de % € incorrect.', k; end if;
    if v > 0 then billets := billets || jsonb_build_object(k, v); compte := compte + k::numeric * v; end if;
  end loop;
  if billets = '{}'::jsonb then
    if (p_donnees->>'fond_compte') is null then raise exception 'Compte le tiroir ou saisis le total.'; end if;
    compte := (p_donnees->>'fond_compte')::numeric;
    if compte < 0 or compte > 100000 or compte = 'NaN' then raise exception 'Montant du fond incorrect.'; end if;
  end if;
  compte := round(compte, 2);
  attendu := coalesce(caisse_fond_attendu(x.owner), compte);   -- toute première ouverture : pas d'écart
  select coalesce(max(numero), 0) + 1 into n from caisse_ouvertures where owner_id = x.owner;
  j := caisse_jour(x.owner, now());
  premiere := not exists (select 1 from caisse_ouvertures where owner_id = x.owner and jour = j);
  insert into caisse_ouvertures (owner_id, numero, jour, cree_le, type_ouverture, employe_nom, appareil_nom, billets, fond_attendu, fond_compte, ecart, commentaire)
  values (x.owner, n, j, clock_timestamp(), case when premiere then 'journee' else 'service' end, x.employe_nom, x.appareil_nom, billets, attendu, compte, round(compte - attendu, 2),
    left(coalesce(trim(p_donnees->>'commentaire'), ''), 200))
  returning * into o;
  if oubli.id is not null then
    perform caisse_journaliser(x.owner, 'fermeture_oubliee', format('Le service ouvert le %s (ouverture n°%s) n''a pas été fermé : ses espèces sont comptées à cette ouverture',
      to_char(oubli.jour, 'DD/MM/YYYY'), oubli.numero), x.employe_nom, x.appareil_nom, jsonb_build_object('ouverture', oubli.id));
  end if;
  perform caisse_journaliser(x.owner, 'ouverture_caisse',
    format('%s du %s (ouverture n°%s) : fond compté %s €, attendu %s €, écart %s €',
      case when premiere then 'Ouverture de la journée' else 'Ouverture du service' end, to_char(j, 'DD/MM/YYYY'), o.numero, o.fond_compte, o.fond_attendu, o.ecart),
    x.employe_nom, x.appareil_nom, jsonb_build_object('ouverture', o.id, 'fond_compte', o.fond_compte, 'ecart', o.ecart));
  return to_json(o);
end $function$;

CREATE OR REPLACE FUNCTION public.caisse_aujourdhui(p_token text, p_op text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare x record; j date; o caisse_ouvertures; oubli caisse_ouvertures;
begin
  select * into x from caisse_ctx(p_token, p_op);
  j := caisse_jour(x.owner, now());
  o := caisse_ouverture_en_cours(x.owner);
  if o.id is null then oubli := caisse_ouverture_non_fermee(x.owner); end if;
  return json_build_object(
    'jour', j,
    'peut_ouvrir', caisse_a_droit(x.owner, x.employee_id, 'fermeture'),
    'premiere_ouverture', not exists (select 1 from caisse_ouvertures where owner_id = x.owner and jour = j),
    'journee_cloturee', caisse_jour(x.owner, now()) > caisse_jour_naturel(x.owner, now()),
    'ouverture', case when o.id is not null then json_build_object('numero', o.numero, 'cree_le', o.cree_le, 'employe_nom', o.employe_nom,
      'appareil_nom', o.appareil_nom, 'fond_compte', o.fond_compte, 'ecart', o.ecart, 'jour', o.jour) end,
    'fermeture_oubliee', case when oubli.id is not null then json_build_object('jour', oubli.jour, 'numero', oubli.numero, 'employe_nom', oubli.employe_nom) end,
    'fond_attendu', caisse_fond_attendu(x.owner),
    'totaux', caisse_totaux(x.owner, j, j),
    'en_cours', (select json_build_object('tables', count(*), 'couverts', coalesce(sum(c.couverts), 0),
        'montant', coalesce(sum((select coalesce(sum(round(l.prix * l.quantite * (1 - l.remise / 100), 2)), 0) from caisse_lignes l
          where l.commande_id = c.id and l.statut = 'active')), 0))
      from caisse_commandes c where c.owner_id = x.owner and c.statut = 'ouverte'
        and exists (select 1 from caisse_lignes l where l.commande_id = c.id and l.statut = 'active')),
    'connectes', (select coalesce(json_agg(json_build_object('prenom', trim(e.first_name || ' ' || left(e.last_name, 1)), 'appareil', a.nom,
        'depuis', s.debut, 'moi', s.employee_id = x.employee_id and a.id = x.appareil_id)
        order by s.debut), '[]'::json)
      from caisse_sessions s join caisse_appareils a on a.id = s.appareil_id join employees e on e.id = s.employee_id
      where a.owner_id = x.owner and a.active and s.expire_le > now()));
end $function$;

CREATE OR REPLACE FUNCTION public.caisse_ctx(p_token text, p_op text, OUT owner uuid, OUT appareil_id uuid, OUT appareil_nom text, OUT employee_id uuid, OUT employe_nom text, OUT niveau text)
 RETURNS record
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
#variable_conflict use_column
declare a caisse_appareils; s caisse_sessions; e employees;
begin
  a := caisse_appareil(p_token);
  if a.id is null then raise exception 'APPAREIL: Cet appareil n''est plus autorisé comme caisse.'; end if;
  select * into s from caisse_sessions where token_hash = caisse_sha(coalesce(p_op, '')) and appareil_id = a.id and expire_le > now();
  if s.id is null then raise exception 'SESSION: Session terminée, tape ton code.'; end if;
  select * into e from employees where id = s.employee_id and active and employees.owner_id = a.owner_id;
  if e.id is null then raise exception 'SESSION: Session terminée, tape ton code.'; end if;
  -- Personne n'est déconnecté en plein service : une session qui sert encore est prolongée (28 h au plus)
  if s.expire_le < now() + interval '2 hours' and s.debut > now() - interval '24 hours' then
    update caisse_sessions set expire_le = now() + interval '4 hours' where id = s.id; end if;
  owner := a.owner_id; appareil_id := a.id; appareil_nom := a.nom; employee_id := e.id;
  employe_nom := trim(e.first_name || ' ' || left(e.last_name, 1)); niveau := e.access_level;
end $function$;

CREATE OR REPLACE FUNCTION public.caisse_compte_regler(p_token text, p_op text, p_dettes uuid[], p_mode text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare x record; d caisse_comptes_dus; total numeric := 0; nb int := 0;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_service_ouvert(x.owner) then raise exception 'Ouvre d''abord la caisse (service du jour).'; end if;
  perform caisse_compteurs_verrou(x.owner);
  if p_mode not in ('especes', 'cb', 'titre_resto', 'cheque') then raise exception 'Moyen de paiement inconnu.'; end if;
  for d in select * from caisse_comptes_dus where owner_id = x.owner and id = any(p_dettes) and statut = 'du' for update loop
    update caisse_comptes_dus set statut = 'regle', regle_le = clock_timestamp(), regle_jour = caisse_jour(x.owner, now()), regle_mode = p_mode, regle_par = x.employe_nom
      where id = d.id;
    perform caisse_journaliser(x.owner, 'reglement_compte',
      format('Règlement de compte (Parti sans payer du %s, ticket n°%s) : %s € de %s, %s', to_char(d.jour, 'DD/MM/YYYY'), d.ticket_numero,
        to_char(d.montant, 'FM999990.00'), d.client_nom, p_mode), x.employe_nom, x.appareil_nom, jsonb_build_object('dette', d.id, 'montant', d.montant, 'mode', p_mode));
    perform caisse_fidelite_crediter(x.owner, d.commande_id, d.ticket_id, d.client_jeton, d.montant, 'règlement du ticket n°' || d.ticket_numero);
    total := total + d.montant; nb := nb + 1;
  end loop;
  if nb = 0 then raise exception 'Rien à régler (déjà réglé ?).'; end if;
  return json_build_object('nb', nb, 'total', total);
end $function$;

-- ------------------------------------------------------------------ 4. Notes et articles : envois répétés sans danger, note verrouillée

CREATE OR REPLACE FUNCTION public.caisse_commande_json(p_commande uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select json_build_object('id', c.id, 'table_id', c.table_id, 'table', coalesce(tb.nom, ''), 'libelle', c.libelle, 'couverts', c.couverts,
    'ouverte_le', c.ouverte_le, 'maj_le', c.maj_le, 'addition_le', c.addition_le, 'regle', c.regle, 'paiement', c.paiement,
    'client', c.client_nom, 'client_lie', c.client_jeton is not null,
    'allergies', c.allergies, 'allergies_note', c.allergies_note,
    'serveur', coalesce(e.first_name, ''), 'serveur_id', c.employee_id,
    'lignes', (select coalesce(json_agg(json_build_object('id', l.id, 'article', l.article_id, 'libelle', l.libelle, 'prix', l.prix, 'tva', l.tva,
        'destination', l.destination, 'quantite', l.quantite, 'remise', l.remise, 'note', l.note, 'suite', l.suite, 'place', l.place, 'options', l.options,
        'envoye', l.envoye_le is not null, 'reclame', l.reclame_le is not null,
        'formule', l.formule_nom, 'formule_groupe', l.formule_groupe, 'promo', l.promo,
        'montant', round(l.prix * l.quantite * (1 - l.remise / 100), 2)) order by l.suite, l.created_at), '[]'::json)
      from caisse_lignes l where l.commande_id = c.id and l.statut = 'active'),
    'total', (select coalesce(sum(round(l.prix * l.quantite * (1 - l.remise / 100), 2)), 0) from caisse_lignes l where l.commande_id = c.id and l.statut = 'active'))
  from caisse_commandes c left join caisse_tables tb on tb.id = c.table_id left join employees e on e.id = c.employee_id
  where c.id = p_commande;
$function$;

CREATE OR REPLACE FUNCTION public.caisse_commande_ouvrir(p_token text, p_op text, p_table uuid, p_libelle text, p_couverts integer)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare x record; cid uuid;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if p_table is not null then
    if not exists (select 1 from caisse_tables where id = p_table and owner_id = x.owner) then raise exception 'Table introuvable.'; end if;
    select id into cid from caisse_commandes where table_id = p_table and statut = 'ouverte';
  end if;
  if cid is null then
    begin
      insert into caisse_commandes (owner_id, table_id, libelle, couverts, employee_id, appareil_id)
      values (x.owner, p_table, left(coalesce(trim(p_libelle), ''), 30), greatest(0, least(99, coalesce(p_couverts, 0))), x.employee_id, x.appareil_id)
      returning id into cid;
    exception when unique_violation then   -- table ouverte au même instant sur un autre appareil : on rejoint cette note
      select id into cid from caisse_commandes where table_id = p_table and statut = 'ouverte';
      if cid is null then raise; end if;
    end;
  end if;
  return caisse_commande_json(cid);
end $function$;

-- Note ouverte hors ligne : la même clé rend toujours la même note
create or replace function public.caisse_commande_ouvrir_cle(p_token text, p_op text, p_table uuid, p_libelle text, p_couverts integer, p_cle uuid) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; cid uuid; r json;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if p_cle is not null then
    perform pg_advisory_xact_lock(hashtext(p_cle::text));
    select id into cid from caisse_commandes where owner_id = x.owner and cle = p_cle;
    if cid is not null then return caisse_commande_json(cid); end if;
  end if;
  r := caisse_commande_ouvrir(p_token, p_op, p_table, p_libelle, p_couverts);
  update caisse_commandes set cle = p_cle where id = (r->>'id')::uuid and cle is null;
  return r;
end $$;

CREATE OR REPLACE FUNCTION public.caisse_ajouter(p_token text, p_op text, p_commande uuid, p_lignes jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare x record; l jsonb; art caisse_articles; grp caisse_options; ch jsonb; opts jsonb; supplement numeric; n int := 0; nb int; g uuid;
  hh record; prix numeric; lib text; promo text;
begin
  select * into x from caisse_ctx(p_token, p_op);
  -- Tout ce lot est déjà enregistré (réponse perdue pendant une coupure) : rien à refaire
  if jsonb_array_length(coalesce(p_lignes, '[]'::jsonb)) > 0 and not exists (select 1 from jsonb_array_elements(p_lignes) d
      where d->>'cle' is null or not exists (select 1 from caisse_lignes k where k.owner_id = x.owner and k.cle = (d->>'cle')::uuid)) then
    return caisse_commande_json(p_commande); end if;
  -- La note est verrouillée : un paiement au même instant attend, ou refuse clairement (jamais d'article servi mais non facturé)
  perform 1 from caisse_commandes where id = p_commande and owner_id = x.owner and statut = 'ouverte' for update;
  if not found then
    raise exception 'Commande introuvable ou déjà réglée.'; end if;
  if jsonb_array_length(coalesce(p_lignes, '[]'::jsonb)) > 60 then raise exception 'Trop d''articles d''un coup.'; end if;
  for l in select * from jsonb_array_elements(coalesce(p_lignes, '[]'::jsonb)) loop
    continue when l->>'cle' is not null and exists (select 1 from caisse_lignes k where k.owner_id = x.owner and k.cle = (l->>'cle')::uuid);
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
    prix := art.prix; lib := art.nom; promo := null;
    select * into hh from caisse_happy_hour_prix(x.owner, art);
    if hh.prix is not null and hh.prix < art.prix then
      prix := hh.prix; promo := hh.nom; lib := left(art.nom, 35) || ' (HH)';
    end if;
    insert into caisse_lignes (owner_id, commande_id, article_id, libelle, prix, tva, destination, quantite, note, employee_id, suite, options, place, promo, cle)
    values (x.owner, p_commande, art.id, lib, prix + supplement, art.tva, art.destination,
      greatest(1, least(999, coalesce((l->>'quantite')::int, 1))), left(coalesce(l->>'note', ''), 60), x.employee_id,
      greatest(0, least(5, coalesce((l->>'suite')::int, 0))), opts, greatest(0, least(40, coalesce((l->>'place')::int, 0))), promo, (l->>'cle')::uuid)
    on conflict (owner_id, cle) where cle is not null do nothing;
    n := n + 1;
  end loop;
  update caisse_commandes set maj_le = now() where id = p_commande;
  return caisse_commande_json(p_commande);
end $function$;

CREATE OR REPLACE FUNCTION public.caisse_ajouter_formule(p_token text, p_op text, p_commande uuid, p_formule uuid, p_choix jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare x record; f caisse_formules; e caisse_formule_etapes; ch jsonb; art caisse_articles; grp caisse_options; o jsonb; g uuid; nb int;
  choix jsonb := '[]'::jsonb; somme numeric := 0; reparti numeric := 0; part numeric; i int := 0; n int; groupe uuid := gen_random_uuid();
  opts jsonb; supplement numeric;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if exists (select 1 from jsonb_array_elements(coalesce(p_choix, '[]'::jsonb)) d join caisse_lignes k on k.owner_id = x.owner and k.cle = (d->>'cle')::uuid) then
    return caisse_commande_json(p_commande); end if;   -- formule déjà enregistrée (réponse perdue)
  -- La note est verrouillée : un paiement au même instant attend, ou refuse clairement (jamais d'article servi mais non facturé)
  perform 1 from caisse_commandes where id = p_commande and owner_id = x.owner and statut = 'ouverte' for update;
  if not found then
    raise exception 'Commande introuvable ou déjà réglée.'; end if;
  select * into f from caisse_formules where id = p_formule and owner_id = x.owner;
  if f.id is null or not f.actif then raise exception 'Formule introuvable.'; end if;
  if not caisse_formule_dispo(f) then raise exception 'La formule « % » n''est pas proposée à cette heure-ci.', f.nom; end if;
  -- Un choix par étape (obligatoire), au plus un pour une étape facultative, un article permis par l'étape
  for e in select * from caisse_formule_etapes where formule_id = f.id order by ordre loop
    n := (select count(*) from jsonb_array_elements(coalesce(p_choix, '[]'::jsonb)) c where (c->>'etape')::uuid = e.id);
    if n > 1 then raise exception 'Formule : un seul choix pour « % ».', e.nom; end if;
    if n = 0 and e.obligatoire then raise exception 'Formule : choisis « % ».', e.nom; end if;
    if n = 1 then
      select c into ch from jsonb_array_elements(p_choix) c where (c->>'etape')::uuid = e.id;
      select * into art from caisse_articles where id = (ch->>'article')::uuid and owner_id = x.owner and actif
        and (id = any(e.articles) or categorie_id = any(e.categories));
      if art.id is null then raise exception 'Formule : ce choix n''est pas permis pour « % ».', e.nom; end if;
      -- options et suppléments, comme un article seul
      opts := '[]'::jsonb; supplement := 0;
      foreach g in array art.options loop
        select * into grp from caisse_options where id = g and owner_id = x.owner;
        continue when grp.id is null;
        nb := 0;
        for o in select c from jsonb_array_elements(coalesce(ch->'options', '[]'::jsonb)) oo, jsonb_array_elements(grp.choix) c
            where (oo->>'groupe')::uuid = grp.id and c->>'nom' = oo->>'nom' loop
          nb := nb + 1;
          opts := opts || jsonb_build_object('groupe', grp.nom, 'nom', o->>'nom', 'prix', coalesce((o->>'prix')::numeric, 0));
          supplement := supplement + coalesce((o->>'prix')::numeric, 0);
        end loop;
        if nb < grp.min then raise exception '« % » : choisis %.', art.nom, lower(grp.nom); end if;
        if nb > grp.max then raise exception '« % » : trop de choix pour %.', art.nom, lower(grp.nom); end if;
      end loop;
      choix := choix || jsonb_build_object('article', art.id, 'nom', art.nom, 'prix', art.prix, 'tva', art.tva, 'destination', art.destination,
        'cle', ch->>'cle', 'options', opts, 'supplement', supplement, 'note', left(coalesce(ch->>'note', ''), 60), 'suite', e.suite,
        'place', greatest(0, least(40, coalesce((ch->>'place')::int, 0))));
      somme := somme + art.prix;
    end if;
  end loop;
  if (select count(*) from jsonb_array_elements(coalesce(p_choix, '[]'::jsonb))) <> jsonb_array_length(choix) then
    raise exception 'Formule : un choix ne correspond à aucune étape.'; end if;
  n := jsonb_array_length(choix);
  if n = 0 then raise exception 'Formule vide.'; end if;
  -- Répartition du prix de la formule au prorata des prix à la carte (le dernier plat prend l'arrondi)
  for ch in select * from jsonb_array_elements(choix) loop
    i := i + 1;
    part := case when i = n then f.prix - reparti
                 when somme > 0 then round(f.prix * (ch->>'prix')::numeric / somme, 2)
                 else round(f.prix / n, 2) end;
    reparti := reparti + part;
    insert into caisse_lignes (owner_id, commande_id, article_id, libelle, prix, tva, destination, quantite, note, employee_id, suite, options, place,
        formule_id, formule_groupe, formule_nom, cle)
    values (x.owner, p_commande, (ch->>'article')::uuid, left(f.nom || ' · ' || (ch->>'nom'), 40), part + (ch->>'supplement')::numeric,
      (ch->>'tva')::numeric, ch->>'destination', 1, ch->>'note', x.employee_id, (ch->>'suite')::int, ch->'options', (ch->>'place')::int,
      f.id, groupe, f.nom, (ch->>'cle')::uuid);
  end loop;
  update caisse_commandes set maj_le = now() where id = p_commande;
  return caisse_commande_json(p_commande);
end $function$;

CREATE OR REPLACE FUNCTION public.caisse_ligne_modifier(p_token text, p_op text, p_ligne uuid, p_quantite integer, p_remise numeric, p_note text, p_suite integer)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare x record; l caisse_lignes; qte int := greatest(1, least(999, coalesce(p_quantite, 1))); rem numeric := greatest(0, least(100, coalesce(p_remise, 0)));
  su int;
begin
  select * into x from caisse_ctx(p_token, p_op);
  -- La note est verrouillée : un paiement au même instant attend, ou refuse clairement (jamais d'article servi mais non facturé)
  perform 1 from caisse_commandes where id = (select k.commande_id from caisse_lignes k where k.id = p_ligne) and owner_id = x.owner and statut = 'ouverte' for update;
  select l2.* into l from caisse_lignes l2 join caisse_commandes c on c.id = l2.commande_id
    where l2.id = p_ligne and l2.owner_id = x.owner and l2.statut = 'active' and c.statut = 'ouverte';
  if l.id is null then raise exception 'Ligne introuvable.'; end if;
  su := case when l.envoye_le is null then greatest(0, least(5, coalesce(p_suite, l.suite))) else l.suite end;
  if l.envoye_le is not null and qte < l.quantite then
    raise exception 'Article déjà envoyé : utilise « Annuler » pour retirer une quantité envoyée.'; end if;
  if rem <> l.remise then
    if not caisse_a_droit(x.owner, x.employee_id, 'remise') then raise exception 'Ton profil ne permet pas les remises ni les offerts.'; end if;
    perform caisse_journaliser(x.owner, case when rem = 100 then 'offert' else 'remise' end,
      format('%s : %s %% sur %s × %s (%s €)', case when rem = 100 then 'Offert' else 'Remise' end, rem, l.quantite, l.libelle, l.prix),
      x.employe_nom, x.appareil_nom, jsonb_build_object('ligne', l.id, 'commande', l.commande_id, 'avant', l.remise, 'apres', rem));
  end if;
  update caisse_lignes set quantite = qte, remise = rem, note = left(coalesce(p_note, ''), 60), suite = su where id = l.id;
  update caisse_commandes set maj_le = now() where id = l.commande_id;
  return caisse_commande_json(l.commande_id);
end $function$;

CREATE OR REPLACE FUNCTION public.caisse_annuler_article(p_token text, p_op text, p_ligne uuid, p_quantite integer, p_motif text, p_autorisation text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare x record; l caisse_lignes; qte int; cible uuid; a caisse_autorisations; autorise text; serveur text; c caisse_commandes;
begin
  select * into x from caisse_ctx(p_token, p_op);
  -- La note est verrouillée : un paiement au même instant attend, ou refuse clairement (jamais d'article servi mais non facturé)
  perform 1 from caisse_commandes where id = (select k.commande_id from caisse_lignes k where k.id = p_ligne) and owner_id = x.owner and statut = 'ouverte' for update;
  select l2.* into l from caisse_lignes l2 join caisse_commandes cc on cc.id = l2.commande_id
    where l2.id = p_ligne and l2.owner_id = x.owner and l2.statut = 'active' and cc.statut = 'ouverte';
  if l.id is null then raise exception 'Ligne introuvable.'; end if;
  select * into c from caisse_commandes where id = l.commande_id;
  qte := greatest(1, least(l.quantite, coalesce(p_quantite, l.quantite)));
  if l.envoye_le is not null then
    if coalesce(trim(p_motif), '') = '' then raise exception 'Indique le motif de l''annulation.'; end if;
    if caisse_a_droit(x.owner, x.employee_id, 'annuler_envoye') then
      autorise := x.employe_nom;
    else
      if coalesce(p_autorisation, '') = '' then raise exception 'AUTORISATION: Il faut l''accord d''un responsable.'; end if;
      delete from caisse_autorisations where token_hash = caisse_sha(p_autorisation) and owner_id = x.owner
        and droit = 'annuler_envoye' and expire_le > now() returning * into a;
      if a.token_hash is null then raise exception 'AUTORISATION: Autorisation expirée, recommence.'; end if;
      autorise := a.nom;
    end if;
  end if;
  select trim(first_name || ' ' || left(last_name, 1)) into serveur from employees where id = coalesce(l.employee_id, c.employee_id);
  perform caisse_journaliser(x.owner, case when l.envoye_le is null then 'suppression_ligne' else 'annulation_ligne' end,
    format('%s %s × %s (%s €)%s%s', case when l.envoye_le is null then 'Suppression' else 'Annulation après envoi' end, qte, l.libelle, l.prix,
      case when coalesce(trim(p_motif), '') <> '' then ' — ' || trim(p_motif) else '' end,
      case when autorise is not null then ' — autorisée par ' || autorise else '' end),
    x.employe_nom, x.appareil_nom, jsonb_build_object('ligne', l.id, 'commande', l.commande_id, 'quantite', qte,
      'montant', round(l.prix * qte * (1 - l.remise / 100), 2), 'autorise_par', autorise, 'serveur', serveur));
  cible := caisse_detacher(l.id, qte);
  update caisse_lignes set statut = 'annulee', motif = left(coalesce(p_motif, ''), 80) where id = cible;
  update caisse_commandes set maj_le = now() where id = l.commande_id;
  return json_build_object('commande', caisse_commande_json(l.commande_id), 'annulation_envoyee', l.envoye_le is not null,
    'bon', json_build_object('destination', l.destination, 'libelle', l.libelle, 'quantite', qte, 'options', l.options, 'suite', l.suite, 'place', l.place,
      'prix', l.prix, 'montant', round(l.prix * qte * (1 - l.remise / 100), 2), 'motif', trim(coalesce(p_motif, '')),
      'serveur', coalesce(serveur, ''), 'annule_par', x.employe_nom, 'autorise_par', autorise, 'heure', now(),
      'table', coalesce((select nom from caisse_tables where id = c.table_id), c.libelle), 'envoye_le', l.envoye_le));
end $function$;

CREATE OR REPLACE FUNCTION public.caisse_ligne_diviser(p_token text, p_op text, p_ligne uuid, p_parts integer)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare x record; l caisse_lignes; cible uuid; n int := greatest(2, least(30, coalesce(p_parts, 2)));
  facteur numeric; du numeric; part_du numeric; p numeric; k int; lib text; i int;
begin
  select * into x from caisse_ctx(p_token, p_op);
  -- La note est verrouillée : un paiement au même instant attend, ou refuse clairement (jamais d'article servi mais non facturé)
  perform 1 from caisse_commandes where id = (select k.commande_id from caisse_lignes k where k.id = p_ligne) and owner_id = x.owner and statut = 'ouverte' for update;
  select l2.* into l from caisse_lignes l2 join caisse_commandes c on c.id = l2.commande_id
    where l2.id = p_ligne and l2.owner_id = x.owner and l2.statut = 'active' and c.statut = 'ouverte';
  if l.id is null then raise exception 'Ligne introuvable.'; end if;
  if l.libelle ~ '\(1/[0-9]+\)$' then raise exception 'Cet article est déjà divisé.'; end if;
  if l.prix < n * 0.01 then raise exception 'Montant trop faible pour être divisé.'; end if;
  cible := caisse_detacher(l.id, 1);                      -- on divise une seule unité
  -- On partage ce qui est vraiment dû (remise déduite) : la somme des parts est exactement le prix de l'article
  facteur := 1 - l.remise / 100;
  du := round(l.prix * facteur, 2);
  lib := left(l.libelle, 33) || ' (1/' || n || ')';
  for i in 1..n loop
    part_du := floor(du * 100 / n) / 100 + case when i = 1 then du - floor(du * 100 / n) / 100 * n else 0 end;   -- la première part prend les centimes restants
    if facteur = 0 then p := round(l.prix / n, 2);
    else
      p := round(part_du / facteur, 2);
      foreach k in array array[0, 1, -1, 2, -2] loop
        if round((round(part_du / facteur, 2) + k * 0.01) * facteur, 2) = part_du then p := round(part_du / facteur, 2) + k * 0.01; exit; end if;
      end loop;
    end if;
    if i = 1 then update caisse_lignes set prix = p, libelle = lib where id = cible; continue; end if;
    insert into caisse_lignes (owner_id, commande_id, article_id, libelle, prix, tva, destination, quantite, remise, note, statut,
      employee_id, envoye_le, created_at, suite, options, reclame_le, place)
    select owner_id, commande_id, article_id, lib, p, tva, destination, 1, remise, note, statut,
      employee_id, envoye_le, created_at, suite, options, reclame_le, place
    from caisse_lignes where id = cible;
  end loop;
  perform caisse_journaliser(x.owner, 'division_article', format('%s divisé en %s parts (%s €)', l.libelle, n, l.prix),
    x.employe_nom, x.appareil_nom, jsonb_build_object('ligne', cible, 'commande', l.commande_id, 'parts', n));
  update caisse_commandes set maj_le = now() where id = l.commande_id;
  return caisse_commande_json(l.commande_id);
end $function$;

CREATE OR REPLACE FUNCTION public.caisse_transferer(p_token text, p_op text, p_commande uuid, p_lignes jsonb, p_table uuid, p_libelle text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare x record; c caisse_commandes; dest uuid; ids uuid[] := '{}'; sel jsonb; nb int; destnom text; dc caisse_commandes; perdu text;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'transferer') then raise exception 'Ton profil ne permet pas de transférer une note.'; end if;
  select * into c from caisse_commandes where id = p_commande and owner_id = x.owner and statut = 'ouverte' for update;
  if c.id is null then raise exception 'Commande introuvable ou déjà réglée.'; end if;
  if p_table is not null and p_table = c.table_id then raise exception 'C''est déjà cette table.'; end if;
  if p_table is not null then
    if not exists (select 1 from caisse_tables where id = p_table and owner_id = x.owner) then raise exception 'Table introuvable.'; end if;
    select id into dest from caisse_commandes where table_id = p_table and statut = 'ouverte' for update;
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
    update caisse_commandes set statut = 'abandonnee', fermee_le = now(), paiement = null where id = c.id;
    -- La carte de fidélité et les allergies suivent les articles
    select * into dc from caisse_commandes where id = dest;
    if c.client_jeton is not null and dc.client_jeton is null then
      update caisse_commandes set client_jeton = c.client_jeton, client_nom = c.client_nom where id = dest;
    elsif c.client_jeton is not null and dc.client_jeton is distinct from c.client_jeton then perdu := c.client_nom; end if;
    update caisse_commandes set allergies = (select coalesce(array_agg(distinct a), '{}') from unnest(coalesce(dc.allergies, '{}') || coalesce(c.allergies, '{}')) a),
      allergies_note = left(concat_ws(' · ', nullif(dc.allergies_note, ''), nullif(c.allergies_note, '')), 120) where id = dest;
  end if;
  destnom := coalesce('table ' || (select nom from caisse_tables where id = p_table), coalesce(nullif(trim(p_libelle), ''), 'comptoir'));
  perform caisse_journaliser(x.owner, 'transfert', format('Transfert de %s article(s) de %s vers %s', cardinality(ids),
    coalesce('table ' || (select nom from caisse_tables where id = c.table_id), c.libelle), destnom), x.employe_nom, x.appareil_nom,
    jsonb_build_object('source', c.id, 'destination', dest));
  return json_build_object('source', case when nb > 0 then caisse_commande_json(c.id) end, 'destination', caisse_commande_json(dest), 'client_non_repris', perdu);
end $function$;

-- ------------------------------------------------------------------ 5. Encaissement

CREATE OR REPLACE FUNCTION public.caisse_encaisser_lignes(p_token text, p_op text, p_commande uuid, p_reglements jsonb, p_lignes jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare x record; c caisse_commandes; sel jsonb; ids uuid[] := '{}'; lignes jsonb; total numeric; paye numeric; especes numeric; rendu numeric := 0;
  regs jsonb; t caisse_tickets; lid uuid; reste int; fid jsonb; en_compte numeric := 0; trop numeric := 0; rang int; en_ligne_ok boolean := coalesce(current_setting('caisse.en_ligne', true), '') = '1';
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not en_ligne_ok and coalesce(current_setting('caisse.deja_paye', true), '') <> '1' and not caisse_a_droit(x.owner, x.employee_id, 'encaisser') then
    raise exception 'Ton profil ne permet pas d''encaisser : demande à un collègue.'; end if;
  if exists (select 1 from jsonb_array_elements(coalesce(p_reglements, '[]'::jsonb)) r where (r->>'montant')::numeric = 'NaN' or abs((r->>'montant')::numeric) > 1000000 or (r->>'montant')::numeric < 0) then
    raise exception 'Montant de paiement incorrect.'; end if;
  if jsonb_typeof(p_lignes) = 'array' and exists (select 1 from jsonb_array_elements(p_lignes) q where coalesce((q->>'quantite')::int, 1) < 1) then
    raise exception 'Quantité incorrecte.'; end if;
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
    rendu := least(paye - total, especes);
    trop := paye - total - rendu;
    if trop > 0 then
      -- Titre-restaurant papier plus gros que la note : pas de monnaie rendue. La vente reste au montant dû, la différence est gardée à part.
      select r.n into rang from jsonb_array_elements(regs) with ordinality r(v, n) where r.v->>'mode' = 'titre_resto' and (r.v->>'montant')::numeric > trop
        order by (r.v->>'montant')::numeric desc limit 1;
      if rang is null then raise exception 'Seules les espèces peuvent dépasser le montant (rendu monnaie).'; end if;
      regs := jsonb_set(regs, array[(rang - 1)::text], (regs->(rang - 1)) || jsonb_build_object('montant', ((regs->(rang - 1))->>'montant')::numeric - trop, 'trop_percu', trop));
    end if;
  end if;
  select count(*) into reste from caisse_lignes where commande_id = c.id and statut = 'active' and not (id = any(ids));
  t := caisse_creer_ticket(x.owner, 'vente', lignes, regs, rendu, x.employee_id, x.employe_nom, x.appareil_nom, c.id,
    coalesce((select nom from caisse_tables where id = c.table_id), c.libelle), case when reste = 0 then c.couverts else 0 end);
  if especes - rendu > 1000 then
    perform caisse_journaliser(x.owner, 'especes_1000', format('Paiement en espèces de %s € (ticket n°%s) : au-dessus de 1 000 €, réservé aux clients non résidents fiscaux en France',
      to_char(especes - rendu, 'FM999990.00'), t.numero), x.employe_nom, x.appareil_nom, jsonb_build_object('ticket', t.id));
  end if;
  update caisse_lignes set statut = 'payee', ticket_id = t.id, envoye_le = coalesce(envoye_le, now()) where id = any(ids);
  if reste = 0 then
    update caisse_commandes set statut = 'payee', fermee_le = now(), ticket_id = t.id, regle = regle + total, paiement = null, maj_le = now() where id = c.id;
  else
    update caisse_commandes set regle = regle + total, paiement = null, maj_le = now() where id = c.id;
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
end $function$;

-- Encaissement avec clé : l'appareil peut renvoyer le même encaissement autant de fois qu'il faut, un seul ticket est créé.
-- Les points fidélité sont notés « à faire » : l'appli fidélité n'est appelée qu'après, elle ne peut plus ralentir un paiement.
create or replace function public.caisse_encaisser_cle(p_token text, p_op text, p_commande uuid, p_reglements jsonb, p_lignes jsonb, p_pourboire numeric, p_cle uuid) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; e caisse_encaissements; r jsonb;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if p_cle is null then raise exception 'Clé d''encaissement manquante.'; end if;
  insert into caisse_encaissements (owner_id, cle, commande_id) values (x.owner, p_cle, p_commande) on conflict do nothing;
  if not found then
    select * into e from caisse_encaissements where owner_id = x.owner and cle = p_cle;
    if e.commande_id is distinct from p_commande then raise exception 'Clé d''encaissement déjà utilisée.'; end if;
    return (e.reponse || jsonb_build_object('deja', true, 'commande', case when (e.reponse->>'reste')::int > 0 then caisse_commande_json(p_commande)::jsonb end))::json;
  end if;
  perform set_config('caisse.fidelite_apres', '1', true);
  r := caisse_encaisser_pourboire(p_token, p_op, p_commande, p_reglements, p_lignes, p_pourboire)::jsonb;
  perform set_config('caisse.fidelite_apres', '', true);
  update caisse_encaissements set reponse = r, ticket_id = ((r->'ticket')->>'id')::uuid where owner_id = x.owner and cle = p_cle;
  delete from caisse_encaissements where owner_id = x.owner and cree_le < now() - interval '3 days';
  return r::json;
end $$;

-- Paiement commencé (carte acceptée par le terminal, pas encore « Valider ») : gardé sur la note, visible de tous les appareils
create or replace function public.caisse_paiement_noter(p_token text, p_op text, p_commande uuid, p_paiement jsonb) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if length(coalesce(p_paiement, '{}'::jsonb)::text) > 8000 then raise exception 'Paiement trop long.'; end if;
  update caisse_commandes set paiement = case when jsonb_typeof(p_paiement) = 'object' then p_paiement || jsonb_build_object('par', x.employe_nom, 'le', now()) end
    where id = p_commande and owner_id = x.owner and statut = 'ouverte';
end $$;

-- ------------------------------------------------------------------ 6. Avoirs

-- Un ticket est « annulé » quand ses avoirs couvrent tout son montant
create or replace function public.caisse_ticket_annule(p_ticket uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select sum(-a.total_ttc) from caisse_tickets a where a.ticket_origine = p_ticket) >= (select total_ttc from caisse_tickets where id = p_ticket), false);
$$;

-- Ce qui reste annulable, ligne par ligne (n = place de la ligne dans le ticket, à partir de 0)
create or replace function public.caisse_ticket_reste(p_ticket uuid) returns table (n int, ligne jsonb, quantite int, montant numeric)
language sql stable security definer set search_path = public as $$
  select (l.n - 1)::int, l.v, (l.v->>'quantite')::int + coalesce(d.q, 0)::int, (l.v->>'montant')::numeric + coalesce(d.m, 0)
  from caisse_tickets t, jsonb_array_elements(t.lignes) with ordinality l(v, n)
  left join lateral (select sum((y->>'quantite')::int) q, sum((y->>'montant')::numeric) m from caisse_tickets a, jsonb_array_elements(a.lignes) y
    where a.ticket_origine = p_ticket and (y->>'ligne_origine')::int = l.n - 1) d on true
  where t.id = p_ticket and not exists (select 1 from caisse_tickets a, jsonb_array_elements(a.lignes) y where a.ticket_origine = p_ticket and y->>'ligne_origine' is null);
$$;

create or replace function public.caisse_avoir_creer(p_owner uuid, p_ticket uuid, p_motif text, p_mode text, p_lignes jsonb,
  p_employee uuid, p_employe text, p_appareil text) returns caisse_tickets
language plpgsql security definer set search_path = public, extensions as $$
declare o caisse_tickets; t caisse_tickets; lignes jsonb := '[]'; regs jsonb := '[]'; r record; s jsonb; q int; m numeric; total numeric := 0; reste numeric; part numeric;
  deja boolean; entier boolean; dette caisse_comptes_dus; prevu numeric; op caisse_fidelite_ops; pts int; res jsonb;
begin
  if coalesce(trim(p_motif), '') = '' then raise exception 'Indique le motif de l''annulation.'; end if;
  if coalesce(p_mode, 'origine') not in ('origine', 'especes', 'cb', 'titre_resto', 'cheque', 'autre', 'compte', 'en_ligne') then raise exception 'Moyen de remboursement inconnu.'; end if;
  select * into o from caisse_tickets where id = p_ticket and owner_id = p_owner for update;
  if o.id is null or o.type <> 'vente' then raise exception 'Ticket introuvable.'; end if;
  deja := exists (select 1 from caisse_tickets where ticket_origine = o.id);
  if not exists (select 1 from caisse_ticket_reste(o.id) z where z.quantite > 0) then raise exception 'Ce ticket a déjà été annulé.'; end if;
  entier := p_lignes is null or jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) = 0;
  if not entier and exists (select 1 from jsonb_array_elements(p_lignes) y where not exists (select 1 from caisse_ticket_reste(o.id) z where z.n = (y->>'n')::int)) then
    raise exception 'Article introuvable sur ce ticket.'; end if;
  for r in select * from caisse_ticket_reste(o.id) order by 1 loop
    if entier then q := r.quantite; else
      select sum((y->>'quantite')::int) into q from jsonb_array_elements(p_lignes) y where (y->>'n')::int = r.n; end if;
    continue when coalesce(q, 0) = 0;
    if q < 0 or q > r.quantite then raise exception 'Il ne reste que % × « % » à annuler sur ce ticket.', r.quantite, r.ligne->>'libelle'; end if;
    m := case when q = r.quantite then r.montant else round((r.ligne->>'montant')::numeric * q / (r.ligne->>'quantite')::int, 2) end;
    lignes := lignes || (r.ligne || jsonb_build_object('quantite', -q, 'montant', -m) || case when entier and not deja then '{}'::jsonb else jsonb_build_object('ligne_origine', r.n) end);
    total := total + m;
  end loop;
  if jsonb_array_length(lignes) = 0 then raise exception 'Choisis au moins un article à annuler.'; end if;

  -- 1. Partie jamais payée (« Parti sans payer ») : on efface la dette, aucun argent ne sort
  reste := total;
  select * into dette from caisse_comptes_dus where owner_id = p_owner and ticket_id = o.id and statut = 'du' for update;
  if dette.id is not null and reste > 0 then
    part := least(reste, dette.montant);
    regs := regs || jsonb_build_object('mode', 'compte', 'montant', -part); reste := reste - part;
    if part >= dette.montant then update caisse_comptes_dus set statut = 'annule' where id = dette.id;
    else update caisse_comptes_dus set montant = montant - part where id = dette.id; end if;
  end if;
  -- 2. Le reste : par les moyens de paiement du ticket (ce qu'il en reste), ou par celui qui est demandé
  if reste > 0 and coalesce(p_mode, 'origine') in ('origine', 'compte') then
    for r in
      select z.mode, sum(z.montant) as montant, min(z.n) as rang from (
        select case when y.v->>'mode' = 'compte' then coalesce((select d.regle_mode from caisse_comptes_dus d where d.ticket_id = o.id and d.statut = 'regle' limit 1), 'compte') else y.v->>'mode' end as mode,
          (y.v->>'montant')::numeric - case when y.v->>'mode' = 'especes' then o.rendu else 0 end as montant, y.n
          from jsonb_array_elements(o.reglements) with ordinality y(v, n)
        union all
        select y->>'mode', (y->>'montant')::numeric, 1000 from caisse_tickets a, jsonb_array_elements(a.reglements) y where a.ticket_origine = o.id) z
      group by z.mode having sum(z.montant) > 0 and z.mode <> 'compte' order by 3 loop
      exit when reste <= 0;
      part := least(reste, r.montant);
      regs := regs || jsonb_build_object('mode', r.mode, 'montant', -part); reste := reste - part;
    end loop;
    if reste > 0 then regs := regs || jsonb_build_object('mode', 'especes', 'montant', -reste); reste := 0; end if;   -- remboursements déjà faits autrement
  elsif reste > 0 then
    regs := regs || jsonb_build_object('mode', p_mode, 'montant', -reste);
  end if;
  if regs = '[]'::jsonb then regs := jsonb_build_array(jsonb_build_object('mode', coalesce(nullif(p_mode, 'origine'), 'especes'), 'montant', 0)); end if;

  t := caisse_creer_ticket(p_owner, 'avoir', lignes, regs, 0, p_employee, p_employe, p_appareil, o.commande_id, o.table_nom, 0, o.id, left(trim(p_motif), 120));
  perform caisse_journaliser(p_owner, 'avoir', format('Avoir n°%s %s le ticket n°%s (%s € sur %s €) — %s — remboursé : %s', t.numero, case when entier then 'annulant' else 'sur une partie de' end,
      o.numero, total, o.total_ttc, left(trim(p_motif), 80), (select string_agg((y->>'mode') || ' ' || -(y->>'montant')::numeric, ', ') from jsonb_array_elements(regs) y)),
    p_employe, p_appareil, jsonb_build_object('ticket', o.id, 'avoir', t.id, 'reglements_origine', o.reglements));
  -- 3. Points fidélité : tous si le ticket est annulé d'un coup, sinon au prorata
  if entier and not deja then perform caisse_fidelite_annuler(p_owner, o.id, t.numero);
  elsif o.total_ttc > 0 then
    select * into op from caisse_fidelite_ops where owner_id = p_owner and ticket_id = o.id and type = 'credit' order by cree_le limit 1;
    if op.statut in ('a_faire', 'erreur') and op.montant is not null then
      update caisse_fidelite_ops set montant = greatest(0, montant - total), statut = case when montant - total > 0 then statut else 'annule' end where id = op.id;
    elsif op.statut = 'ok' then
      pts := round(op.points * total / o.total_ttc);
      if pts > 0 then
        begin
          res := caisse_fidelite_appel(p_owner, 'caisse_debiter', jsonb_build_object('p_qr', op.jeton, 'p_points', pts, 'p_ref', 'avoir n°' || t.numero));
          insert into caisse_fidelite_ops (owner_id, ticket_id, jeton, type, points, statut) values (p_owner, o.id, op.jeton, 'debit', -pts, 'ok');
        exception when others then
          insert into caisse_fidelite_ops (owner_id, ticket_id, jeton, type, points, statut, message)
          values (p_owner, o.id, op.jeton, 'debit', -pts, 'erreur', left(regexp_replace(sqlerrm, '^FIDELITE: ', ''), 200));
        end;
      end if;
    end if;
  end if;
  return t;
end $$;

create or replace function public.caisse_avoir_interne(p_owner uuid, p_ticket uuid, p_motif text, p_mode text, p_employee uuid, p_employe text, p_appareil text) returns caisse_tickets
language sql security definer set search_path = public, extensions as $$
  select caisse_avoir_creer(p_owner, p_ticket, p_motif, p_mode, null, p_employee, p_employe, p_appareil);
$$;

-- Avoir d'une partie du ticket : p_lignes = [{"n": place de la ligne, "quantite": …}]
create or replace function public.caisse_avoir_lignes(p_token text, p_op text, p_ticket uuid, p_motif text, p_mode text, p_lignes jsonb) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'avoir') then raise exception 'Ton profil ne permet pas d''annuler un ticket.'; end if;
  return caisse_ticket_json(caisse_avoir_creer(x.owner, p_ticket, p_motif, p_mode, p_lignes, x.employee_id, x.employe_nom, x.appareil_nom));
end $$;
create or replace function public.caisse_avoir_lignes_gerant(p_ticket uuid, p_motif text, p_mode text, p_lignes jsonb) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := public.mon_etablissement(); nom text;
begin
  if proprio is null or not public.est_admin() then raise exception 'Accès refusé.'; end if;
  select coalesce((select trim(first_name || ' ' || left(last_name, 1)) from employees where user_id = auth.uid()), 'Gérant') into nom;
  return caisse_ticket_json(caisse_avoir_creer(proprio, p_ticket, p_motif, p_mode, p_lignes, public.mon_employe_id(), nom, 'Espace gérant'));
end $$;

CREATE OR REPLACE FUNCTION public.caisse_ticket_json(t caisse_tickets, p_duplicata integer DEFAULT 0)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select json_build_object('id', t.id, 'numero', t.numero, 'type', t.type, 'date', t.cree_le, 'jour', t.jour,
    'serveur', t.employe_nom, 'appareil', t.appareil_nom, 'table', t.table_nom, 'couverts', t.couverts, 'lignes', t.lignes,
    'total_ttc', t.total_ttc, 'total_ht', t.total_ht, 'total_tva', t.total_tva, 'tva', t.detail_tva,
    'reglements', t.reglements, 'rendu', t.rendu, 'motif', t.motif,
    'origine', (select numero from caisse_tickets o where o.id = t.ticket_origine),
    'empreinte', left(t.signature, 8), 'duplicata', p_duplicata,
    'avoir_fait', t.type = 'vente' and caisse_ticket_annule(t.id),
    'avoir_montant', (select coalesce(-sum(a.total_ttc), 0) from caisse_tickets a where a.ticket_origine = t.id),
    'reste_annulable', case when t.type = 'vente' then (select coalesce(json_agg(json_build_object('n', z.n, 'libelle', z.ligne->>'libelle', 'quantite', z.quantite, 'montant', z.montant) order by z.n), '[]'::json)
      from caisse_ticket_reste(t.id) z where z.quantite > 0) end);
$function$;

CREATE OR REPLACE FUNCTION public.caisse_tickets_jour(p_token text, p_op text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare x record; j date;
begin
  select * into x from caisse_ctx(p_token, p_op);
  j := caisse_jour(x.owner, now());
  return (select coalesce(json_agg(json_build_object('id', id, 'numero', numero, 'type', type, 'date', cree_le, 'table', table_nom,
      'serveur', employe_nom, 'total', total_ttc, 'modes', (select string_agg(distinct r->>'mode', ',') from jsonb_array_elements(reglements) r),
      'avoir_fait', t.type = 'vente' and caisse_ticket_annule(t.id),
      'avoir_montant', (select coalesce(-sum(a.total_ttc), 0) from caisse_tickets a where a.ticket_origine = t.id)) order by numero desc), '[]'::json)
    from caisse_tickets t where owner_id = x.owner and jour = j);
end $function$;

-- ------------------------------------------------------------------ 7. Points fidélité : après l'encaissement, et rattrapés après une panne

-- Délai court (2 s) : la base coupe une demande de la caisse au bout de 3 s, et une panne ne doit bloquer personne

CREATE OR REPLACE FUNCTION public.caisse_fidelite_appel(p_owner uuid, p_fonction text, p_corps jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare l caisse_fidelite; rep extensions.http_response; res jsonb;
begin
  select * into l from caisse_fidelite where owner_id = p_owner and actif;
  if l.owner_id is null or l.url = '' or l.cle_api = '' or l.code = '' then
    raise exception 'FIDELITE: La liaison avec l''appli fidélité n''est pas configurée (espace gérant › Réglages).'; end if;
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', coalesce(nullif(current_setting('caisse.delai_fidelite', true), ''), '2000'));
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
end $function$;

create or replace function public.caisse_fidelite_crediter(p_owner uuid, p_commande uuid, p_ticket uuid, p_jeton text, p_montant numeric, p_ref text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare res jsonb;
begin
  if coalesce(current_setting('caisse.fidelite_apres', true), '') = '1' then
    insert into caisse_fidelite_ops (owner_id, commande_id, ticket_id, jeton, type, points, statut, montant, ref) values (p_owner, p_commande, p_ticket, p_jeton, 'credit', 0, 'a_faire', p_montant, p_ref);
    return jsonb_build_object('ok', true, 'a_faire', true);
  end if;
  res := caisse_fidelite_appel(p_owner, 'caisse_crediter', jsonb_build_object('p_qr', p_jeton, 'p_montant', p_montant, 'p_ref', p_ref));
  insert into caisse_fidelite_ops (owner_id, commande_id, ticket_id, jeton, type, points, statut, message, montant, ref)
  values (p_owner, p_commande, p_ticket, p_jeton, 'credit', coalesce((res->>'points')::int, 0), 'ok', '', p_montant, p_ref);
  return res;
exception when others then
  insert into caisse_fidelite_ops (owner_id, commande_id, ticket_id, jeton, type, points, statut, message, montant, ref)
  values (p_owner, p_commande, p_ticket, p_jeton, 'credit', 0, 'erreur', left(regexp_replace(sqlerrm, '^FIDELITE: ', ''), 200), p_montant, p_ref);
  return jsonb_build_object('ok', false, 'message', regexp_replace(sqlerrm, '^FIDELITE: ', ''));
end $$;

-- Un crédit en attente. « caisse_crediter_une_fois » (fidelite_pont_caisse_v3.sql) reconnaît un ticket déjà crédité : pas de doublon même si
-- la première réponse s'est perdue. Tant que ce script n'est pas posé côté Fidèles, seul le premier essai est fait, avec l'ancienne fonction.
create or replace function public.caisse_fidelite_reprendre(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare o caisse_fidelite_ops; res jsonb; corps jsonb;
begin
  select * into o from caisse_fidelite_ops where id = p_id and type = 'credit' and statut in ('a_faire', 'erreur') and montant is not null for update skip locked;
  if o.id is null then return null; end if;
  corps := jsonb_build_object('p_qr', o.jeton, 'p_montant', o.montant, 'p_ref', o.ref);
  begin
    begin
      res := caisse_fidelite_appel(o.owner_id, 'caisse_crediter_une_fois', corps);
    exception when others then
      if o.statut = 'a_faire' and sqlerrm ~* 'could not find the function' then res := caisse_fidelite_appel(o.owner_id, 'caisse_crediter', corps); else raise; end if;
    end;
    update caisse_fidelite_ops set statut = 'ok', points = coalesce((res->>'points')::int, 0), message = '', essais = essais + 1 where id = o.id;
    return res;
  exception when others then
    update caisse_fidelite_ops set statut = 'erreur', essais = essais + 1, message = left(regexp_replace(sqlerrm, '^FIDELITE: ', ''), 200) where id = o.id;
    return jsonb_build_object('ok', false, 'message', 'Points gardés : ils seront ajoutés tout seuls dès que l''appli fidélité répond.');
  end;
end $$;

-- Demandé par la caisse juste après l'encaissement
create or replace function public.caisse_fidelite_ticket(p_token text, p_op text, p_ticket uuid) returns json
language plpgsql security definer set search_path = public as $$
declare x record; r jsonb; i uuid;
begin
  select * into x from caisse_ctx(p_token, p_op);
  select id into i from caisse_fidelite_ops where owner_id = x.owner and ticket_id = p_ticket and type = 'credit' and statut = 'a_faire' order by cree_le limit 1;
  if i is null then return null; end if;
  return caisse_fidelite_reprendre(i)::json;
end $$;

-- Rattrapage (toutes les 5 minutes) : 7 jours au plus, de moins en moins souvent après chaque échec
create or replace function public.caisse_fidelite_rattraper() returns integer
language plpgsql security definer set search_path = public as $$
declare i uuid; n int := 0; r jsonb;
begin
  for i in select id from caisse_fidelite_ops where type = 'credit' and statut in ('a_faire', 'erreur') and montant is not null and cree_le > now() - interval '7 days'
      and cree_le < now() - interval '1 minute' * least(essais * essais, 720) order by cree_le limit 10 loop
    r := caisse_fidelite_reprendre(i);
    exit when coalesce((r->>'ok')::boolean, true) = false;      -- toujours en panne : on réessaiera plus tard
    n := n + 1;
  end loop;
  return n;
end $$;

CREATE OR REPLACE FUNCTION public.caisse_fidelite_annuler(p_owner uuid, p_ticket uuid, p_numero_avoir bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare op caisse_fidelite_ops; res jsonb; b caisse_ticket_bons;
begin
  select * into b from caisse_ticket_bons where owner_id = p_owner and ticket_id = p_ticket and statut = 'ok';
  if b.ticket_id is not null then
    begin
      res := caisse_fidelite_appel(p_owner, 'caisse_bon_annuler', jsonb_build_object('p_hash', encode(digest(b.code, 'sha256'), 'hex'), 'p_ref', 'avoir n°' || p_numero_avoir));
      update caisse_ticket_bons set statut = 'annule', message = coalesce(res->>'points', '0') || ' point(s) retiré(s)' where ticket_id = b.ticket_id;
    exception when others then
      update caisse_ticket_bons set statut = 'annule', message = left('Annulation non transmise : ' || regexp_replace(sqlerrm, '^FIDELITE: ', ''), 200) where ticket_id = b.ticket_id;
    end;
  end if;
  update caisse_fidelite_ops set statut = 'annule', message = 'Ticket annulé avant le crédit des points' where owner_id = p_owner and ticket_id = p_ticket and type = 'credit' and statut in ('a_faire', 'erreur');
  select * into op from caisse_fidelite_ops where owner_id = p_owner and ticket_id = p_ticket and type = 'credit' and statut = 'ok' and points > 0 limit 1;
  if op.id is null then return; end if;
  begin
    res := caisse_fidelite_appel(p_owner, 'caisse_debiter', jsonb_build_object('p_qr', op.jeton, 'p_points', op.points, 'p_ref', 'avoir n°' || p_numero_avoir));
    insert into caisse_fidelite_ops (owner_id, ticket_id, jeton, type, points, statut) values (p_owner, p_ticket, op.jeton, 'debit', -op.points, 'ok');
  exception when others then
    insert into caisse_fidelite_ops (owner_id, ticket_id, jeton, type, points, statut, message)
    values (p_owner, p_ticket, op.jeton, 'debit', -op.points, 'erreur', left(regexp_replace(sqlerrm, '^FIDELITE: ', ''), 200));
  end;
end $function$;

-- ------------------------------------------------------------------ 8. Carte et appareils

create or replace function public.caisse_trace_article_supprime() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from auth.users where id = old.owner_id) then   -- pas pendant l'effacement complet d'un établissement
    perform caisse_journaliser(old.owner_id, 'suppression_article', format('Article supprimé de la carte : %s à %s € (TVA %s %%)', old.nom, old.prix, old.tva),
      coalesce(nullif(current_setting('caisse.auteur', true), ''), ''), coalesce(nullif(current_setting('caisse.appareil', true), ''), 'Espace gérant'),
      jsonb_build_object('article', old.id, 'nom', old.nom, 'prix', old.prix, 'tva', old.tva));
  end if;
  return old;
end $$;
drop trigger if exists caisse_articles_supprime on public.caisse_articles;
create trigger caisse_articles_supprime after delete on public.caisse_articles for each row execute function public.caisse_trace_article_supprime();

CREATE OR REPLACE FUNCTION public.caisse_appairer(p_code text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare ap caisse_appairages; jeton text := encode(gen_random_bytes(24), 'hex');
begin
  delete from caisse_essais_appairage where le < now() - interval '1 hour';
  if (select count(*) from caisse_essais_appairage where le > now() - interval '10 minutes') >= 20 then
    return json_build_object('ok', false, 'message', 'Trop d''essais : attends 10 minutes, puis crée un nouveau code.'); end if;
  delete from caisse_appairages where code_hash = caisse_sha(upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g')))
    and expire_le > now() returning * into ap;
  if ap.code_hash is null then
    insert into caisse_essais_appairage default values;
    return json_build_object('ok', false, 'message', 'Code invalide ou expiré.');
  end if;
  insert into caisse_appareils (owner_id, nom, token_hash) values (ap.owner_id, ap.nom, caisse_sha(jeton));
  perform caisse_journaliser(ap.owner_id, 'appareil', 'Appareil autorisé comme caisse : ' || ap.nom);
  return json_build_object('ok', true, 'jeton', jeton, 'nom', ap.nom);
end $function$;

-- ------------------------------------------------------------------ 9. Dossier de contrôle fiscal et vérification, par morceaux

-- Une page de la vérification : même contrôle que caisse_verifier_interne, à partir du numéro p_apres (numérotation, chaînage, empreinte, signature)
create or replace function public.caisse_verifier_page(p_owner uuid, p_chaine text, p_apres bigint, p_max bigint, p_limite int) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare prec text; attendu bigint := coalesce(p_apres, 0) + 1; nb int := 0; e jsonb := '[]'; r record; dernier bigint := null; ok boolean; texte text; h record;
begin
  if p_chaine = 'sceaux' then
    for r in select s.* from caisse_sceaux s where s.owner_id = p_owner and s.id > coalesce(p_apres, 0) order by s.id limit p_limite loop
      nb := nb + 1; dernier := r.id;
      select * into h from caisse_hash_de(p_owner, r.chaine, r.numero);
      if h.hash is null then e := e || jsonb_build_object('chaine', r.chaine, 'numero', r.numero, 'id', null, 'message', format('Sceau %s n°%s : l''enregistrement scellé a disparu.', r.chaine, r.numero));
      elsif h.hash <> r.hash then e := e || jsonb_build_object('chaine', r.chaine, 'numero', r.numero, 'id', h.id, 'message', format('%s n°%s : modifié après sa signature ECDSA (empreinte différente du sceau).', initcap(r.chaine), r.numero)); end if;
    end loop;
    return jsonb_build_object('nb', nb, 'ruptures', e, 'suite', case when nb >= p_limite then dernier end);
  end if;
  prec := case when coalesce(p_apres, 0) = 0 then '' else (select hash from caisse_hash_de(p_owner, p_chaine, p_apres)) end;
  for r in
    select * from (
      select t.numero, t.id::text id, t.hash_precedent hp, t.hash, t.signature, caisse_sha(caisse_texte_ticket(t)) calcule, true contenu_ok from caisse_tickets t
        where p_chaine = 'ticket' and t.owner_id = p_owner and t.numero > coalesce(p_apres, 0) and t.numero <= coalesce(p_max, 9e18)
      union all select j.numero, j.id::text, j.hash_precedent, j.hash, j.signature, caisse_sha(caisse_texte_journal(j)), true from caisse_journal j
        where p_chaine = 'journal' and j.owner_id = p_owner and j.numero > coalesce(p_apres, 0) and j.numero <= coalesce(p_max, 9e18)
      union all select z.numero, z.id::text, z.hash_precedent, z.hash, z.signature, caisse_sha(caisse_texte_cloture(z)), true from caisse_clotures z
        where p_chaine = 'cloture' and z.owner_id = p_owner and z.numero > coalesce(p_apres, 0) and z.numero <= coalesce(p_max, 9e18)
      union all select a.numero, a.id::text, a.hash_precedent, a.hash, a.signature, caisse_sha(caisse_texte_archive(a)), a.empreinte = caisse_sha(a.contenu) from caisse_archives a
        where p_chaine = 'archive' and a.owner_id = p_owner and a.numero > coalesce(p_apres, 0) and a.numero <= coalesce(p_max, 9e18)
      union all select x.numero, x.id::text, x.hash_precedent, x.hash, x.signature, caisse_sha(caisse_texte_export(x)), true from caisse_exports x
        where p_chaine = 'export' and x.owner_id = p_owner and x.numero > coalesce(p_apres, 0) and x.numero <= coalesce(p_max, 9e18)) q
    order by q.numero limit p_limite
  loop
    nb := nb + 1; dernier := r.numero;
    texte := case p_chaine when 'ticket' then 'Ticket' when 'journal' then 'Journal' when 'cloture' then 'Clôture' when 'archive' then 'Archive' else 'Export' end;
    if r.numero <> attendu then e := e || jsonb_build_object('chaine', p_chaine, 'numero', r.numero, 'id', r.id, 'message', format('%s n°%s : numérotation interrompue (attendu n°%s).', texte, r.numero, attendu)); end if;
    if r.hp is distinct from prec then e := e || jsonb_build_object('chaine', p_chaine, 'numero', r.numero, 'id', r.id, 'message', format('%s n°%s : chaînage rompu (hash_precedent différent de l''enregistrement précédent).', texte, r.numero));
    elsif r.hash <> r.calcule or not r.contenu_ok then e := e || jsonb_build_object('chaine', p_chaine, 'numero', r.numero, 'id', r.id, 'message', format('%s n°%s : contenu modifié (empreinte différente).', texte, r.numero));
    elsif r.signature <> caisse_signer(p_owner, r.hash) then e := e || jsonb_build_object('chaine', p_chaine, 'numero', r.numero, 'id', r.id, 'message', format('%s n°%s : signature HMAC invalide.', texte, r.numero)); end if;
    prec := r.hash; attendu := r.numero + 1;
  end loop;
  return jsonb_build_object('nb', nb, 'ruptures', e, 'suite', case when nb >= p_limite then dernier end);
end $$;

-- Fin de la vérification : compteurs et signatures en attente
create or replace function public.caisse_verifier_fin(p_owner uuid) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare e jsonb := '[]'; al jsonb := '[]'; cp caisse_compteurs; n int := 0; vieux timestamptz;
begin
  if exists (select 1 from caisse_scellement where id = 1 and actif) then
    select count(*), min(le) into n, vieux from (
      select t.cree_le le from caisse_tickets t left join caisse_sceaux s on s.owner_id = p_owner and s.chaine = 'ticket' and s.numero = t.numero where t.owner_id = p_owner and s.id is null
      union all select z.cree_le from caisse_clotures z left join caisse_sceaux s on s.owner_id = p_owner and s.chaine = 'cloture' and s.numero = z.numero where z.owner_id = p_owner and s.id is null
      union all select j.cree_le from caisse_journal j left join caisse_sceaux s on s.owner_id = p_owner and s.chaine = 'journal' and s.numero = j.numero where j.owner_id = p_owner and s.id is null) q;
    if n > 0 then
      al := al || jsonb_build_object('message', format('%s enregistrement(s) pas encore signé(s) par le service de signature (le plus ancien : %s).', n, caisse_horodatage(vieux)), 'grave', vieux < now() - interval '1 hour');
      if vieux < now() - interval '1 hour' then
        e := e || jsonb_build_object('chaine', 'sceaux', 'numero', null, 'id', null, 'message', format('Signature ECDSA en retard de plus d''une heure (%s enregistrement(s)) : vérifier le service de signature.', n)); end if;
    end if;
  else
    al := al || jsonb_build_object('message', 'Service de signature ECDSA pas encore appairé : seule la signature HMAC interne protège les enregistrements.', 'grave', true);
  end if;
  select * into cp from caisse_compteurs where owner_id = p_owner;
  if cp.owner_id is not null then
    if cp.ticket_num <> coalesce((select max(numero) from caisse_tickets where owner_id = p_owner), 0) then e := e || jsonb_build_object('chaine', 'compteurs', 'message', 'Compteur de tickets incohérent.'); end if;
    if cp.journal_num <> coalesce((select max(numero) from caisse_journal where owner_id = p_owner), 0) then e := e || jsonb_build_object('chaine', 'compteurs', 'message', 'Compteur du journal incohérent.'); end if;
  end if;
  return jsonb_build_object('ruptures', e, 'alertes', al, 'non_scelles', n, 'environnement', coalesce(caisse_env(), 'production'), 'verifie_le', caisse_horodatage(clock_timestamp()));
end $$;

-- Un morceau du dossier. p_partie : entete, tickets, journal, sceaux, archive, verif:<chaîne>, verif:fin.
-- p_max : dernier numéro au moment de l'en-tête (une vente faite pendant le téléchargement n'entre pas à moitié dans le dossier).
create or replace function public.caisse_dossier_morceau(p_owner uuid, p_partie text, p_debut date, p_fin date, p_apres bigint, p_max bigint, p_employe text, p_appareil text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare d date := coalesce(p_debut, (select min(jour) from caisse_tickets where owner_id = p_owner), current_date);
  f date := greatest(coalesce(p_fin, current_date), coalesce(p_debut, '2000-01-01'::date)); l jsonb; n bigint; ap bigint := coalesce(p_apres, 0); a caisse_archives; lim int;
begin
  if p_fin < p_debut then raise exception 'Période invalide.'; end if;
  if p_partie like 'verif:%' then
    if p_partie = 'verif:fin' then return caisse_verifier_fin(p_owner); end if;
    return caisse_verifier_page(p_owner, substr(p_partie, 7), ap, p_max, case p_partie when 'verif:archive' then 2 when 'verif:sceaux' then 4000 else 1000 end);
  end if;
  if p_partie = 'entete' then
    return jsonb_build_object(
      'logiciel', 'Caisse du Bistrot', 'version_fiscale', '16', 'genere_le', caisse_horodatage(clock_timestamp()), 'genere_par', coalesce(p_employe, ''), 'appareil', coalesce(p_appareil, ''),
      'periode', jsonb_build_object('debut', d, 'fin', f),
      'max', (select jsonb_build_object('ticket', ticket_num, 'journal', journal_num, 'cloture', cloture_num, 'archive', archive_num,
          'export', (select coalesce(max(numero), 0) from caisse_exports where owner_id = p_owner)) from caisse_compteurs where owner_id = p_owner),
      'export', caisse_contenu_archive(p_owner, 'annee', d, f) - 'archives_mensuelles' || jsonb_build_object('type', 'periode', 'notice', caisse_notice_archive(),
        'fermetures', (select coalesce(jsonb_agg(to_jsonb(x) - 'owner_id' order by numero), '[]'::jsonb) from caisse_fermetures x where owner_id = p_owner and jour between d and f),
        'ouvertures', (select coalesce(jsonb_agg(to_jsonb(x) - 'owner_id' order by numero), '[]'::jsonb) from caisse_ouvertures x where owner_id = p_owner and jour between d and f),
        'archives', (select coalesce(jsonb_agg(jsonb_build_object('numero', numero, 'type', type, 'debut', debut, 'fin', fin, 'cree_le', cree_le,
            'empreinte', empreinte, 'hash_precedent', hash_precedent, 'hash', hash, 'signature', signature) order by numero), '[]'::jsonb) from caisse_archives where owner_id = p_owner),
        'catalogue', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'nom', c.nom, 'prix', c.prix, 'tva', c.tva, 'actif', c.actif,
            'categorie', (select nom from caisse_categories k where k.id = c.categorie_id)) order by c.nom), '[]'::jsonb) from caisse_articles c where c.owner_id = p_owner),
        'description', jsonb_build_object(
          'tickets', 'Tickets de vente et avoirs : numéro continu, horodatage (UTC), lignes, totaux HT/TVA/TTC par taux, règlements, grand total perpétuel (cumul), chaînage SHA-256 (hash_precedent → hash) et signature HMAC-SHA256.',
          'journal', 'Journal des événements techniques (JET) chaîné et signé : connexions, annulations, avoirs, remises, ouvertures de tiroir, duplicatas, clôtures, archives, changements de prix et de paramètres.',
          'clotures', 'Clôtures journalières, mensuelles et annuelles figées, chaînées et signées, avec cumul perpétuel.',
          'fermetures', 'Fermetures de caisse (comptage du tiroir, écarts) — inaltérables, empreinte au journal.',
          'ouvertures', 'Ouvertures de caisse (fond compté) — inaltérables, empreinte au journal.',
          'archives', 'Archives périodiques inaltérables : sha256(contenu) = empreinte, chaînage et signature.')),
      'cles_publiques', (select coalesce(jsonb_agg(jsonb_build_object('cle_id', cle_id, 'algorithme', algorithme, 'pem', pem, 'recue_le', caisse_horodatage(recue_le))), '[]'::jsonb) from caisse_cles_publiques),
      'exports', (select coalesce(jsonb_agg(jsonb_build_object('numero', e.numero, 'cree_le', caisse_horodatage(e.cree_le), 'nom', e.nom, 'empreinte', e.empreinte,
          'fichiers', e.fichiers, 'debut', e.debut, 'fin', e.fin, 'genere_par', e.genere_par, 'appareil', e.appareil_nom, 'archive_hash', e.archive_hash,
          'hash_precedent', e.hash_precedent, 'hash', e.hash, 'signature_hmac_sha256', e.signature) order by e.numero), '[]'::jsonb) from caisse_exports e where e.owner_id = p_owner));
  elsif p_partie = 'tickets' then
    lim := 700;
    select coalesce(jsonb_agg(to_jsonb(t) - 'owner_id' order by t.numero), '[]'::jsonb), max(t.numero) into l, n from (select * from caisse_tickets where owner_id = p_owner and jour between d and f
      and numero > ap and numero <= coalesce(p_max, 9e18) order by numero limit lim) t;
  elsif p_partie = 'journal' then
    lim := 1500;
    -- même découpage que les archives : la journée d'un événement est celle de caisse_jour
    select coalesce(jsonb_agg(to_jsonb(j) - 'owner_id' order by j.numero), '[]'::jsonb), max(j.numero) into l, n from (select * from caisse_journal where owner_id = p_owner
      and cree_le between ((d - 2)::timestamp at time zone 'Europe/Paris') and ((f + 3)::timestamp at time zone 'Europe/Paris')
      and numero > ap and numero <= coalesce(p_max, 9e18) and caisse_jour(p_owner, cree_le) between d and f + 1 order by numero limit lim) j;
  elsif p_partie = 'sceaux' then
    lim := 3000;
    select coalesce(jsonb_agg(jsonb_build_object('chaine', s.chaine, 'numero', s.numero, 'hash', s.hash, 'signature_der_base64', s.signature,
        'cle_id', s.cle_id, 'scelle_le', s.scelle_le, 'message_signe', caisse_message_sceau(p_owner, s.chaine, s.numero, s.hash)) order by s.id), '[]'::jsonb), max(s.id)
      into l, n from (select * from caisse_sceaux where owner_id = p_owner and id > ap order by id limit lim) s;
  elsif p_partie = 'archive' then
    select * into a from caisse_archives where owner_id = p_owner and numero > ap and numero <= coalesce(p_max, 9e18) order by numero limit 1;
    if a.id is null then return jsonb_build_object('lignes', '[]'::jsonb, 'suite', null); end if;
    return jsonb_build_object('suite', a.numero, 'lignes', jsonb_build_array(jsonb_build_object('numero', a.numero, 'type', a.type, 'debut', a.debut, 'fin', a.fin,
      'cree_le', caisse_horodatage(a.cree_le), 'contenu', a.contenu, 'empreinte_sha256', a.empreinte, 'hash_precedent', a.hash_precedent, 'hash', a.hash, 'signature_hmac_sha256', a.signature,
      'verification', 'sha256(contenu) doit être égal à empreinte_sha256 ; sceau ECDSA dans csv/sceaux.csv (chaîne archive).')));
  else raise exception 'Morceau inconnu.'; end if;
  return jsonb_build_object('lignes', l, 'suite', case when jsonb_array_length(l) >= lim then n end);
end $$;

create or replace function public.caisse_dossier_partie_caisse(p_token text, p_op text, p_partie text, p_debut date, p_fin date, p_apres bigint, p_max bigint) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'controle_fiscal') then raise exception 'Ton profil ne permet pas de télécharger le dossier de contrôle fiscal.'; end if;
  return caisse_dossier_morceau(x.owner, p_partie, p_debut, p_fin, p_apres, p_max, x.employe_nom, x.appareil_nom)::json;
end $$;
create or replace function public.caisse_dossier_partie(p_partie text, p_debut date, p_fin date, p_apres bigint, p_max bigint) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare o uuid := public.mon_etablissement(); nom text;
begin
  if o is null or not (caisse_dossier_peut() or public.peut_gerer()) then raise exception 'Accès refusé : réservé au gérant, aux administrateurs et aux profils qui ont le droit « Contrôle fiscal ».'; end if;
  select coalesce((select trim(first_name || ' ' || left(last_name, 1)) from employees where user_id = auth.uid()), 'Gérant') into nom;
  return caisse_dossier_morceau(o, p_partie, p_debut, p_fin, p_apres, p_max, nom, 'Espace gérant')::json;
end $$;

-- Le téléchargement et le résultat de la vérification faite à l'écran sont inscrits au journal
create or replace function public.caisse_dossier_noter(p_owner uuid, p_code text, p_infos jsonb, p_employe text, p_appareil text) returns void
language plpgsql security definer set search_path = public as $$
declare n int := coalesce(jsonb_array_length(p_infos->'ruptures'), 0); i jsonb := jsonb_build_object('empreinte', left(p_infos->>'empreinte', 64), 'debut', p_infos->>'debut', 'fin', p_infos->>'fin',
  'tickets', p_infos->'tickets', 'ruptures', (select coalesce(jsonb_agg(v), '[]'::jsonb) from (select v from jsonb_array_elements(coalesce(p_infos->'ruptures', '[]'::jsonb)) v limit 50) q));
begin
  if p_code not in ('dossier_controle', 'export_fiscal', 'verification') then raise exception 'Événement inconnu.'; end if;
  perform caisse_journaliser(p_owner, case when p_code = 'verification' and n > 0 then 'verification_echec' else p_code end,
    left(case p_code when 'verification' then format('Vérification d''intégrité à l''écran : %s ticket(s) relus, %s anomalie(s)', p_infos->>'tickets', n)
      else format('%s du %s au %s (%s ticket(s), %s anomalie(s))', case p_code when 'dossier_controle' then 'Dossier pour contrôle fiscal' else 'Export fiscal' end,
        p_infos->>'debut', p_infos->>'fin', p_infos->>'tickets', n) end, 190), p_employe, p_appareil, i);
end $$;
create or replace function public.caisse_dossier_noter_caisse(p_token text, p_op text, p_code text, p_infos jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'controle_fiscal') then raise exception 'Accès refusé.'; end if;
  perform caisse_dossier_noter(x.owner, p_code, p_infos, x.employe_nom, x.appareil_nom);
end $$;
create or replace function public.caisse_dossier_noter_gerant(p_code text, p_infos jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement();
begin
  if o is null or not (caisse_dossier_peut() or public.peut_gerer()) then raise exception 'Accès refusé.'; end if;
  perform caisse_dossier_noter(o, p_code, p_infos, coalesce((select trim(first_name || ' ' || left(last_name, 1)) from employees where user_id = auth.uid()), 'Gérant'), 'Espace gérant');
end $$;

CREATE OR REPLACE FUNCTION public.caisse_controle_mensuel(p_code text, p_tests jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare proprio uuid := caisse_controle_proprio(p_code); p caisse_parametres; v jsonb; c jsonb := '[]'::jsonb;
  m_debut date; m_fin date; n int; a caisse_archives; ok_global boolean; dernier caisse_tickets;
  proteges text[] := array['caisse_tickets', 'caisse_journal', 'caisse_clotures', 'caisse_archives', 'caisse_secrets', 'caisse_environnement'];
  t text; manquants text[] := '{}'; ecritures text;
begin
  if proprio is null then raise exception 'Code de contrôle refusé.'; end if;
  select * into p from caisse_parametres where owner_id = proprio;
  m_debut := (date_trunc('month', caisse_jour(proprio, now())) - interval '1 month')::date;
  m_fin := (date_trunc('month', caisse_jour(proprio, now())) - interval '1 day')::date;
  -- Les périodes terminées sont clôturées (et archivées) si ce n'est pas déjà fait
  perform caisse_clotures_auto(proprio, caisse_jour(proprio, now()));
  v := coalesce((select resultat from caisse_verifications where owner_id = proprio and le > now() - interval '30 hours'), caisse_verifier_interne(proprio));   -- vérification de la nuit

  c := c || jsonb_build_object('point', 'Chaînage, signatures et numérotation continue (tickets, journal, clôtures, archives)',
    'ok', (v->>'ok')::boolean, 'detail', format('%s ticket(s), %s événement(s), %s clôture(s), %s archive(s) ; %s anomalie(s)',
      v->>'tickets', v->>'evenements', v->>'clotures', v->>'archives', jsonb_array_length(v->'erreurs')), 'erreurs', v->'erreurs');
  c := c || jsonb_build_object('point', 'Base déclarée « production »', 'ok', caisse_env() = 'production', 'detail', 'Environnement : ' || coalesce(caisse_env(), '?'));
  -- Protections actives (déclencheurs d'inaltérabilité non désactivés)
  foreach t in array proteges loop
    if not exists (select 1 from pg_trigger tg where tg.tgrelid = ('public.' || t)::regclass and not tg.tgisinternal
        and tg.tgenabled <> 'D' and tg.tgname like '%inalterable%') then manquants := manquants || t; end if;
  end loop;
  c := c || jsonb_build_object('point', 'Verrous d''inaltérabilité actifs (modification et suppression impossibles)',
    'ok', array_length(manquants, 1) is null, 'detail', case when array_length(manquants, 1) is null then 'Actifs sur ' || array_to_string(proteges, ', ')
      else 'DÉSACTIVÉS sur : ' || array_to_string(manquants, ', ') end);
  -- Aucun droit d'écriture pour l'application
  select string_agg(distinct table_name || ' (' || grantee || ')', ', ') into ecritures from information_schema.role_table_grants
    where table_schema = 'public' and grantee in ('anon', 'authenticated') and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
      and table_name = any(array['caisse_tickets', 'caisse_journal', 'caisse_clotures', 'caisse_archives', 'caisse_secrets', 'caisse_compteurs', 'caisse_fermetures', 'caisse_ouvertures']);
  c := c || jsonb_build_object('point', 'Aucun accès en écriture aux données fiscales depuis l''application', 'ok', ecritures is null,
    'detail', coalesce('Accès en écriture trouvés : ' || ecritures, 'Lecture seule pour l''application'));
  select count(*) into n from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and relname like 'caisse_%' and not relrowsecurity;
  c := c || jsonb_build_object('point', 'Sécurité par ligne (RLS) activée sur toutes les tables de la caisse', 'ok', n = 0, 'detail', n || ' table(s) sans RLS');
  -- Mois écoulé : clôtures et archive
  select count(*) into n from (select distinct jour from caisse_tickets where owner_id = proprio and jour between m_debut and m_fin) d
    where not exists (select 1 from caisse_clotures z where z.owner_id = proprio and z.type = 'jour' and z.debut = d.jour);
  c := c || jsonb_build_object('point', 'Clôtures journalières du mois écoulé', 'ok', n = 0, 'detail', case when n = 0 then 'Toutes présentes' else n || ' journée(s) sans clôture' end);
  if exists (select 1 from caisse_tickets where owner_id = proprio and jour between m_debut and m_fin) then
    c := c || jsonb_build_object('point', 'Clôture mensuelle du mois écoulé', 'ok',
      exists (select 1 from caisse_clotures where owner_id = proprio and type = 'mois' and debut = m_debut), 'detail', to_char(m_debut, 'MM/YYYY'));
    select * into a from caisse_archives where owner_id = proprio and type = 'mois' and debut = m_debut;
    c := c || jsonb_build_object('point', 'Archive mensuelle figée et intègre', 'ok', a.id is not null and a.empreinte = caisse_sha(a.contenu),
      'detail', case when a.id is null then 'Absente' else format('Archive n°%s, empreinte %s', a.numero, left(a.empreinte, 16)) end);
  else
    c := c || jsonb_build_object('point', 'Mois écoulé', 'ok', true, 'detail', 'Aucune vente en ' || to_char(m_debut, 'MM/YYYY') || ' : pas de clôture ni d''archive mensuelle attendue');
  end if;
  -- Avoirs : tous motivés et rattachés
  select count(*) into n from caisse_tickets where owner_id = proprio and type = 'avoir' and (coalesce(trim(motif), '') = '' or ticket_origine is null);
  c := c || jsonb_build_object('point', 'Avoirs avec motif et ticket d''origine', 'ok', n = 0, 'detail', case when n = 0 then 'Conformes' else n || ' avoir(s) incomplet(s)' end);
  -- Total perpétuel cohérent
  select * into dernier from caisse_tickets where owner_id = proprio order by numero desc limit 1;
  c := c || jsonb_build_object('point', 'Total perpétuel cohérent avec la somme des tickets', 'ok',
    dernier.id is null or dernier.cumul = (select coalesce(sum(total_ttc), 0) from caisse_tickets where owner_id = proprio),
    'detail', 'Total perpétuel : ' || coalesce(dernier.cumul, 0) || ' €');
  c := c || jsonb_build_object('point', 'Clé de signature présente', 'ok', exists (select 1 from caisse_secrets where owner_id = proprio), 'detail', 'HMAC-SHA256');
  c := c || jsonb_build_object('point', 'Tests automatisés (base de test)', 'ok', coalesce((p_tests->>'ok')::boolean, false),
    'detail', format('%s contrôle(s) réussi(s), %s en échec — version %s, commit %s', coalesce(p_tests->>'reussis', '?'), coalesce(p_tests->>'echecs', '?'),
      coalesce(p_tests->>'version', '?'), left(coalesce(p_tests->>'commit', '?'), 7)));
  c := c || jsonb_build_object('point', 'Adresse e-mail de l''établissement renseignée', 'ok', coalesce(p.email, '') <> '', 'detail', coalesce(nullif(p.email, ''), 'À renseigner dans l''espace gérant › Réglages'));

  select bool_and((x->>'ok')::boolean) into ok_global from jsonb_array_elements(c) x;
  perform caisse_journaliser(proprio, 'controle_mensuel', format('Contrôle fiscal mensuel : %s (%s point(s) en anomalie)',
      case when ok_global then 'tout est conforme aux contrôles' else 'ANOMALIES' end,
      (select count(*) from jsonb_array_elements(c) x where not (x->>'ok')::boolean)), '', 'Contrôle automatique',
    jsonb_build_object('controles', c, 'tests', p_tests));
  return json_build_object(
    'ok', ok_global, 'destinataire', nullif(p.email, ''), 'enseigne', p.enseigne, 'raison_sociale', p.raison_sociale, 'siret', p.siret,
    'mois', to_char(m_debut, 'YYYY-MM'), 'controle_le', caisse_horodatage(clock_timestamp()), 'controles', c,
    'chiffres_mois', (select jsonb_build_object('tickets', count(*) filter (where type = 'vente'), 'avoirs', count(*) filter (where type = 'avoir'),
        'total_ttc', coalesce(sum(total_ttc), 0)) from caisse_tickets where owner_id = proprio and jour between m_debut and m_fin),
    'archive', case when a.id is null or exists (select 1 from caisse_archives_envois e where e.archive_id = a.id) then null else
      json_build_object('id', a.id, 'numero', a.numero, 'debut', a.debut, 'fin', a.fin, 'contenu', a.contenu, 'empreinte_sha256', a.empreinte,
        'hash', a.hash, 'signature_hmac_sha256', a.signature, 'cree_le', caisse_horodatage(a.cree_le)) end);
end $function$;

-- ------------------------------------------------------------------ 10. Travaux de nuit, boutique, droits d'appel

-- Clôtures en retard (jour, mois, année) puis vérification complète : la nuit, sans limite de temps, avant l'arrivée de l'équipe
create or replace function public.caisse_nuit() returns integer
language plpgsql security definer set search_path = public, extensions as $$
declare o uuid; v jsonb; n int := 0;
begin
  for o in select owner_id from caisse_compteurs loop
    begin
      perform caisse_clotures_auto(o, caisse_jour(o, now()));
      v := caisse_verifier_interne(o);
      insert into caisse_verifications (owner_id, le, resultat) values (o, now(), v) on conflict (owner_id) do update set le = excluded.le, resultat = excluded.resultat;
      if not (v->>'ok')::boolean then
        perform caisse_journaliser(o, 'verification_echec', format('Vérification de la nuit : %s, %s anomalie(s)', v->>'resultat', jsonb_array_length(v->'ruptures')), '', 'Contrôle automatique',
          jsonb_build_object('ruptures', v->'ruptures'));
      end if;
      n := n + 1;
    exception when others then raise warning 'caisse_nuit : %', sqlerrm;
    end;
  end loop;
  return n;
end $$;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobname) from cron.job where jobname in ('caisse-nuit', 'caisse-fidelite');
    perform cron.schedule('caisse-nuit', '15 5 * * *', 'select public.caisse_nuit()');
    perform cron.schedule('caisse-fidelite', '*/5 * * * *', 'select public.caisse_fidelite_rattraper()');
  end if;
end $$;

-- Boutique : la commande est déjà payée en ligne, la remettre ne demande pas le droit « encaisser »
do $$ declare d text; begin
  if to_regprocedure('public.caisse_boutique_remettre(text, text, uuid, boolean)') is not null then
    d := pg_get_functiondef('public.caisse_boutique_remettre(text, text, uuid, boolean)'::regprocedure);
    if d not like '%caisse.deja_paye%' then
      execute replace(d, '  r := caisse_encaisser_lignes(', E'  perform set_config(''caisse.deja_paye'', ''1'', true);\n  r := caisse_encaisser_lignes(');
    end if;
  end if;
end $$;

do $$ declare f text; begin
  -- Fonctions internes : jamais appelables depuis un navigateur
  foreach f in array array['caisse_ouverture_non_fermee(uuid)', 'caisse_service_totaux(uuid, timestamptz)', 'caisse_service_attendu(jsonb, text)', 'caisse_ticket_annule(uuid)',
    'caisse_ticket_reste(uuid)', 'caisse_avoir_creer(uuid, uuid, text, text, jsonb, uuid, text, text)', 'caisse_fidelite_reprendre(uuid)', 'caisse_fidelite_rattraper()',
    'caisse_verifier_page(uuid, text, bigint, bigint, int)', 'caisse_verifier_fin(uuid)', 'caisse_dossier_morceau(uuid, text, date, date, bigint, bigint, text, text)',
    'caisse_dossier_noter(uuid, text, jsonb, text, text)', 'caisse_nuit()', 'caisse_bascule_en_service()', 'caisse_trace_article_supprime()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  -- Appels de la caisse (jeton d'appareil et code du salarié vérifiés par caisse_ctx)
  foreach f in array array['caisse_commande_ouvrir_cle(text, text, uuid, text, integer, uuid)', 'caisse_encaisser_cle(text, text, uuid, jsonb, jsonb, numeric, uuid)',
    'caisse_paiement_noter(text, text, uuid, jsonb)', 'caisse_avoir_lignes(text, text, uuid, text, text, jsonb)', 'caisse_fidelite_ticket(text, text, uuid)',
    'caisse_dossier_partie_caisse(text, text, text, date, date, bigint, bigint)', 'caisse_dossier_noter_caisse(text, text, text, jsonb)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
  -- Espace gérant
  foreach f in array array['caisse_avoir_lignes_gerant(uuid, text, text, jsonb)', 'caisse_dossier_partie(text, date, date, bigint, bigint)', 'caisse_dossier_noter_gerant(text, jsonb)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

select 'Caisse v32 : corrections de l''année simulée' as resultat;
