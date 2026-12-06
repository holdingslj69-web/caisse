-- =====================================================================
-- Caisse du Bistrot — v8 (à exécuter APRÈS caisse_v6.sql, ré-exécutable)
-- • Profils sur la caisse : Administrateur, Directeur, Manager, Serveur, avec des droits réglables par profil
-- • Annulation d'un article déjà envoyé : motif obligatoire, autorisation d'un responsable (son code),
--   ticket d'annulation à signer (serveur + responsable), tout est tracé dans le journal
-- Les règles fiscales (inaltérabilité, chaînage, signatures, clôtures) sont inchangées.
-- =====================================================================

-- ------------------------------------------------------------------ Profils et droits
create table if not exists public.caisse_profils_droits (
  owner_id uuid not null references auth.users(id) on delete cascade,
  profil text not null check (profil in ('administrateur', 'directeur', 'manager', 'serveur')),
  droits text[] not null default '{}',
  maj_le timestamptz not null default now(),
  primary key (owner_id, profil)
);
create table if not exists public.caisse_employe_profil (
  employee_id uuid primary key references public.employees(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  profil text not null check (profil in ('administrateur', 'directeur', 'manager', 'serveur')),
  maj_le timestamptz not null default now()
);
alter table public.caisse_profils_droits enable row level security;
alter table public.caisse_employe_profil enable row level security;
revoke all on public.caisse_profils_droits, public.caisse_employe_profil from anon, authenticated;

-- Liste des droits (clé, libellé) : la caisse affiche ce catalogue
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
    {"cle": "profils",        "nom": "Gérer les profils et les droits"}
  ]'::jsonb;
$$;

create or replace function public.caisse_droits_defaut(p_profil text) returns text[]
language sql immutable as $$
  select case p_profil
    when 'administrateur' then array['encaisser','transferer','remise','annuler_envoye','autoriser','avoir','tiroir','rapport_x','profils']
    when 'directeur' then array['encaisser','transferer','remise','annuler_envoye','autoriser','avoir','tiroir','rapport_x','profils']
    when 'manager' then array['encaisser','transferer','remise','annuler_envoye','autoriser','avoir','tiroir','rapport_x']
    else array['encaisser','transferer'] end;
$$;

-- Profil d'un salarié : celui choisi sur la caisse, sinon déduit de son niveau dans Schedule
create or replace function public.caisse_profil_de(p_owner uuid, p_employee uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select profil from caisse_employe_profil where employee_id = p_employee and owner_id = p_owner),
    (select case e.access_level when 'admin' then 'administrateur' when 'manager' then 'manager' else 'serveur' end
       from employees e where e.id = p_employee and e.owner_id = p_owner),
    'serveur');
$$;

create or replace function public.caisse_droits_de(p_owner uuid, p_employee uuid) returns text[]
language sql stable security definer set search_path = public as $$
  with p as (select caisse_profil_de(p_owner, p_employee) as profil)
  select case when p.profil = 'administrateur' then caisse_droits_defaut('administrateur')   -- l'administrateur garde toujours tout
    else coalesce((select d.droits from caisse_profils_droits d where d.owner_id = p_owner and d.profil = p.profil), caisse_droits_defaut(p.profil)) end
  from p;
$$;

create or replace function public.caisse_a_droit(p_owner uuid, p_employee uuid, p_droit text) returns boolean
language sql stable security definer set search_path = public as $$
  select p_droit = any(caisse_droits_de(p_owner, p_employee));
$$;

-- Profil et droits du serveur connecté (appelé à l'ouverture de session)
create or replace function public.caisse_moi(p_token text, p_op text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  return json_build_object('profil', caisse_profil_de(x.owner, x.employee_id), 'droits', to_json(caisse_droits_de(x.owner, x.employee_id)));
end $$;

-- Écran « Profils » de la caisse : équipe, profils, droits
create or replace function public.caisse_profils(p_token text, p_op text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'profils') then raise exception 'Réservé aux personnes qui gèrent les profils.'; end if;
  return json_build_object(
    'catalogue', caisse_catalogue_droits(),
    'equipe', (select coalesce(json_agg(json_build_object('id', e.id, 'prenom', e.first_name, 'initiale', left(e.last_name, 1),
        'profil', caisse_profil_de(x.owner, e.id)) order by e.first_name), '[]'::json)
      from employees e where e.owner_id = x.owner and e.active),
    'droits', (select json_object_agg(p, (select coalesce(d.droits, caisse_droits_defaut(p)) from (select 1) z
        left join caisse_profils_droits d on d.owner_id = x.owner and d.profil = p))
      from unnest(array['administrateur','directeur','manager','serveur']) p),
    'moi', x.employee_id);
end $$;

create or replace function public.caisse_profils_enregistrer(p_token text, p_op text, p_equipe jsonb, p_droits jsonb) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; e record; p text; d text[]; valides text[]; admins int;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'profils') then raise exception 'Réservé aux personnes qui gèrent les profils.'; end if;
  select array_agg(c->>'cle') into valides from jsonb_array_elements(caisse_catalogue_droits()) c;
  -- Profils des salariés
  for e in select (v->>'id')::uuid as id, v->>'profil' as profil from jsonb_array_elements(coalesce(p_equipe, '[]'::jsonb)) v loop
    if e.profil not in ('administrateur', 'directeur', 'manager', 'serveur') then raise exception 'Profil inconnu.'; end if;
    if not exists (select 1 from employees where id = e.id and owner_id = x.owner) then raise exception 'Salarié introuvable.'; end if;
    if e.profil = 'administrateur' and caisse_profil_de(x.owner, x.employee_id) <> 'administrateur'
       and caisse_profil_de(x.owner, e.id) <> 'administrateur' then
      raise exception 'Seul un administrateur peut nommer un administrateur.'; end if;
    if caisse_profil_de(x.owner, e.id) = 'administrateur' and e.profil <> 'administrateur'
       and caisse_profil_de(x.owner, x.employee_id) <> 'administrateur' then
      raise exception 'Seul un administrateur peut changer le profil d''un administrateur.'; end if;
    if caisse_profil_de(x.owner, e.id) is distinct from e.profil then
      insert into caisse_employe_profil (employee_id, owner_id, profil) values (e.id, x.owner, e.profil)
        on conflict (employee_id) do update set profil = excluded.profil, maj_le = now();
      perform caisse_journaliser(x.owner, 'profil', format('Profil de %s : %s',
        (select trim(first_name || ' ' || left(last_name, 1)) from employees where id = e.id), e.profil), x.employe_nom, x.appareil_nom);
    end if;
  end loop;
  select count(*) into admins from employees em where em.owner_id = x.owner and em.active and caisse_profil_de(x.owner, em.id) = 'administrateur';
  if admins = 0 then raise exception 'Il faut garder au moins un administrateur.'; end if;
  -- Droits par profil (l'administrateur garde toujours tous les droits)
  for p in select unnest(array['directeur', 'manager', 'serveur']) loop
    if p_droits ? p then
      select coalesce(array_agg(v), '{}') into d from jsonb_array_elements_text(p_droits->p) v where v = any(valides);
      if p = 'directeur' and caisse_profil_de(x.owner, x.employee_id) = 'directeur' and not ('profils' = any(d)) then
        raise exception 'Tu ne peux pas retirer à ton propre profil le droit de gérer les profils.'; end if;
      if d is distinct from (select droits from caisse_profils_droits where owner_id = x.owner and profil = p) then
        insert into caisse_profils_droits (owner_id, profil, droits) values (x.owner, p, d)
          on conflict (owner_id, profil) do update set droits = excluded.droits, maj_le = now();
        perform caisse_journaliser(x.owner, 'droits', format('Droits du profil %s : %s', p, array_to_string(d, ', ')), x.employe_nom, x.appareil_nom);
      end if;
    end if;
  end loop;
  return caisse_profils(p_token, p_op);
end $$;

-- ------------------------------------------------------------------ Autorisation d'un responsable (code personnel)
create table if not exists public.caisse_autorisations (
  token_hash text primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  employee_id uuid not null,
  nom text not null,
  droit text not null,
  expire_le timestamptz not null
);
alter table public.caisse_autorisations enable row level security;
revoke all on public.caisse_autorisations from anon, authenticated;

-- Le responsable tape son code sur l'appareil du serveur : on renvoie un jeton à usage unique valable 2 minutes
create or replace function public.caisse_autoriser(p_token text, p_op text, p_employee uuid, p_pin text, p_droit text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; e employees; jeton text := encode(gen_random_bytes(24), 'hex');
begin
  select * into x from caisse_ctx(p_token, p_op);
  select * into e from employees where id = p_employee and owner_id = x.owner and active;
  if e.id is null then return json_build_object('ok', false, 'message', 'Responsable introuvable.'); end if;
  if e.pin_hash is null then return json_build_object('ok', false, 'message', 'Ce responsable n''a pas encore de code.'); end if;
  if e.pin_bloque_jusqu is not null and e.pin_bloque_jusqu > now() then
    return json_build_object('ok', false, 'message', 'Trop d''erreurs : réessaie dans quelques minutes.'); end if;
  if crypt(coalesce(p_pin, ''), e.pin_hash) <> e.pin_hash then
    update employees set
      pin_bloque_jusqu = case when pin_tries + 1 >= 5 then now() + interval '15 minutes' else null end,
      pin_tries = case when pin_tries + 1 >= 5 then 0 else pin_tries + 1 end
    where id = e.id;
    return json_build_object('ok', false, 'message', 'Code incorrect.');
  end if;
  update employees set pin_tries = 0, pin_bloque_jusqu = null where id = e.id;
  if not caisse_a_droit(x.owner, e.id, 'autoriser') or not caisse_a_droit(x.owner, e.id, p_droit) then
    return json_build_object('ok', false, 'message', e.first_name || ' n''a pas le droit d''autoriser cette action.'); end if;
  delete from caisse_autorisations where expire_le < now();
  insert into caisse_autorisations (token_hash, owner_id, employee_id, nom, droit, expire_le)
    values (caisse_sha(jeton), x.owner, e.id, trim(e.first_name || ' ' || left(e.last_name, 1)), p_droit, now() + interval '2 minutes');
  return json_build_object('ok', true, 'autorisation', jeton, 'nom', trim(e.first_name || ' ' || left(e.last_name, 1)));
end $$;

-- Responsables pouvant autoriser (pour le choix sur la caisse)
create or replace function public.caisse_responsables(p_token text, p_op text, p_droit text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  return (select coalesce(json_agg(json_build_object('id', e.id, 'prenom', e.first_name, 'initiale', left(e.last_name, 1),
      'profil', caisse_profil_de(x.owner, e.id), 'code_defini', e.pin_hash is not null) order by e.first_name), '[]'::json)
    from employees e where e.owner_id = x.owner and e.active and e.id <> x.employee_id
      and caisse_a_droit(x.owner, e.id, 'autoriser') and caisse_a_droit(x.owner, e.id, p_droit));
end $$;

-- ------------------------------------------------------------------ Annulation d'un article
-- Avant envoi : suppression libre. Après envoi : motif + droit « annuler_envoye », sinon autorisation d'un responsable.
create or replace function public.caisse_annuler_article(p_token text, p_op text, p_ligne uuid, p_quantite int, p_motif text, p_autorisation text)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare x record; l caisse_lignes; qte int; cible uuid; a caisse_autorisations; autorise text; serveur text; c caisse_commandes;
begin
  select * into x from caisse_ctx(p_token, p_op);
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
end $$;

-- L'ancienne fonction suit désormais les mêmes règles
create or replace function public.caisse_ligne_annuler(p_token text, p_op text, p_ligne uuid, p_quantite int, p_motif text) returns json
language sql security definer set search_path = public as $$
  select caisse_annuler_article(p_token, p_op, p_ligne, p_quantite, p_motif, null);
$$;

-- ------------------------------------------------------------------ Les droits s'appliquent aussi côté serveur
create or replace function public.caisse_ligne_modifier(p_token text, p_op text, p_ligne uuid, p_quantite int, p_remise numeric, p_note text, p_suite int)
returns json language plpgsql security definer set search_path = public, extensions as $$
declare x record; l caisse_lignes; qte int := greatest(1, least(999, coalesce(p_quantite, 1))); rem numeric := greatest(0, least(100, coalesce(p_remise, 0)));
  su int;
begin
  select * into x from caisse_ctx(p_token, p_op);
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
end $$;

create or replace function public.caisse_avoir(p_token text, p_op text, p_ticket uuid, p_motif text, p_mode text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'avoir') then raise exception 'Ton profil ne permet pas d''annuler un ticket.'; end if;
  return caisse_ticket_json(caisse_avoir_interne(x.owner, p_ticket, p_motif, p_mode, x.employee_id, x.employe_nom, x.appareil_nom));
end $$;

create or replace function public.caisse_tiroir(p_token text, p_op text, p_motif text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare x record;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'tiroir') then raise exception 'Ton profil ne permet pas d''ouvrir le tiroir sans vente.'; end if;
  perform caisse_journaliser(x.owner, 'ouverture_tiroir', 'Ouverture du tiroir sans vente' ||
    case when coalesce(trim(p_motif), '') <> '' then ' — ' || trim(p_motif) else '' end, x.employe_nom, x.appareil_nom);
end $$;

create or replace function public.caisse_rapport_x(p_token text, p_op text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare x record; j date;
begin
  select * into x from caisse_ctx(p_token, p_op);
  if not caisse_a_droit(x.owner, x.employee_id, 'rapport_x') then raise exception 'Ton profil ne permet pas de voir le rapport X.'; end if;
  j := caisse_jour(x.owner, now());
  perform caisse_journaliser(x.owner, 'lecture_x', 'Édition du rapport X du ' || to_char(j, 'DD/MM/YYYY'), x.employe_nom, x.appareil_nom);
  return json_build_object('jour', j, 'totaux', caisse_totaux(x.owner, j, j),
    'cumul', (select cumul from caisse_compteurs where owner_id = x.owner));
end $$;

-- ------------------------------------------------------------------ Qui peut appeler quoi
do $$ declare f text; begin
  foreach f in array array['caisse_catalogue_droits()', 'caisse_droits_defaut(text)', 'caisse_profil_de(uuid,uuid)', 'caisse_droits_de(uuid,uuid)',
    'caisse_a_droit(uuid,uuid,text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['caisse_moi(text,text)', 'caisse_profils(text,text)', 'caisse_profils_enregistrer(text,text,jsonb,jsonb)',
    'caisse_autoriser(text,text,uuid,text,text)', 'caisse_responsables(text,text,text)',
    'caisse_annuler_article(text,text,uuid,int,text,text)', 'caisse_ligne_annuler(text,text,uuid,int,text)',
    'caisse_ligne_modifier(text,text,uuid,int,numeric,text,int)', 'caisse_avoir(text,text,uuid,text,text)',
    'caisse_tiroir(text,text,text)', 'caisse_rapport_x(text,text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;

select 'Caisse v8 installée : profils, droits, annulations autorisées' as resultat;
