-- =====================================================================
-- Caisse du Bistrot — v9 (à exécuter APRÈS caisse_v8.sql, ré-exécutable)
-- Fermeture de caisse en fin de journée (façon L'Addition), depuis la caisse :
--   tables encore ouvertes → comptage du tiroir (billets et pièces) → CB / titres / chèques
--   → écarts avec le théorique → fond laissé pour demain et remise en banque → ticket de fermeture (Z).
-- Chaque fermeture est numérotée, ne peut être ni modifiée ni supprimée et figure dans le journal signé.
-- Les clôtures fiscales (jour, mois, année) restent automatiques comme avant.
-- =====================================================================

create table if not exists public.caisse_fermetures (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete restrict,
  numero bigint not null,
  jour date not null,
  cree_le timestamptz not null default now(),
  employe_nom text not null default '',
  appareil_nom text not null default '',
  totaux jsonb not null,               -- ventes de la journée (comme le rapport X)
  billets jsonb not null default '{}', -- comptage par valeur : {"50": 2, "0.5": 7…}
  compte jsonb not null,               -- montants comptés / saisis par moyen de paiement
  theorique jsonb not null,            -- montants attendus par moyen de paiement
  ecarts jsonb not null,               -- compté − attendu
  fond_initial numeric(12,2) not null default 0,
  sorties numeric(12,2) not null default 0,
  sorties_libelle text not null default '',
  fond_laisse numeric(12,2) not null default 0,
  remise_banque numeric(12,2) not null default 0,
  tables_ouvertes int not null default 0,
  commentaire text not null default '',
  unique (owner_id, numero)
);
alter table public.caisse_fermetures enable row level security;
revoke all on public.caisse_fermetures from anon, authenticated;
grant select on public.caisse_fermetures to authenticated;
drop policy if exists caisse_fermetures_lecture on public.caisse_fermetures;
create policy caisse_fermetures_lecture on public.caisse_fermetures for select to authenticated
  using (owner_id = public.mon_etablissement() and public.peut_gerer());

-- Inaltérable : ni modification ni suppression
create or replace function public.caisse_fermetures_bloquer() returns trigger language plpgsql as $$
begin raise exception 'Une fermeture de caisse ne peut être ni modifiée ni supprimée.'; end $$;
drop trigger if exists caisse_fermetures_inalterable on public.caisse_fermetures;
create trigger caisse_fermetures_inalterable before update or delete on public.caisse_fermetures
  for each row execute function public.caisse_fermetures_bloquer();

-- Nouveau droit « Fermer la caisse »
create or replace function public.caisse_catalogue_droits() returns jsonb
language sql immutable as $$
  select '[
    {"cle": "encaisser",      "nom": "Encaisser les notes"},
    {"cle": "transferer",     "nom": "Transférer des articles ou une table"},
    {"cle": "remise",         "nom": "Faire des remises et offrir des articles"},
    {"cle": "annuler_envoye", "nom": "Annuler un article déjà envoyé en cuisine (sans autorisation)"},
    {"cle": "autoriser",      "nom": "Autoriser les annulations des autres (avec son code)"},
    {"cle": "avoir",          "nom": "Annuler un ticket payé (avoir)"},
    {"cle": "tiroir",         "nom": "Ouvrir le tiroir sans vente"},
    {"cle": "rapport_x",      "nom": "Voir le rapport X (chiffres du jour)"},
    {"cle": "fermeture",      "nom": "Fermer la caisse en fin de journée"},
    {"cle": "carte",          "nom": "Modifier la carte et les stocks sur la caisse"},
    {"cle": "profils",        "nom": "Gérer les profils et les droits"}
  ]'::jsonb;
$$;

create or replace function public.caisse_droits_defaut(p_profil text) returns text[]
language sql immutable as $$
  select case p_profil
    when 'administrateur' then array['encaisser','transferer','remise','annuler_envoye','autoriser','avoir','tiroir','rapport_x','fermeture','carte','profils']
    when 'directeur' then array['encaisser','transferer','remise','annuler_envoye','autoriser','avoir','tiroir','rapport_x','fermeture','carte','profils']
    when 'manager' then array['encaisser','transferer','remise','annuler_envoye','autoriser','avoir','tiroir','rapport_x','fermeture']
    else array['encaisser','transferer'] end;
$$;

-- Les profils déjà enregistrés reçoivent les nouveaux droits selon leur rôle (une seule fois)
do $$ begin
  update caisse_profils_droits set droits = droits || array['fermeture','carte']
    where profil = 'directeur' and not ('fermeture' = any(droits)) and not ('carte' = any(droits));
  update caisse_profils_droits set droits = droits || array['fermeture']
    where profil = 'manager' and not ('fermeture' = any(droits));
exception when undefined_table then null; end $$;

-- Ce qu'il faut pour commencer la fermeture
create or replace function public.caisse_fermeture_preparer(p_token text, p_op text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; j date; derniere caisse_fermetures;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'fermeture') then raise exception 'Ton profil ne permet pas de fermer la caisse.'; end if;
  j := caisse_jour(x.owner, now());
  select * into derniere from caisse_fermetures where owner_id = x.owner order by numero desc limit 1;
  return json_build_object(
    'jour', j,
    'totaux', caisse_totaux(x.owner, j, j),
    'fond_initial', coalesce(derniere.fond_laisse, 0),
    'derniere', case when derniere.id is not null then json_build_object('numero', derniere.numero, 'jour', derniere.jour, 'cree_le', derniere.cree_le) end,
    'deja_aujourdhui', (select count(*) from caisse_fermetures where owner_id = x.owner and jour = j),
    'tables_ouvertes', (select coalesce(json_agg(json_build_object('nom', coalesce(t.nom, c.libelle), 'serveur', coalesce(e.first_name, ''),
        'total', (select coalesce(sum(round(l.prix * l.quantite * (1 - l.remise / 100), 2)), 0) from caisse_lignes l where l.commande_id = c.id and l.statut = 'active'))
        order by c.ouverte_le), '[]'::json)
      from caisse_commandes c left join caisse_tables t on t.id = c.table_id left join employees e on e.id = c.employee_id
      where c.owner_id = x.owner and c.statut = 'ouverte'
        and exists (select 1 from caisse_lignes l where l.commande_id = c.id and l.statut = 'active')));
end $$;

-- Validation : le serveur recalcule le théorique et les écarts (on ne fait pas confiance à l'écran)
create or replace function public.caisse_fermeture_valider(p_token text, p_op text, p_donnees jsonb) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; j date; tot jsonb; derniere caisse_fermetures; f caisse_fermetures; n bigint;
  billets jsonb := '{}'; k text; v numeric; especes_comptees numeric := 0;
  fond_initial numeric; sorties numeric; theo jsonb; compte jsonb; ecarts jsonb; m text;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'fermeture') then raise exception 'Ton profil ne permet pas de fermer la caisse.'; end if;
  j := caisse_jour(x.owner, now());
  tot := caisse_totaux(x.owner, j, j);
  select * into derniere from caisse_fermetures where owner_id = x.owner order by numero desc limit 1;
  fond_initial := round(greatest(0, coalesce((p_donnees->>'fond_initial')::numeric, derniere.fond_laisse, 0)), 2);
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
  return (to_jsonb(f) || jsonb_build_object('cumul', (select cumul from caisse_compteurs where owner_id = x.owner)))::json;
end $$;

-- Dernières fermetures (réimpression)
create or replace function public.caisse_fermetures_liste(p_token text, p_op text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'fermeture') then raise exception 'Ton profil ne permet pas de fermer la caisse.'; end if;
  return (select coalesce(json_agg(f order by numero desc), '[]'::json) from (select * from caisse_fermetures where owner_id = x.owner order by numero desc limit 30) f);
end $$;

do $$ declare f text; begin
  execute 'revoke all on function public.caisse_fermetures_bloquer() from public, anon, authenticated';
  foreach f in array array['caisse_fermeture_preparer(text,text)', 'caisse_fermeture_valider(text,text,jsonb)', 'caisse_fermetures_liste(text,text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;

select 'Caisse v9 installée : fermeture de caisse' as resultat;
