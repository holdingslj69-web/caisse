-- =====================================================================
-- Caisse du Bistrot — v19 : fin de journée propre (à exécuter APRÈS caisse_v18.sql, ré-exécutable)
-- • Fin de journée (clôture Z) refusée tant qu'une table a encore des articles : il faut les encaisser
--   (une « fin de service » reste possible).
-- • À la fin de journée, les tables ouvertes restées vides sont libérées (et tracées au journal).
-- =====================================================================

create or replace function public.caisse_liberer_tables_vides(p_owner uuid, p_employe text, p_appareil text) returns int
language plpgsql security definer set search_path = public, extensions as $$
declare n int; noms text;
begin
  with v as (
    update caisse_commandes c set statut = 'abandonnee', fermee_le = now()
    where c.owner_id = p_owner and c.statut = 'ouverte'
      and not exists (select 1 from caisse_lignes l where l.commande_id = c.id and l.statut = 'active')
    returning coalesce((select nom from caisse_tables t where t.id = c.table_id), nullif(c.libelle, ''), 'comptoir') as nom)
  select count(*), string_agg(nom, ', ') into n, noms from v;
  if n > 0 then
    perform caisse_journaliser(p_owner, 'tables_liberees', format('Fin de journée : %s table(s) vide(s) libérée(s) (%s)', n, noms),
      p_employe, p_appareil, '{}'::jsonb);
  end if;
  return n;
end $$;

create or replace function public.caisse_fermeture_valider(p_token text, p_op text, p_donnees jsonb) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; j date; z caisse_clotures; fin_journee boolean := coalesce((p_donnees->>'fin_de_journee')::boolean, true); tot jsonb; derniere caisse_fermetures; f caisse_fermetures; n bigint;
  billets jsonb := '{}'; k text; v numeric; especes_comptees numeric := 0;
  fond_initial numeric; sorties numeric; theo jsonb; compte jsonb; ecarts jsonb; m text;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'fermeture') then raise exception 'Ton profil ne permet pas de fermer la caisse.'; end if;
  j := caisse_jour(x.owner, now());
  if fin_journee and j = caisse_jour_naturel(x.owner, now()) then
    -- Pas de fin de journée tant qu'une table a encore des articles
    select count(*) into n from caisse_commandes c where c.owner_id = x.owner and c.statut = 'ouverte'
      and exists (select 1 from caisse_lignes l where l.commande_id = c.id and l.statut = 'active');
    if n > 0 then raise exception 'TABLES: % table(s) encore ouverte(s) avec des articles : encaisse-les avant la fin de journée (ou fais une fin de service).', n; end if;
    -- Les tables ouvertes sans aucun article sont libérées
    perform caisse_liberer_tables_vides(x.owner, x.employe_nom, x.appareil_nom);
  end if;
  tot := caisse_totaux(x.owner, j, j);
  select * into derniere from caisse_fermetures where owner_id = x.owner order by numero desc limit 1;
  fond_initial := round(greatest(0, coalesce((p_donnees->>'fond_initial')::numeric, (caisse_ouverture_en_cours(x.owner)).fond_compte, derniere.fond_laisse, 0)), 2);
  sorties := round(greatest(0, coalesce((p_donnees->>'sorties')::numeric, 0)), 2);
  -- Comptage du tiroir : valeurs autorisées uniquement
  for k, v in select key, value::numeric from jsonb_each_text(coalesce(p_donnees->'billets', '{}'::jsonb)) loop
    if k not in ('500','200','100','50','20','10','5','2','1','0.5','0.2','0.1','0.05','0.02','0.01') then raise exception 'Valeur inconnue : %', k; end if;
    if v < 0 or v <> trunc(v) then raise exception 'Nombre de % € incorrect.', k; end if;
    if v > 0 then billets := billets || jsonb_build_object(k, v); especes_comptees := especes_comptees + k::numeric * v; end if;
  end loop;
  if (p_donnees->>'especes_total') is not null and billets = '{}'::jsonb then
    especes_comptees := round(greatest(0, (p_donnees->>'especes_total')::numeric), 2);
  end if;
  theo := jsonb_build_object('especes', round(fond_initial + coalesce((tot->'reglements'->>'especes')::numeric, 0) - sorties, 2));
  compte := jsonb_build_object('especes', round(especes_comptees, 2));
  foreach m in array array['cb', 'titre_resto', 'cheque', 'autre'] loop
    theo := theo || jsonb_build_object(m, round(coalesce((tot->'reglements'->>m)::numeric, 0), 2));
    compte := compte || jsonb_build_object(m, round(coalesce((p_donnees->'compte'->>m)::numeric, (tot->'reglements'->>m)::numeric, 0), 2));
  end loop;
  select jsonb_object_agg(key, round((compte->>key)::numeric - value::numeric, 2)) into ecarts from jsonb_each_text(theo);
  perform caisse_compteurs_verrou(x.owner);   -- sérialise les fermetures
  select coalesce(max(numero), 0) + 1 into n from caisse_fermetures where owner_id = x.owner;
  insert into caisse_fermetures (owner_id, numero, jour, employe_nom, appareil_nom, totaux, billets, compte, theorique, ecarts,
      fond_initial, sorties, sorties_libelle, fond_laisse, remise_banque, tables_ouvertes, commentaire)
    values (x.owner, n, j, x.employe_nom, x.appareil_nom, tot, billets, compte, theo, ecarts, fond_initial, sorties,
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
  -- Fin de journée : la journée est clôturée tout de suite (Z), les ventes suivantes iront sur la journée d'après
  if fin_journee then z := caisse_fin_de_journee(x.owner, j, x.employe_nom, x.appareil_nom); end if;
  return (to_jsonb(f) || jsonb_build_object('cumul', (select cumul from caisse_compteurs where owner_id = x.owner),
    'fin_de_journee', z.id is not null,
    'cloture', case when z.id is not null then jsonb_build_object('numero', z.numero, 'jour', z.debut, 'hash', z.hash, 'totaux', z.totaux) end,
    'message', case when fin_journee and z.id is null then 'La journée du ' || to_char(caisse_jour_naturel(x.owner, now()), 'DD/MM/YYYY')
      || ' est déjà clôturée : cette fermeture vaut fin de service, ses ventes iront dans la clôture de la journée suivante.' end))::json;
end $$;

revoke all on function public.caisse_liberer_tables_vides(uuid, text, text) from public, anon, authenticated;

-- Les tables vides restées ouvertes avant la dernière clôture Z sont libérées maintenant
do $$ declare o uuid; begin
  for o in select distinct c.owner_id from caisse_commandes c
    where c.statut = 'ouverte' and c.ouverte_le < (select max(z.cree_le) from caisse_clotures z where z.owner_id = c.owner_id and z.type = 'jour')
      and not exists (select 1 from caisse_lignes l where l.commande_id = c.id and l.statut = 'active') loop
    perform caisse_liberer_tables_vides(o, 'Caisse', 'mise à jour v19');
  end loop;
end $$;

select 'Caisse v19 installée : fin de journée seulement quand toutes les tables sont encaissées' as resultat;
