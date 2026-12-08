-- =====================================================================
-- Brigade — v2 : Brigade reliée à la caisse (à exécuter après brigade_v1.sql, ré-exécutable)
-- • Livraison pointée dans Brigade → entrée en stock dans la caisse, produit par produit.
--   Le lien se fait par la « Référence Brigade » du produit de stock, ou à défaut par son nom.
--   Les unités sont converties (kg ↔ g, L ↔ cl ↔ ml) ; une unité incompatible n'entre pas, Brigade le signale.
--   Une même facture n'entre qu'une fois en stock.
-- • Les ventes de la caisse alimentent Brigade (chiffre d'affaires HT par taux, couverts, ventes par produit)
--   à la place de l'import d'un fichier L'Addition.
-- Lecture seule pour les données fiscales de la caisse : rien n'est modifié dans les tickets.
-- =====================================================================

create table if not exists public.brigade_stock_factures (
  owner_id uuid not null references auth.users(id) on delete cascade,
  facture_id text not null check (char_length(facture_id) between 1 and 200),
  cree_le timestamptz not null default now(),
  resultat jsonb not null default '{}'::jsonb,
  primary key (owner_id, facture_id)
);
alter table public.brigade_stock_factures enable row level security;
revoke all on public.brigade_stock_factures from anon, authenticated;
grant select on public.brigade_stock_factures to authenticated;
drop policy if exists brigade_stock_factures_lire on public.brigade_stock_factures;
create policy brigade_stock_factures_lire on public.brigade_stock_factures for select to authenticated
  using (owner_id = public.mon_etablissement() and public.peut_gerer());

-- Nom comparable : minuscules, sans accents ni espaces superflus
create or replace function public.brigade_norm(t text) returns text
language sql immutable as $$
  select regexp_replace(lower(translate(trim(coalesce(t, '')),
    'àâäáãéèêëíìîïóòôöõúùûüçñœÀÂÄÁÃÉÈÊËÍÌÎÏÓÒÔÖÕÚÙÛÜÇÑŒ', 'aaaaaeeeeiiiiooooouuuucnoaaaaaeeeeiiiiooooouuuucno')), '\s+', ' ', 'g');
$$;

-- Unité ramenée à une famille et à un facteur (kg, L ou pièce)
create or replace function public.brigade_unite(u text, out famille text, out facteur numeric)
language sql immutable as $$
  select case
    when x in ('kg', 'kilo', 'kilos', 'kilogramme', 'kilogrammes') then 'kg'
    when x in ('g', 'gr', 'gramme', 'grammes') then 'kg'
    when x in ('l', 'litre', 'litres') then 'l'
    when x in ('cl', 'centilitre', 'centilitres') then 'l'
    when x in ('ml', 'millilitre', 'millilitres') then 'l'
    else 'piece' end,
  case
    when x in ('g', 'gr', 'gramme', 'grammes') then 0.001
    when x in ('cl', 'centilitre', 'centilitres') then 0.01
    when x in ('ml', 'millilitre', 'millilitres') then 0.001
    else 1 end
  from (select public.brigade_norm(u) as x) s;
$$;

-- Entrée en stock d'une livraison pointée dans Brigade
-- p_lignes : [{ "p": "Entrecôte", "qte": 4.2, "u": "kg" }, …]
create or replace function public.brigade_entree_stock(p_facture text, p_libelle text, p_lignes jsonb) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare
  proprio uuid := public.mon_etablissement(); l jsonb; s caisse_stock; q numeric; de record; vers record;
  entrees jsonb := '[]'; ignores jsonb := '[]'; deja brigade_stock_factures; qui text;
begin
  if proprio is null or not public.peut_gerer() then raise exception 'Accès refusé.'; end if;
  if coalesce(trim(p_facture), '') = '' then raise exception 'Facture inconnue.'; end if;
  select * into deja from brigade_stock_factures where owner_id = proprio and facture_id = p_facture;
  if deja.facture_id is not null then return (deja.resultat || jsonb_build_object('deja', true))::json; end if;
  select coalesce(nullif(trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')), ''), 'Brigade') into qui
    from employees e where e.id = public.mon_employe_id();
  for l in select * from jsonb_array_elements(coalesce(p_lignes, '[]'::jsonb)) loop
    q := nullif(l->>'qte', '')::numeric;
    if q is null or q <= 0 then continue; end if;
    select * into s from caisse_stock c where c.owner_id = proprio and c.actif
      and (public.brigade_norm(c.ref_externe) = public.brigade_norm(l->>'p')
        or (coalesce(c.ref_externe, '') = '' and public.brigade_norm(c.nom) = public.brigade_norm(l->>'p')))
      order by (coalesce(c.ref_externe, '') <> '') desc limit 1;
    if s.id is null then
      ignores := ignores || jsonb_build_object('p', l->>'p', 'raison', 'pas de produit de stock à ce nom');
      continue;
    end if;
    select * into de from public.brigade_unite(l->>'u');
    select * into vers from public.brigade_unite(s.unite);
    if de.famille <> vers.famille then
      ignores := ignores || jsonb_build_object('p', l->>'p', 'raison', format('unité différente (%s sur la facture, %s dans la caisse)', l->>'u', s.unite));
      continue;
    end if;
    q := round(q * de.facteur / vers.facteur, 4);
    perform caisse_stock_bouger(s.id, q, 'facture', coalesce(nullif(p_libelle, ''), 'Livraison') , coalesce(qui, 'Brigade'));
    entrees := entrees || jsonb_build_object('p', l->>'p', 'stock', s.nom, 'qte', q, 'unite', s.unite);
  end loop;
  insert into brigade_stock_factures (owner_id, facture_id, resultat)
    values (proprio, p_facture, jsonb_build_object('entrees', entrees, 'ignores', ignores));
  return json_build_object('entrees', entrees, 'ignores', ignores, 'deja', false);
end $$;

-- Ventes de la caisse pour Brigade : par jour (CA HT par taux, couverts) et par mois (ventes par produit)
create or replace function public.brigade_ventes_caisse(p_debut date, p_fin date) returns json
language plpgsql stable security definer set search_path = public, extensions as $$
declare proprio uuid := public.mon_etablissement();
begin
  if proprio is null or not public.peut_gerer() then raise exception 'Accès refusé.'; end if;
  if p_fin < p_debut or p_fin - p_debut > 400 then raise exception 'Période invalide.'; end if;
  return json_build_object(
    'jours', (select coalesce(json_agg(j order by j.d), '[]'::json) from (
      select t.jour as d,
        round(sum(case when (x->>'taux')::numeric < 7 then (x->>'ht')::numeric else 0 end), 2) as ht55,
        round(sum(case when (x->>'taux')::numeric >= 7 and (x->>'taux')::numeric < 15 then (x->>'ht')::numeric else 0 end), 2) as ht10,
        round(sum(case when (x->>'taux')::numeric >= 15 then (x->>'ht')::numeric else 0 end), 2) as ht20,
        (select coalesce(sum(t2.couverts), 0) from caisse_tickets t2 where t2.owner_id = proprio and t2.jour = t.jour and t2.type = 'vente') as couverts
      from caisse_tickets t cross join jsonb_array_elements(t.detail_tva) x
      where t.owner_id = proprio and t.jour between p_debut and p_fin
      group by t.jour) j),
    'produits', (select coalesce(json_agg(mm order by mm.m), '[]'::json) from (
      select p.m, json_agg(json_build_object('p', p.libelle, 'c', p.categorie, 'q', p.q, 'ht', p.ht) order by p.ht desc) as items
      from (
        select to_char(t.jour, 'YYYY-MM') as m, l->>'libelle' as libelle,
          coalesce((select k.nom from caisse_articles a join caisse_categories k on k.id = a.categorie_id
                    where a.owner_id = proprio and a.nom = l->>'libelle' limit 1), '') as categorie,
          sum(coalesce((l->>'quantite')::numeric, 1)) as q,            -- les avoirs ont des quantités et montants négatifs
          round(sum(coalesce((l->>'montant_ht')::numeric, 0)), 2) as ht
        from caisse_tickets t cross join jsonb_array_elements(t.lignes) l
        where t.owner_id = proprio and t.jour between p_debut and p_fin
        group by 1, 2, 3) p
      group by p.m) mm)
  );
end $$;

revoke all on function public.brigade_entree_stock(text, text, jsonb), public.brigade_ventes_caisse(date, date) from public, anon;
grant execute on function public.brigade_entree_stock(text, text, jsonb), public.brigade_ventes_caisse(date, date) to authenticated;

select 'Brigade v2 installée : livraisons → stock de la caisse, ventes de la caisse → Brigade' as resultat;
