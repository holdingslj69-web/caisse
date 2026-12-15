-- =====================================================================
-- Caisse du Bistrot — v25 : registre par journée (journal, notes, ouverture, clôture) et recherche d'une note
-- À exécuter après caisse_v24.sql (ré-exécutable).
-- Espace gérant › Journal : un journal par journée ouverte, rangé Année › Mois › Journée.
-- Ce script ne fait que LIRE les données fiscales (tickets, journal, clôtures, ouvertures) : rien n'est modifié.
-- Seul ajout : réimprimer une note depuis l'espace gérant crée un « duplicata » inscrit au journal (obligatoire).
-- =====================================================================

-- Journée d'un événement du journal : celle de la dernière ouverture (journée ou service) avant lui ;
-- après la clôture Z de cette journée (ou sans ouverture), la journée comptable naturelle.
create or replace function public.caisse_journee_de(p_owner uuid, p_ts timestamptz) returns date
language plpgsql stable security definer set search_path = public as $$
declare o caisse_ouvertures; zt timestamptz; nat date := public.caisse_jour_naturel(p_owner, p_ts);
begin
  select * into o from caisse_ouvertures where owner_id = p_owner and cree_le <= p_ts order by cree_le desc limit 1;
  if o.id is null then return nat; end if;
  select cree_le into zt from caisse_clotures where owner_id = p_owner and type = 'jour' and debut = o.jour;
  if zt is not null and p_ts > zt + interval '2 minutes' then return greatest(o.jour + 1, nat); end if;
  return o.jour;
end $$;
revoke all on function public.caisse_journee_de(uuid, timestamptz) from public, anon, authenticated;

-- Arborescence : toutes les journées (avec ouverture, notes, événements ou clôture), du plus récent au plus ancien
create or replace function public.caisse_registre_journees() returns json
language plpgsql stable security definer set search_path = public as $$
declare o uuid := public.mon_etablissement();
begin
  if o is null or not public.peut_gerer() then raise exception 'Réservé aux responsables.'; end if;
  return coalesce((select json_agg(json_build_object('jour', j.jour,
      'notes', (select count(*) from caisse_tickets t where t.owner_id = o and t.jour = j.jour and t.type = 'vente'),
      'avoirs', (select count(*) from caisse_tickets t where t.owner_id = o and t.jour = j.jour and t.type = 'avoir'),
      'ca', (select coalesce(sum(t.total_ttc), 0) from caisse_tickets t where t.owner_id = o and t.jour = j.jour),
      'ouverte', exists (select 1 from caisse_ouvertures x where x.owner_id = o and x.jour = j.jour),
      'z', (select z.numero from caisse_clotures z where z.owner_id = o and z.type = 'jour' and z.debut = j.jour))
    order by j.jour desc)
  from (select jour from caisse_tickets where owner_id = o
        union select jour from caisse_ouvertures where owner_id = o
        union select debut from caisse_clotures where owner_id = o and type = 'jour') j), '[]'::json);
end $$;

-- Une journée : ouvertures, notes, journal des événements et clôture Z
create or replace function public.caisse_registre_jour(p_jour date) returns json
language plpgsql stable security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); d0 timestamptz; d1 timestamptz;
begin
  if o is null or not public.peut_gerer() then raise exception 'Réservé aux responsables.'; end if;
  -- Fenêtre de recherche large autour de la journée (la journée comptable déborde sur la nuit)
  d0 := (p_jour - 1)::timestamp at time zone 'Europe/Paris';
  d1 := (p_jour + 3)::timestamp at time zone 'Europe/Paris';
  return json_build_object('jour', p_jour,
    'ouvertures', coalesce((select json_agg(json_build_object('numero', x.numero, 'type', x.type_ouverture, 'le', x.cree_le, 'qui', x.employe_nom,
        'appareil', x.appareil_nom, 'fond_attendu', x.fond_attendu, 'fond_compte', x.fond_compte, 'ecart', x.ecart, 'commentaire', x.commentaire) order by x.cree_le)
      from caisse_ouvertures x where x.owner_id = o and x.jour = p_jour), '[]'::json),
    'notes', coalesce((select json_agg(json_build_object('id', t.id, 'numero', t.numero, 'type', t.type, 'le', t.cree_le, 'table', t.table_nom,
        'serveur', t.employe_nom, 'couverts', t.couverts, 'total', t.total_ttc,
        'modes', (select string_agg(distinct r->>'mode', ',') from jsonb_array_elements(t.reglements) r),
        'articles', (select string_agg(coalesce(l->>'libelle', l->>'nom'), ', ') from (select l from jsonb_array_elements(t.lignes) l limit 6) s),
        'annule', exists (select 1 from caisse_tickets a where a.owner_id = o and a.ticket_origine = t.id),
        'origine', (select a.numero from caisse_tickets a where a.id = t.ticket_origine)) order by t.numero)
      from caisse_tickets t where t.owner_id = o and t.jour = p_jour), '[]'::json),
    'journal', coalesce((select json_agg(json_build_object('numero', e.numero, 'le', e.cree_le, 'code', e.code, 'libelle', e.libelle,
        'qui', e.employe_nom, 'appareil', e.appareil_nom) order by e.numero)
      from caisse_journal e where e.owner_id = o and e.cree_le between d0 and d1 and public.caisse_journee_de(o, e.cree_le) = p_jour), '[]'::json),
    'z', (select json_build_object('id', z.id, 'numero', z.numero, 'le', z.cree_le, 'totaux', z.totaux, 'cumul', z.cumul)
          from caisse_clotures z where z.owner_id = o and z.type = 'jour' and z.debut = p_jour));
end $$;

-- Retrouver une note : par date (ou période), montant, numéro, table, serveur ou article
create or replace function public.caisse_chercher_notes(p_du date default null, p_au date default null, p_montant numeric default null, p_texte text default '')
returns json language plpgsql stable security definer set search_path = public as $$
declare o uuid := public.mon_etablissement(); q text := lower(trim(coalesce(p_texte, ''))); num bigint;
begin
  if o is null or not public.peut_gerer() then raise exception 'Réservé aux responsables.'; end if;
  if q ~ '^n?°?\s*\d+$' then num := regexp_replace(q, '\D', '', 'g')::bigint; end if;
  return coalesce((select json_agg(x order by (x->>'le') desc) from (
    select json_build_object('id', t.id, 'numero', t.numero, 'type', t.type, 'jour', t.jour, 'le', t.cree_le, 'table', t.table_nom,
      'serveur', t.employe_nom, 'couverts', t.couverts, 'total', t.total_ttc,
      'articles', (select string_agg(coalesce(l->>'libelle', l->>'nom'), ', ') from (select l from jsonb_array_elements(t.lignes) l limit 6) s),
      'annule', exists (select 1 from caisse_tickets a where a.owner_id = o and a.ticket_origine = t.id)) as x
    from caisse_tickets t
    where t.owner_id = o
      and (p_du is null or t.jour >= p_du) and (p_au is null or t.jour <= p_au)
      and (p_montant is null or abs(t.total_ttc - p_montant) <= greatest(1, abs(p_montant) * 0.05))
      and (q = '' or t.numero = num or lower(t.table_nom) like '%' || q || '%' or lower(t.employe_nom) like '%' || q || '%'
           or lower(t.lignes::text) like '%' || q || '%')
    order by t.cree_le desc limit 60) r), '[]'::json);
end $$;

-- Note depuis l'espace gérant (aperçu), et duplicata inscrit au journal comme sur la caisse
create or replace function public.caisse_ticket_gerant(p_ticket uuid, p_duplicata boolean default false) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare o uuid := public.mon_etablissement(); t caisse_tickets; n int := 0; qui text;
begin
  if o is null or not public.peut_gerer() then raise exception 'Réservé aux responsables.'; end if;
  select * into t from caisse_tickets where id = p_ticket and owner_id = o;
  if t.id is null then raise exception 'Note introuvable.'; end if;
  if p_duplicata then
    select coalesce(nullif(trim(e.first_name || ' ' || coalesce(e.last_name, '')), ''), 'Gérant') into qui from employees e where e.id = public.mon_employe_id();
    select count(*) + 1 into n from caisse_journal where owner_id = o and code = 'duplicata' and donnees->>'ticket' = t.id::text;
    perform caisse_journaliser(o, 'duplicata', format('Duplicata n°%s du ticket n°%s (espace gérant)', n, t.numero), coalesce(qui, 'Gérant'), 'Espace gérant',
      jsonb_build_object('ticket', t.id, 'numero', t.numero));
  end if;
  return caisse_ticket_json(t, n);
end $$;

revoke all on function public.caisse_registre_journees(), public.caisse_registre_jour(date), public.caisse_chercher_notes(date, date, numeric, text),
  public.caisse_ticket_gerant(uuid, boolean) from public, anon;
grant execute on function public.caisse_registre_journees(), public.caisse_registre_jour(date), public.caisse_chercher_notes(date, date, numeric, text),
  public.caisse_ticket_gerant(uuid, boolean) to authenticated;

select 'Caisse v25 installée : registre par journée et recherche des notes' as resultat;
