-- ======================================================================
-- Le Bistrot — DOCUMENTS (GED) v2 : fournisseurs, échéances et alertes « facture à payer » — à exécuter après ged_v1.sql et brigade_v1.sql, ré-exécutable
-- • Une seule fiche par fournisseur, partagée avec Brigade (brigade_docs, col « fournisseurs ») : coordonnées, jours de commande, délai de paiement
-- • Échéance d'une facture : date fixée à la main, sinon délai du fournisseur, sinon date lue sur la facture, sinon 30 jours
-- • Alerte dans la cloche de Schedule (gérant et administrateurs) : quelques jours avant, le jour même, puis chaque semaine de retard
-- • Aucune coordonnée bancaire n'est gardée ; aucun paiement n'est fait par l'appli. Rien n'est modifié dans Brigade ni dans les fichiers.
-- Délais légaux (Code de commerce, L441-10 et L441-11) : simples repères, la date de facture tient lieu de date de livraison.
-- ======================================================================
alter table public.ged_documents add column if not exists echeance date;      -- lue sur la facture

create table if not exists public.ged_paiements (
  owner_id uuid not null references auth.users(id) on delete cascade,
  ref text not null check (char_length(ref) between 1 and 200),               -- facture de Brigade, sinon document
  paye_le date,
  echeance date,                                                              -- fixée à la main
  maj_le timestamptz not null default now(),
  maj_par uuid default auth.uid(),
  primary key (owner_id, ref)
);
alter table public.ged_paiements enable row level security;
revoke all on public.ged_paiements from anon, authenticated;                  -- seulement par les fonctions ci-dessous

create or replace function public.ged_fin_mois(d date) returns date language sql immutable as $$ select (date_trunc('month', d) + interval '1 month - 1 day')::date $$;
create or replace function public.ged_fin_decade(d date) returns date language sql immutable as $$
  select case when extract(day from d) <= 10 then date_trunc('month', d)::date + 9 when extract(day from d) <= 20 then date_trunc('month', d)::date + 19 else public.ged_fin_mois(d) end $$;
create or replace function public.ged_echeance(p_date date, p_jours int, p_base text) returns date language sql immutable as $$
  select case p_base when 'fin_mois' then public.ged_fin_mois(p_date) + p_jours when 'jours_fin_mois' then public.ged_fin_mois(p_date + p_jours)
    when 'decade' then public.ged_fin_decade(p_date) + p_jours else p_date + p_jours end $$;
create or replace function public.ged_echeance_legale(p_date date, p_famille text) returns date language sql immutable as $$
  select case p_famille when 'viande' then p_date + 20 when 'perissable' then public.ged_fin_decade(p_date) + 30 when 'alcool' then public.ged_fin_mois(p_date) + 30
    else greatest(p_date + 60, public.ged_fin_mois(p_date) + 45, public.ged_fin_mois(p_date + 45)) end $$;

-- Toutes les factures et tous les avoirs d'un établissement, avec leur échéance (interne)
create or replace function public.ged_factures(p_owner uuid) returns table (ref text, doc_id uuid, type text, fournisseur_id text, fournisseur text, numero text, date_doc date,
  ht numeric, ttc numeric, recue_le date, echeance date, origine text, legale date, mode text, avant int, paye_le date, litige numeric)
language sql stable security definer set search_path = public as $$
  with four as (select b.id, b.data, lower(trim(b.data->>'nom')) as cle from brigade_docs b where b.owner_id = p_owner and b.col = 'fournisseurs' and coalesce(b.data->>'nom', '') <> ''),
  x as (
    -- une facture de plusieurs pages (plusieurs fichiers) ne compte qu'une fois
    select * from (select distinct on (coalesce(d.brigade_facture_id, d.id::text)) coalesce(d.brigade_facture_id, d.id::text) as ref, d.id as doc_id, d.type, d.fournisseur_id, d.fournisseur, d.numero,
        coalesce(d.date_doc, d.cree_le::date) as date_doc, d.montant_ht as ht, d.montant_ttc as ttc, d.cree_le::date as recue_le, d.echeance as lue
      from ged_documents d where d.owner_id = p_owner and d.type in ('facture', 'avoir') order by coalesce(d.brigade_facture_id, d.id::text), d.cree_le) u
    union all
    -- facture saisie à la main dans Brigade, sans fichier
    select b.id, null, 'facture', coalesce(b.data->>'f', ''), coalesce(b.data->>'fn', ''), coalesce(b.data->>'num', ''),
      case when b.data->>'d' ~ '^\d{4}-\d{2}-\d{2}$' then (b.data->>'d')::date else b.maj_le::date end,
      case when jsonb_typeof(b.data->'totalDoc') = 'number' then (b.data->>'totalDoc')::numeric when jsonb_typeof(b.data->'total') = 'number' then (b.data->>'total')::numeric end,
      case when jsonb_typeof(b.data->'ttc') = 'number' then (b.data->>'ttc')::numeric end,
      case when jsonb_typeof(b.data->'at') = 'number' then least(b.maj_le, to_timestamp((b.data->>'at')::numeric / 1000))::date else b.maj_le::date end,
      case when b.data->>'echeance' ~ '^\d{4}-\d{2}-\d{2}$' then (b.data->>'echeance')::date end
    from brigade_docs b where b.owner_id = p_owner and b.col = 'data/users/' || p_owner || '/compta/factures'
      and not exists (select 1 from ged_documents d where d.owner_id = p_owner and d.brigade_facture_id = b.id)
  ),
  y as (
    select x.*, coalesce(f.id, x.fournisseur_id) as fid, coalesce(f.data->>'nom', nullif(x.fournisseur, ''), 'Fournisseur à préciser') as fnom, f.data as fd, p.paye_le as paye, p.echeance as fixee
    from x left join lateral (select * from four where four.id = x.fournisseur_id or four.cle = lower(trim(x.fournisseur)) order by (four.id = x.fournisseur_id) desc, four.id limit 1) f on true
      left join ged_paiements p on p.owner_id = p_owner and p.ref = x.ref
  ),
  z as (
    select y.*, coalesce(y.fd->>'paiement', '') as md, (y.fd->>'delai')::int as delai,
      case when y.fixee is not null then y.fixee when y.fd->>'paiement' = 'comptant' then y.date_doc
        when y.fd->>'delai' is not null then public.ged_echeance(y.date_doc, (y.fd->>'delai')::int, y.fd->>'delai_base') else coalesce(y.lue, y.date_doc + 30) end as ech
    from y
  )
  select z.ref, z.doc_id, z.type, coalesce(z.fid, ''), z.fnom, z.numero, z.date_doc, z.ht, z.ttc, z.recue_le, z.ech,
    case when z.fixee is not null then 'main' when z.md = 'comptant' then 'comptant' when z.delai is not null then 'fournisseur' when z.lue is not null then 'facture' else 'defaut' end,
    public.ged_echeance_legale(z.date_doc, z.fd->>'famille'), z.md, coalesce((z.fd->>'avant')::int, 5),
    -- payé comptant : réglé à l'achat ; prélèvement : réglé une fois la date passée
    coalesce(z.paye, case when z.type = 'facture' and z.md = 'comptant' then z.date_doc when z.type = 'facture' and z.md = 'prelevement' and z.ech < (now() at time zone 'Europe/Paris')::date then z.ech end),
    (select sum((l.data->>'montant')::numeric) from brigade_docs l where l.owner_id = p_owner and l.col = 'data/users/' || p_owner || '/compta/litiges' and l.data->>'factureId' = z.ref
      and l.data->>'statut' in ('ouvert', 'relance') and jsonb_typeof(l.data->'montant') = 'number')
  from z;
$$;

create or replace function public.ged_a_payer() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); j date := (now() at time zone 'Europe/Paris')::date;
begin
  if o is null or not public.acces_appli('documents') then raise exception 'Documents : accès réservé (case « Documents » de l''Espace gérant › Accès équipe).'; end if;
  return jsonb_build_object('jour', j, 'factures', (select coalesce(jsonb_agg(to_jsonb(f) order by f.echeance, f.fournisseur), '[]')
    from public.ged_factures(o) f where f.paye_le is null or f.paye_le >= j - 60));
end $$;

create or replace function public.ged_payer(p_refs text[], p_le date) returns int language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); n int;
begin
  if o is null or not public.acces_appli('documents') then raise exception 'Documents : accès réservé.'; end if;
  if p_le > (now() at time zone 'Europe/Paris')::date then raise exception 'La date de paiement ne peut pas être dans le futur.'; end if;
  insert into ged_paiements (owner_id, ref, paye_le) select o, f.ref, p_le from public.ged_factures(o) f where f.ref = any (p_refs)
    on conflict (owner_id, ref) do update set paye_le = excluded.paye_le, maj_le = now(), maj_par = auth.uid();
  get diagnostics n = row_count; return n;
end $$;

create or replace function public.ged_echeance_fixer(p_ref text, p_date date) returns void language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement();
begin
  if o is null or not public.acces_appli('documents') then raise exception 'Documents : accès réservé.'; end if;
  if not exists (select 1 from public.ged_factures(o) f where f.ref = p_ref) then raise exception 'Facture introuvable.'; end if;
  insert into ged_paiements (owner_id, ref, echeance) values (o, p_ref, p_date)
    on conflict (owner_id, ref) do update set echeance = excluded.echeance, maj_le = now(), maj_par = auth.uid();
end $$;

-- Fiches fournisseurs (celles de Brigade), et noms lus sur les documents qui n'ont pas encore de fiche
create or replace function public.ged_fournisseurs() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare o uuid := public.mon_etablissement();
begin
  if o is null or not public.acces_appli('documents') then raise exception 'Documents : accès réservé (case « Documents » de l''Espace gérant › Accès équipe).'; end if;
  return (
    with f as (select b.id, b.data, lower(trim(b.data->>'nom')) as cle from brigade_docs b where b.owner_id = o and b.col = 'fournisseurs' and coalesce(b.data->>'nom', '') <> ''),
    d as (select coalesce((select f.id from f where f.id = g.fournisseur_id or f.cle = lower(trim(g.fournisseur)) order by (f.id = g.fournisseur_id) desc, f.id limit 1), '') as id, trim(g.fournisseur) as nom, coalesce(g.date_doc, g.cree_le::date) as j
      from ged_documents g where g.owner_id = o and trim(g.fournisseur) <> ''),
    l as (
      select f.id, f.data->>'nom' as nom, f.data - 'by' - 'at' as fiche, (select count(*) from d where d.id = f.id) as n, (select max(j) from d where d.id = f.id) as dernier from f
      union all select '', min(d.nom), null, count(*), max(d.j) from d where d.id = '' group by lower(d.nom)
    ),
    p as (select fournisseur_id, lower(fournisseur) as cle, sum(coalesce(ttc, ht)) as du, min(echeance) as prochaine, count(*) as nb from public.ged_factures(o)
      where type = 'facture' and paye_le is null and echeance >= recue_le - 30 group by 1, 2)
    select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'nom', l.nom, 'fiche', l.fiche, 'documents', l.n, 'dernier', l.dernier,
        'du', (select sum(p.du) from p where case when l.id <> '' then p.fournisseur_id = l.id else p.cle = lower(l.nom) end),
        'prochaine', (select min(p.prochaine) from p where case when l.id <> '' then p.fournisseur_id = l.id else p.cle = lower(l.nom) end)) order by lower(l.nom)), '[]') from l);
end $$;

create or replace function public.ged_fournisseur_enregistrer(p_id text, p jsonb) returns text language plpgsql security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); i text := coalesce(p_id, ''); nv jsonb := '{}'; k text; ancien jsonb; v text; nm text := left(trim(coalesce(p->>'nom', '')), 120);
begin
  if o is null or not public.acces_appli('documents') then raise exception 'Documents : accès réservé.'; end if;
  if nm = '' then raise exception 'Indique le nom du fournisseur.'; end if;
  if i <> '' then
    select data into ancien from brigade_docs where owner_id = o and col = 'fournisseurs' and id = i for update;
    if ancien is null then raise exception 'Fournisseur introuvable.'; end if;
  end if;
  if exists (select 1 from brigade_docs where owner_id = o and col = 'fournisseurs' and id <> i and lower(trim(data->>'nom')) = lower(nm) and coalesce(lower(trim(data->>'ville')), '') = coalesce(lower(trim(p->>'ville')), '')) then
    raise exception 'Ce fournisseur a déjà une fiche.'; end if;
  foreach k in array array['ville', 'interlocuteur', 'tel', 'email', 'adresse', 'client', 'heure_commande', 'notes'] loop
    nv := nv || jsonb_build_object(k, left(trim(coalesce(p->>k, '')), case when k = 'notes' then 1000 else 200 end)); end loop;
  nv := nv || jsonb_build_object('nom', nm, 'contact', nv->>'tel');   -- Brigade lit le téléphone dans « contact »
  v := coalesce(p->>'famille', ''); if v not in ('', 'viande', 'perissable', 'alcool', 'autre') then raise exception 'Famille inconnue.'; end if; nv := nv || jsonb_build_object('famille', v);
  v := coalesce(p->>'paiement', ''); if v not in ('', 'virement', 'prelevement', 'cheque', 'carte', 'comptant') then raise exception 'Mode de paiement inconnu.'; end if; nv := nv || jsonb_build_object('paiement', v);
  v := coalesce(nullif(p->>'delai_base', ''), 'facture'); if v not in ('facture', 'fin_mois', 'jours_fin_mois', 'decade') then raise exception 'Départ du délai inconnu.'; end if; nv := nv || jsonb_build_object('delai_base', v);
  foreach k in array array['delai', 'avant', 'minimum'] loop
    v := p->>k;
    if coalesce(v, '') = '' then nv := nv || jsonb_build_object(k, null); continue; end if;
    if v !~ '^\d{1,6}(\.\d{1,2})?$' or (k <> 'minimum' and (v !~ '^\d{1,3}$' or v::int > case when k = 'delai' then 120 else 30 end)) then raise exception 'Nombre incorrect : %.', case k when 'delai' then 'délai de paiement' when 'avant' then 'jours avant l''alerte' else 'minimum de commande' end; end if;
    nv := nv || jsonb_build_object(k, v::numeric);
  end loop;
  foreach k in array array['jours_commande', 'jours_livraison'] loop
    nv := nv || jsonb_build_object(k, (select coalesce(jsonb_agg(distinct j order by j), '[]') from (select x::int as j from jsonb_array_elements_text(case when jsonb_typeof(p->k) = 'array' then p->k else '[]' end) x where x ~ '^[1-7]$') q)); end loop;
  if i = '' then
    i := trim(both '-' from regexp_replace(lower(nm), '[^a-z0-9]+', '-', 'g')) || '--' || left(md5(random()::text || clock_timestamp()), 8);
    nv := jsonb_build_object('type', 'Autre', 'by', o, 'at', floor(extract(epoch from now()) * 1000)) || nv;
  end if;
  insert into brigade_docs (owner_id, col, id, data, maj_le) values (o, 'fournisseurs', i, coalesce(ancien, '{}') || nv, now())
    on conflict (owner_id, col, id) do update set data = excluded.data, maj_le = excluded.maj_le;
  -- les documents suivent la fiche (nom corrigé, ou fournisseur reconnu par son nom)
  update ged_documents set fournisseur = nm, fournisseur_id = i where owner_id = o and (fournisseur_id = i or (fournisseur_id = '' and lower(trim(fournisseur)) in (lower(nm), lower(trim(coalesce(ancien->>'nom', nm))))))
    and (fournisseur, fournisseur_id) is distinct from (nm, i);
  return i;
end $$;

-- ------------------------------------------------------------------ Alertes (cloche et notifications de Schedule)
-- Montants : gérant et administrateurs seulement
do $$ begin
  if to_regprocedure('public.alerte_admin_seul(text)') is not null then
    execute $f$create or replace function public.alerte_admin_seul(p_type text) returns boolean language sql immutable as $q$ select p_type in ('titre_sejour', 'fin_contrat', 'periode_essai', 'facture_payer'); $q$ $f$;
  end if;
end $$;

create or replace function public.ged_alertes_factures() returns int language plpgsql security definer set search_path = public as $$
declare w record; r record; j date := (now() at time zone 'Europe/Paris')::date; n int := 0; k int; quoi text; quand text;
begin
  if to_regprocedure('public.alerte_creer(uuid, text, uuid, text, text, text, text)') is null then return 0; end if;
  for w in select owner_id from ged_documents union select owner_id from brigade_docs where col like 'data/users/%/compta/factures' loop
    begin
      for r in
        select fournisseur, echeance, mode, count(*) as nb, round(sum(coalesce(ttc, ht)), 2) as total, bool_and(ttc is not null) as en_ttc, max(recue_le) as derniere, sum(coalesce(litige, 0)) as litige, min(numero) as numero
        from public.ged_factures(w.owner_id) f
        where f.type = 'facture' and f.paye_le is null and j >= f.echeance - f.avant and f.echeance >= f.recue_le - 30   -- anciennes factures importées : pas d'alerte
        group by fournisseur, fournisseur_id, echeance, mode
      loop
        quoi := case when r.nb > 1 then r.nb || ' factures' when r.numero <> '' then 'facture n° ' || r.numero else 'facture' end
          || case when r.total is not null then ', ' || replace(to_char(r.total, 'FM999999990.00'), '.', ',') || ' €' || case when r.en_ttc then ' TTC' else ' (HT)' end else '' end;
        quand := case when r.echeance = j then 'aujourd''hui' when r.echeance = j + 1 then 'demain' when r.echeance > j then 'avant le ' || to_char(r.echeance, 'DD/MM/YYYY') else 'en retard depuis le ' || to_char(r.echeance, 'DD/MM/YYYY') end;
        execute 'select public.alerte_creer($1, ''facture_payer'', null, $2, $3, ''factures'', $4)' into k using w.owner_id,
          left(case when r.mode = 'prelevement' then 'Prélèvement ' || quand || ' : ' when r.echeance < j then 'Facture en retard : ' else 'À payer ' || quand || ' : ' end || r.fournisseur, 140),
          left(quoi || case when r.echeance < j then ', ' || quand else '' end || '.' || case when r.litige > 0 then ' Litige en cours : ' || replace(to_char(r.litige, 'FM999999990.00'), '.', ',') || ' €, vérifie avant de payer.' else '' end, 300),
          'facture-' || md5(r.fournisseur || r.echeance || r.mode || r.derniere) || '-' || case when r.echeance > j then 'avant' when r.echeance = j then 'jour' else 'retard' || (j - r.echeance - 1) / 7 end;
        n := n + coalesce(k, 0);
      end loop;
    exception when others then raise warning 'Factures à payer : %', sqlerrm;   -- un établissement en erreur ne bloque pas les autres
    end;
  end loop;
  if n > 0 and to_regprocedure('public.alertes_pousser()') is not null then execute 'select public.alertes_pousser()'; end if;
  return n;
end $$;

revoke all on function public.ged_factures(uuid), public.ged_alertes_factures(), public.ged_a_payer(), public.ged_payer(text[], date), public.ged_echeance_fixer(text, date),
  public.ged_fournisseurs(), public.ged_fournisseur_enregistrer(text, jsonb) from public, anon, authenticated;
grant execute on function public.ged_a_payer(), public.ged_payer(text[], date), public.ged_echeance_fixer(text, date), public.ged_fournisseurs(), public.ged_fournisseur_enregistrer(text, jsonb) to authenticated;

-- Chaque matin (8 h l'hiver, 9 h l'été)
do $$ begin
  if exists (select 1 from information_schema.schemata where schema_name = 'cron') then
    execute $c$select cron.schedule('ged-factures', '0 7 * * *', 'select public.ged_alertes_factures()')$c$;
  end if;
end $$;

select 'Documents (GED) v2 installé : fournisseurs et factures à payer' as resultat;
