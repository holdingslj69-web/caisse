-- =====================================================================
-- Caisse du Bistrot — v18 : journée de service (à exécuter APRÈS caisse_v17.sql, ré-exécutable)
-- • La FIN DE JOURNÉE se fait à la fermeture de caisse du soir : la clôture journalière (Z) est créée tout de suite.
--   Une fermeture peut aussi être une simple « fin de service » (midi) : la journée continue.
-- • Après la clôture Z, les ventes éventuelles passent sur la journée suivante (jamais dans un Z déjà figé).
--   Une seule fin de journée par date : la journée d'exploitation ne peut jamais avoir plus d'un jour d'avance.
-- • L'OUVERTURE de caisse indique « Ouverture de la journée » (première du jour) ou « Ouverture du service ».
-- Les clôtures automatiques (jour, mois, exercice) continuent de fonctionner si la caisse n'a pas été fermée.
-- =====================================================================

alter table public.caisse_ouvertures add column if not exists type_ouverture text not null default 'service'
  check (type_ouverture in ('journee', 'service'));

-- Journée « naturelle » : l'heure de bascule des réglages (5 h du matin par défaut)
create or replace function public.caisse_jour_naturel(p_owner uuid, p_ts timestamptz) returns date
language sql stable security definer set search_path = public as $$
  select ((p_ts at time zone 'Europe/Paris') - make_interval(hours => coalesce(
    (select heure_bascule from caisse_parametres where owner_id = p_owner), 5)))::date;
$$;

-- Journée d'exploitation : la journée naturelle, ou le lendemain si elle a déjà été clôturée à la fermeture
create or replace function public.caisse_jour(p_owner uuid, p_ts timestamptz) returns date
language sql stable security definer set search_path = public as $$
  select d + case when exists (select 1 from caisse_clotures z where z.owner_id = p_owner and z.type = 'jour' and z.debut = d) then 1 else 0 end
  from (select caisse_jour_naturel(p_owner, p_ts) as d) x;
$$;

-- Fin de journée : clôture Z immédiate de la journée en cours (une seule fois par date)
create or replace function public.caisse_fin_de_journee(p_owner uuid, p_jour date, p_employe text, p_appareil text) returns public.caisse_clotures
language plpgsql security definer set search_path = public, extensions as $$
declare z caisse_clotures;
begin
  if p_jour <> caisse_jour_naturel(p_owner, now()) then return z; end if;   -- la journée du jour est déjà close
  perform caisse_creer_cloture(p_owner, 'jour', p_jour, p_jour);
  select * into z from caisse_clotures where owner_id = p_owner and type = 'jour' and debut = p_jour;
  perform caisse_journaliser(p_owner, 'fin_de_journee', format('Fin de journée du %s : clôture Z n°%s, %s € TTC',
    to_char(p_jour, 'DD/MM/YYYY'), z.numero, z.totaux->>'total_ttc'), p_employe, p_appareil, jsonb_build_object('cloture', z.id));
  return z;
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

create or replace function public.caisse_ouverture_valider(p_token text, p_op text, p_donnees jsonb) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; o caisse_ouvertures; n bigint; premiere boolean; j date; billets jsonb := '{}'; k text; v numeric; compte numeric := 0; attendu numeric;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'fermeture') then raise exception 'Ton profil ne permet pas d''ouvrir la caisse.'; end if;
  perform caisse_compteurs_verrou(x.owner);   -- sérialise : deux iPad ne peuvent pas ouvrir en même temps
  o := caisse_ouverture_en_cours(x.owner);
  if o.id is not null then raise exception 'La caisse est déjà ouverte (ouverture n°% par %).', o.numero, o.employe_nom; end if;
  for k, v in select key, value::numeric from jsonb_each_text(coalesce(p_donnees->'billets', '{}'::jsonb)) loop
    if k not in ('500','200','100','50','20','10','5','2','1','0.5','0.2','0.1','0.05','0.02','0.01') then raise exception 'Valeur inconnue : %', k; end if;
    if v < 0 or v <> trunc(v) then raise exception 'Nombre de % € incorrect.', k; end if;
    if v > 0 then billets := billets || jsonb_build_object(k, v); compte := compte + k::numeric * v; end if;
  end loop;
  if billets = '{}'::jsonb then
    if (p_donnees->>'fond_compte') is null then raise exception 'Compte le tiroir ou saisis le total.'; end if;
    compte := (p_donnees->>'fond_compte')::numeric;
    if compte < 0 or compte > 100000 then raise exception 'Montant du fond incorrect.'; end if;
  end if;
  compte := round(compte, 2);
  attendu := coalesce(caisse_fond_attendu(x.owner), compte);   -- toute première ouverture : pas d'écart
  select coalesce(max(numero), 0) + 1 into n from caisse_ouvertures where owner_id = x.owner;
  j := caisse_jour(x.owner, now());
  premiere := not exists (select 1 from caisse_ouvertures where owner_id = x.owner and jour = j);
  insert into caisse_ouvertures (owner_id, numero, jour, type_ouverture, employe_nom, appareil_nom, billets, fond_attendu, fond_compte, ecart, commentaire)
  values (x.owner, n, j, case when premiere then 'journee' else 'service' end, x.employe_nom, x.appareil_nom, billets, attendu, compte, round(compte - attendu, 2),
    left(coalesce(trim(p_donnees->>'commentaire'), ''), 200))
  returning * into o;
  perform caisse_journaliser(x.owner, 'ouverture_caisse',
    format('%s du %s (ouverture n°%s) : fond compté %s €, attendu %s €, écart %s €',
      case when premiere then 'Ouverture de la journée' else 'Ouverture du service' end, to_char(j, 'DD/MM/YYYY'), o.numero, o.fond_compte, o.fond_attendu, o.ecart),
    x.employe_nom, x.appareil_nom, jsonb_build_object('ouverture', o.id, 'fond_compte', o.fond_compte, 'ecart', o.ecart));
  return to_json(o);
end $$;

create or replace function public.caisse_aujourdhui(p_token text, p_op text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; j date; o caisse_ouvertures;
begin
  select * into x from caisse_ctx(p_token, p_op);
  j := caisse_jour(x.owner, now());
  o := caisse_ouverture_en_cours(x.owner);
  return json_build_object(
    'jour', j,
    'peut_ouvrir', caisse_a_droit(x.owner, x.employee_id, 'fermeture'),
    'premiere_ouverture', not exists (select 1 from caisse_ouvertures where owner_id = x.owner and jour = j),
    'journee_cloturee', caisse_jour(x.owner, now()) > caisse_jour_naturel(x.owner, now()),
    'ouverture', case when o.id is not null then json_build_object('numero', o.numero, 'cree_le', o.cree_le, 'employe_nom', o.employe_nom,
      'appareil_nom', o.appareil_nom, 'fond_compte', o.fond_compte, 'ecart', o.ecart, 'jour', o.jour) end,
    'fond_attendu', caisse_fond_attendu(x.owner),
    'totaux', caisse_totaux(x.owner, j, j),
    'en_cours', (select json_build_object('tables', count(*), 'couverts', coalesce(sum(c.couverts), 0),
        'montant', coalesce(sum((select coalesce(sum(round(l.prix * l.quantite * (1 - l.remise / 100), 2)), 0) from caisse_lignes l
          where l.commande_id = c.id and l.statut = 'active')), 0))
      from caisse_commandes c where c.owner_id = x.owner and c.statut = 'ouverte'
        and exists (select 1 from caisse_lignes l where l.commande_id = c.id and l.statut = 'active')),
    -- les sessions durent 14 h : connecté depuis = expiration − 14 h
    'connectes', (select coalesce(json_agg(json_build_object('prenom', trim(e.first_name || ' ' || left(e.last_name, 1)), 'appareil', a.nom,
        'depuis', s.expire_le - interval '14 hours', 'moi', s.employee_id = x.employee_id and a.id = x.appareil_id)
        order by s.expire_le), '[]'::json)
      from caisse_sessions s join caisse_appareils a on a.id = s.appareil_id join employees e on e.id = s.employee_id
      where a.owner_id = x.owner and a.active and s.expire_le > now()));
end $$;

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

-- Libellé du journal : « l'ouverture » / « la fermeture »
create or replace function public.caisse_empreinte_operation() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform caisse_journaliser(new.owner_id, 'empreinte_' || tg_argv[0],
    format('Empreinte de %s n°%s', case tg_argv[0] when 'ouverture' then 'l''ouverture' else 'la ' || tg_argv[0] end, new.numero), new.employe_nom, new.appareil_nom,
    jsonb_build_object('id', new.id, 'sha256', caisse_sha(to_jsonb(new)::text)));
  return new;
end $$;

do $$ declare f text; begin
  foreach f in array array['caisse_jour_naturel(uuid,timestamptz)', 'caisse_fin_de_journee(uuid,date,text,text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
end $$;

select 'Caisse v18 installée : fin de journée à la fermeture, ouverture de la journée ou du service' as resultat;
