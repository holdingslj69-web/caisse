-- =====================================================================
-- Caisse du Bistrot — v22 : dossier pour un contrôle fiscal (après caisse_v21.sql, ré-exécutable)
-- Un seul téléchargement qui rassemble tout ce qu'un contrôleur peut demander sur la caisse :
-- export complet de la période, toutes les archives fiscales (fichiers complets), vérification d'intégrité.
-- Accès : le gérant et les administrateurs ; les autres profils seulement avec le nouveau droit « controle_fiscal »
-- (caisse › Profils et droits), depuis l'espace gérant ou depuis la caisse avec leur code personnel.
-- Ce script ne fait que LIRE les données fiscales ; chaque dossier téléchargé est inscrit au journal sécurisé.
-- Il ne change ni l'inaltérabilité, ni la sécurisation, ni la conservation, ni l'archivage (version 15.x).
-- =====================================================================

-- ------------------------------------------------------------------ 1. Nouveau droit « Contrôle fiscal »
create or replace function public.caisse_catalogue_droits() returns jsonb
language sql immutable as $$
  select '[
    {"cle": "encaisser",       "nom": "Encaisser les notes"},
    {"cle": "transferer",      "nom": "Transférer des articles ou une table"},
    {"cle": "remise",          "nom": "Faire des remises et offrir des articles"},
    {"cle": "annuler_envoye",  "nom": "Annuler un article déjà envoyé en cuisine (sans autorisation)"},
    {"cle": "autoriser",       "nom": "Autoriser les annulations des autres (avec son code)"},
    {"cle": "avoir",           "nom": "Annuler un ticket payé (avoir)"},
    {"cle": "tiroir",          "nom": "Ouvrir le tiroir sans vente"},
    {"cle": "rapport_x",       "nom": "Voir le rapport X (chiffres du jour)"},
    {"cle": "fermeture",       "nom": "Ouvrir la caisse (fond de caisse) et la fermer en fin de journée"},
    {"cle": "carte",           "nom": "Modifier la carte et les stocks sur la caisse"},
    {"cle": "controle_fiscal", "nom": "Contrôle fiscal : télécharger toutes les données pour le contrôleur"},
    {"cle": "profils",         "nom": "Gérer les profils et les droits"}
  ]'::jsonb;
$$;

-- Par défaut : administrateur et directeur (les profils déjà enregistrés gardent leurs choix : cocher le droit dans « Profils et droits »)
create or replace function public.caisse_droits_defaut(p_profil text) returns text[]
language sql immutable as $$
  select case p_profil
    when 'administrateur' then array['encaisser','transferer','remise','annuler_envoye','autoriser','avoir','tiroir','rapport_x','fermeture','carte','controle_fiscal','profils']
    when 'directeur' then array['encaisser','transferer','remise','annuler_envoye','autoriser','avoir','tiroir','rapport_x','fermeture','carte','controle_fiscal','profils']
    when 'manager' then array['encaisser','transferer','remise','annuler_envoye','autoriser','avoir','tiroir','rapport_x','fermeture']
    else array['encaisser','transferer'] end;
$$;

-- ------------------------------------------------------------------ 2. Contenu de l'export (même contenu que caisse_export_fiscal, sans contrôle d'accès)
create or replace function public.caisse_export_contenu(proprio uuid, p_debut date, p_fin date) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare r jsonb;
begin
  r := caisse_contenu_archive_avec_notice(proprio, 'periode', p_debut, p_fin) || jsonb_build_object(
    'archives', (select coalesce(jsonb_agg(jsonb_build_object('numero', numero, 'type', type, 'debut', debut, 'fin', fin, 'cree_le', cree_le,
        'empreinte', empreinte, 'hash_precedent', hash_precedent, 'hash', hash, 'signature', signature) order by numero), '[]'::jsonb)
      from caisse_archives where owner_id = proprio),
    'catalogue', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'nom', a.nom, 'prix', a.prix, 'tva', a.tva, 'actif', a.actif,
        'categorie', (select nom from caisse_categories k where k.id = a.categorie_id)) order by a.nom), '[]'::jsonb) from caisse_articles a where a.owner_id = proprio),
    'verification', caisse_verifier_interne(proprio),
    'description', jsonb_build_object(
      'tickets', 'Tickets de vente et avoirs : numéro continu, horodatage (UTC), lignes, totaux HT/TVA/TTC par taux, règlements, grand total perpétuel (cumul), chaînage SHA-256 (hash_precedent → hash) et signature HMAC-SHA256.',
      'journal', 'Journal des événements techniques (JET) chaîné et signé : connexions, annulations, avoirs, remises, ouvertures de tiroir, duplicatas, clôtures, archives, changements de prix et de paramètres.',
      'clotures', 'Clôtures journalières, mensuelles et annuelles figées, chaînées et signées, avec cumul perpétuel.',
      'fermetures', 'Fermetures de caisse (comptage du tiroir, écarts) — inaltérables, empreinte au journal.',
      'ouvertures', 'Ouvertures de caisse (fond compté) — inaltérables, empreinte au journal.',
      'archives', 'Archives périodiques inaltérables : sha256(contenu) = empreinte, chaînage et signature.'));
  return r || jsonb_build_object('empreinte_export_sha256', caisse_sha(r::text));
end $$;

-- ------------------------------------------------------------------ 3. Le dossier complet (export + archives complètes + vérification), tracé au journal
create or replace function public.caisse_dossier_interne(proprio uuid, p_debut date, p_fin date, p_employe text, p_appareil text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare d date; f date; r jsonb;
begin
  d := coalesce(p_debut, (select min(jour) from caisse_tickets where owner_id = proprio), current_date);
  f := coalesce(p_fin, current_date);
  if f < d then raise exception 'Période invalide.'; end if;
  r := jsonb_build_object(
    'logiciel', 'Caisse du Bistrot',
    'genere_le', caisse_horodatage(clock_timestamp()),
    'genere_par', coalesce(p_employe, ''), 'appareil', coalesce(p_appareil, ''),
    'periode', jsonb_build_object('debut', d, 'fin', f),
    'export', caisse_export_contenu(proprio, d, f),
    'archives', (select coalesce(jsonb_agg(jsonb_build_object('numero', a.numero, 'type', a.type, 'debut', a.debut, 'fin', a.fin,
        'cree_le', caisse_horodatage(a.cree_le), 'contenu', a.contenu, 'empreinte_sha256', a.empreinte, 'hash_precedent', a.hash_precedent,
        'hash', a.hash, 'signature_hmac_sha256', a.signature,
        'verification', 'sha256(contenu) doit être égal à empreinte_sha256 ; la signature se vérifie avec caisse_verifier() dans la base.') order by a.numero), '[]'::jsonb)
      from caisse_archives a where a.owner_id = proprio),
    'verification', caisse_verifier_interne(proprio));
  perform caisse_journaliser(proprio, 'dossier_controle',
    format('Dossier pour contrôle fiscal du %s au %s (%s archive(s))', to_char(d, 'DD/MM/YYYY'), to_char(f, 'DD/MM/YYYY'), jsonb_array_length(r->'archives')),
    coalesce(p_employe, ''), coalesce(p_appareil, ''), jsonb_build_object('empreinte', caisse_sha(r::text)));
  return r::json;
end $$;

-- ------------------------------------------------------------------ 4. Espace gérant : gérant et administrateurs, ou manager avec le droit
create or replace function public.caisse_dossier_peut() returns boolean
language sql stable security definer set search_path = public as $$
  select public.mon_etablissement() is not null and (public.est_admin() or (public.peut_gerer() and exists (
    select 1 from employees e where e.user_id = auth.uid() and e.owner_id = public.mon_etablissement()
      and caisse_a_droit(e.owner_id, e.id, 'controle_fiscal'))));
$$;

-- Pour l'onglet : accès, premier jour de ventes, archives
create or replace function public.caisse_dossier_infos() returns json
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := public.mon_etablissement();
begin
  if not caisse_dossier_peut() then return json_build_object('acces', false); end if;
  return json_build_object('acces', true,
    'premier_jour', (select min(jour) from caisse_tickets where owner_id = proprio),
    'tickets', (select count(*) from caisse_tickets where owner_id = proprio),
    'archives', (select count(*) from caisse_archives where owner_id = proprio),
    'derniere_archive', (select json_build_object('numero', numero, 'debut', debut, 'fin', fin) from caisse_archives where owner_id = proprio order by numero desc limit 1),
    'dernier_dossier', (select caisse_horodatage(cree_le) from caisse_journal where owner_id = proprio and code = 'dossier_controle' order by numero desc limit 1));
end $$;

create or replace function public.caisse_dossier_controle(p_debut date default null, p_fin date default null) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare proprio uuid := public.mon_etablissement(); nom text;
begin
  if not caisse_dossier_peut() then raise exception 'Accès refusé : réservé au gérant, aux administrateurs et aux profils qui ont le droit « Contrôle fiscal ».'; end if;
  select coalesce((select trim(first_name || ' ' || left(last_name, 1)) from employees where user_id = auth.uid()), 'Gérant') into nom;
  return caisse_dossier_interne(proprio, p_debut, p_fin, nom, 'Espace gérant');
end $$;

-- ------------------------------------------------------------------ 5. Depuis la caisse (iPad), avec le code personnel et le droit « controle_fiscal »
create or replace function public.caisse_dossier_controle_caisse(p_token text, p_op text, p_debut date default null, p_fin date default null) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'controle_fiscal') then raise exception 'Ton profil ne permet pas de télécharger le dossier de contrôle fiscal.'; end if;
  return caisse_dossier_interne(x.owner, p_debut, p_fin, x.employe_nom, x.appareil_nom);
end $$;

-- ------------------------------------------------------------------ Qui peut appeler quoi
do $$ declare f text; begin
  foreach f in array array['caisse_export_contenu(uuid,date,date)', 'caisse_dossier_interne(uuid,date,date,text,text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['caisse_dossier_peut()', 'caisse_dossier_infos()', 'caisse_dossier_controle(date,date)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  execute 'revoke all on function public.caisse_dossier_controle_caisse(text,text,date,date) from public';
  execute 'grant execute on function public.caisse_dossier_controle_caisse(text,text,date,date) to anon, authenticated';
end $$;

select 'Caisse v22 installée : dossier pour un contrôle fiscal (droit « Contrôle fiscal »)' as resultat;
