-- Suite pour restaurateurs · 0002 · Tables des modules
-- Chaque table appartient à un seul module (celui qui l'écrit). Colonnes communes et RLS posées par app.table_module.

create or replace function app.table_module(nom text, mod text, colonnes text, audit boolean default false) returns void
language plpgsql as $$
begin
  execute format($f$create table if not exists public.%I (
    id uuid primary key default gen_random_uuid(),
    organisation_id uuid not null references public.organisations(id),
    etablissement_id uuid not null references public.etablissements(id),
    %s,
    cree_le timestamptz not null default now(),
    modifie_le timestamptz not null default now(),
    supprime_le timestamptz)$f$, nom, colonnes);
  execute format('create index if not exists %I on public.%I (etablissement_id)', nom || '_etab', nom);
  perform app.proteger(format('public.%I', nom)::regclass, mod, audit);
  execute format('grant select, insert, update on public.%I to authenticated', nom);
end $$;

-- ================================================================ Planning
select app.table_module('semaines', 'planning', $c$
  semaine date not null default date_trunc('week', now())::date,
  publie_le timestamptz, propose_par_ia boolean not null default false, note text$c$);
select app.table_module('creneaux', 'planning', $c$
  salarie_id uuid references public.salaries(id),
  jour date not null default current_date,
  debut text not null default '10:00', fin text not null default '15:00',
  pause_min integer not null default 30, pause_heure text,
  poste text, note text,
  reel_debut text, reel_fin text, pause_debut text, pause_fin text,
  imprevu boolean not null default false,
  propose_par_ia boolean not null default false$c$, true);
-- Demandes de congés / absences : le type, jamais de diagnostic médical.
select app.table_module('demandes', 'planning', $c$
  salarie_id uuid references public.salaries(id),
  type text not null default 'Congés payés',
  du date not null default current_date, au date,
  statut text not null default 'en_attente' check (statut in ('en_attente','acceptee','refusee')),
  commentaire text$c$, true);
-- Pointage : code salarié ou QR sur la tablette. Pas de biométrie, pas de géolocalisation (colonnes absentes à dessein).
select app.table_module('pointages', 'planning', $c$
  salarie_id uuid references public.salaries(id),
  horodatage timestamptz not null default now(),
  sens text not null default 'arrivee' check (sens in ('arrivee','depart','pause_debut','pause_fin')),
  methode text not null default 'code' check (methode in ('code','qr','manager')),
  tablette_id uuid$c$);
select app.table_module('tablettes_pointage', 'planning', $c$ nom text not null default 'Tablette', jeton_hash text, actif boolean not null default true$c$);
select app.table_module('variables_paie', 'planning', $c$
  salarie_id uuid references public.salaries(id), mois text not null default to_char(now(),'YYYY-MM'),
  heures_normales numeric, heures_sup numeric, absences jsonb not null default '{}'::jsonb, valide_le timestamptz$c$);

-- Justificatifs d'absence : accès GÉRANT SEUL (règle propre, pas la règle générique).
select app.table_module('justificatifs', 'planning', $c$ demande_id uuid references public.demandes(id), document_id uuid references public.documents(id)$c$, true);
drop policy lire on public.justificatifs; drop policy ajouter on public.justificatifs; drop policy modifier on public.justificatifs;
create policy lire on public.justificatifs for select to authenticated using (app.role_dans(etablissement_id) = 'gerant');
create policy ajouter on public.justificatifs for insert to authenticated with check (app.est_membre(etablissement_id));
create policy modifier on public.justificatifs for update to authenticated using (app.role_dans(etablissement_id) = 'gerant') with check (app.role_dans(etablissement_id) = 'gerant');

-- ================================================================ Factures
select app.table_module('factures_achat', 'factures', $c$
  fournisseur_id uuid references public.fournisseurs(id),
  numero text, date_facture date, echeance date,
  total_ht numeric not null default 0, total_ttc numeric not null default 0,
  statut text not null default 'a_valider' check (statut in ('a_valider','validee','litige','payee')),
  source text not null default 'photo' check (source in ('email','photo','import','plateforme')),
  commande_id uuid, document_id uuid references public.documents(id),
  lue_par_ia boolean not null default false$c$, true);
select app.table_module('lignes_facture', 'factures', $c$
  facture_id uuid references public.factures_achat(id), article_id uuid references public.articles(id),
  libelle text not null default '', quantite numeric not null default 1, unite text,
  prix_unitaire_ht numeric not null default 0, prix_precedent_ht numeric$c$);
select app.table_module('historique_prix', 'factures', $c$
  article_id uuid references public.articles(id), fournisseur_id uuid references public.fournisseurs(id),
  prix_ht numeric not null default 0, jour date not null default current_date$c$);

-- ================================================================ Stock
select app.table_module('emplacements_stock', 'stock', $c$ nom text not null default '', ordre integer not null default 0$c$);
select app.table_module('fiches_techniques', 'stock', $c$ article_id uuid references public.articles(id), portions numeric not null default 1, instructions text$c$);
select app.table_module('ingredients_fiche', 'stock', $c$
  fiche_id uuid references public.fiches_techniques(id), article_id uuid references public.articles(id),
  quantite numeric not null default 0, unite text$c$);
select app.table_module('mouvements_stock', 'stock', $c$
  article_id uuid references public.articles(id), quantite numeric not null default 0,
  type text not null default 'entree' check (type in ('entree','sortie','vente','perte','casse','inventaire')),
  origine text, reference_id uuid$c$);
select app.table_module('inventaires', 'stock', $c$ jour date not null default current_date, zone text, statut text not null default 'en_cours'$c$);
select app.table_module('lignes_inventaire', 'stock', $c$
  inventaire_id uuid references public.inventaires(id), article_id uuid references public.articles(id),
  quantite_comptee numeric, quantite_theorique numeric$c$);
select app.table_module('seuils', 'stock', $c$ article_id uuid references public.articles(id), seuil numeric not null default 0, quantite_cible numeric not null default 0$c$);

-- ================================================================ Commandes
select app.table_module('commandes_fournisseur', 'commandes', $c$
  fournisseur_id uuid references public.fournisseurs(id), livraison_prevue date,
  statut text not null default 'proposee' check (statut in ('proposee','validee','envoyee','recue','annulee')),
  propose_par_ia boolean not null default false, envoyee_le timestamptz, total_ht numeric$c$, true);
select app.table_module('lignes_commande', 'commandes', $c$
  commande_id uuid references public.commandes_fournisseur(id), article_id uuid references public.articles(id),
  quantite numeric not null default 0, prix_ht numeric$c$);
select app.table_module('receptions', 'commandes', $c$ commande_id uuid references public.commandes_fournisseur(id), recue_le timestamptz not null default now(), conforme boolean$c$);
select app.table_module('ecarts_reception', 'commandes', $c$
  reception_id uuid references public.receptions(id), article_id uuid references public.articles(id),
  attendu numeric, recu numeric, motif text$c$);

-- ================================================================ Cave (un vin = article type « vin » + cette fiche)
select app.table_module('vins', 'cave', $c$
  article_id uuid references public.articles(id),
  domaine text, appellation text, millesime integer, couleur text, region text,
  coefficient numeric not null default 3, prix_achat_ht numeric,
  prix_vente_ttc numeric, prix_verre_ttc numeric, au_verre boolean not null default false,
  quantite numeric not null default 0, emplacement text, lu_par_ia boolean not null default false$c$);
select app.table_module('emplacements_cave', 'cave', $c$ nom text not null default '', ordre integer not null default 0$c$);
select app.table_module('mouvements_cave', 'cave', $c$
  vin_id uuid references public.vins(id), quantite numeric not null default 0,
  type text not null default 'entree' check (type in ('entree','vente','verre','casse','inventaire')), origine text$c$);

-- ================================================================ Hygiène (HACCP)
select app.table_module('equipements_froid', 'hygiene', $c$ nom text not null default '', min_c numeric not null default 0, max_c numeric not null default 4$c$);
select app.table_module('releves_temperature', 'hygiene', $c$
  equipement_id uuid references public.equipements_froid(id), valeur numeric not null default 0,
  conforme boolean not null default true, releve_par text, action_corrective text$c$, true);
select app.table_module('taches_nettoyage', 'hygiene', $c$ libelle text not null default '', frequence text not null default 'quotidienne', zone text$c$);
select app.table_module('nettoyages_faits', 'hygiene', $c$ tache_id uuid references public.taches_nettoyage(id), jour date not null default current_date, fait_par text$c$, true);
select app.table_module('lots', 'hygiene', $c$
  article_id uuid references public.articles(id), produit text, numero_lot text, dlc date,
  fournisseur_id uuid references public.fournisseurs(id), recu_le timestamptz not null default now(),
  temperature_reception numeric, conforme boolean not null default true, document_id uuid references public.documents(id),
  lu_par_ia boolean not null default false$c$, true);
select app.table_module('etiquettes_dlc', 'hygiene', $c$ produit text not null default '', prepare_le timestamptz not null default now(), dlc timestamptz, lot_id uuid references public.lots(id)$c$);
select app.table_module('non_conformites', 'hygiene', $c$
  description text not null default '', action_corrective text,
  statut text not null default 'ouverte' check (statut in ('ouverte','traitee'))$c$, true);

-- ================================================================ Réservations
select app.table_module('tables_salle', 'reservations', $c$ nom text not null default '', places integer not null default 2, x numeric not null default 0, y numeric not null default 0$c$);
select app.table_module('reservations', 'reservations', $c$
  client_id uuid references public.clients(id), nom text not null default '', telephone text,
  couverts integer not null default 2, debut timestamptz not null default now(),
  table_id uuid references public.tables_salle(id),
  statut text not null default 'confirmee' check (statut in ('confirmee','arrivee','terminee','annulee','no_show')),
  allergies text, garantie_carte boolean not null default false, acompte_centimes integer not null default 0,
  source text not null default 'telephone' check (source in ('lien','telephone','google','sur_place'))$c$);

-- ================================================================ La Carte
select app.table_module('cartes', 'carte', $c$ nom text not null default '', type text not null default 'food' check (type in ('food','vins','softs','menu')), publiee_le timestamptz$c$);
select app.table_module('rubriques', 'carte', $c$ carte_id uuid references public.cartes(id), nom text not null default '', ordre integer not null default 0$c$);
select app.table_module('elements_carte', 'carte', $c$
  rubrique_id uuid references public.rubriques(id), article_id uuid references public.articles(id),
  nom text not null default '', description text, prix_ttc numeric not null default 0,
  allergenes text[] not null default '{}',               -- parmi les 14 allergènes réglementaires
  origine_viande text, traductions jsonb not null default '{}'::jsonb,
  cout_revient numeric, ordre integer not null default 0, visible boolean not null default true$c$);
select app.table_module('qr_codes', 'carte', $c$ carte_id uuid references public.cartes(id), url text, table_nom text$c$);

-- ================================================================ Devis et événements
select app.table_module('devis', 'devis', $c$
  client_id uuid references public.clients(id), numero text, objet text,
  date_evenement date, couverts integer,
  statut text not null default 'brouillon' check (statut in ('brouillon','envoye','signe','refuse','facture')),
  versement text not null default 'acompte' check (versement in ('acompte','arrhes')),
  versement_pct numeric not null default 30,
  total_ht numeric not null default 0, total_ttc numeric not null default 0$c$, true);
select app.table_module('lignes_devis', 'devis', $c$
  devis_id uuid references public.devis(id), libelle text not null default '',
  quantite numeric not null default 1, prix_unitaire_ht numeric not null default 0,
  taux_tva numeric not null default 10 check (taux_tva in (5.5, 10, 20))$c$);

-- ================================================================ Les Fidèles
select app.table_module('cartes_fidelite', 'fideles', $c$ client_id uuid references public.clients(id), numero text, wallet text, points integer not null default 0$c$);
select app.table_module('mouvements_points', 'fideles', $c$ client_id uuid references public.clients(id), points integer not null default 0, origine text, ticket_id uuid$c$);
select app.table_module('cartes_cadeaux', 'fideles', $c$ code text, montant_initial numeric not null default 0, solde numeric not null default 0, expire_le date, client_id uuid references public.clients(id)$c$);
-- Les campagnes ne partent qu'aux clients ayant donné leur consentement (contrôlé à l'envoi, côté serveur).
select app.table_module('campagnes', 'fideles', $c$
  nom text not null default '', canal text not null default 'email', message text,
  statut text not null default 'brouillon' check (statut in ('brouillon','validee','envoyee')),
  envoyee_le timestamptz, nb_destinataires integer$c$);

-- ================================================================ Ma Com'
select app.table_module('comptes_reseaux', 'macom', $c$ reseau text not null default '', identifiant text, connecte boolean not null default false$c$);
select app.table_module('publications', 'macom', $c$
  reseaux text[] not null default '{}', texte text not null default '', media_document_id uuid references public.documents(id),
  prevue_le timestamptz, statut text not null default 'proposee' check (statut in ('proposee','validee','publiee','refusee')),
  propose_par_ia boolean not null default false,
  parle_alcool boolean not null default false, conforme_evin boolean not null default true$c$);

-- ================================================================ Avis (aucun faux avis : on ne crée jamais d'avis, on les reçoit)
select app.table_module('avis', 'avis', $c$
  source text not null default 'google', auteur text, note integer, texte text,
  publie_le timestamptz, url text, a_risque boolean not null default false$c$);
select app.table_module('reponses_avis', 'avis', $c$
  avis_id uuid references public.avis(id), texte text not null default '',
  propose_par_ia boolean not null default true,
  statut text not null default 'proposee' check (statut in ('proposee','validee','publiee')), publiee_le timestamptz$c$);
select app.table_module('demandes_avis', 'avis', $c$ client_id uuid references public.clients(id), ticket_id uuid, canal text not null default 'sms', envoyee_le timestamptz$c$);

-- ================================================================ Compta
select app.table_module('exports_compta', 'compta', $c$
  periode text not null default to_char(now(),'YYYY-MM'), statut text not null default 'prepare',
  envoye_le timestamptz, contenu jsonb not null default '{}'::jsonb$c$, true);
select app.table_module('parametres_cabinet', 'compta', $c$ cabinet text, email text, logiciel text, jour_envoi integer not null default 5$c$);

-- ================================================================ Abonnements à la file d'événements
-- (qui traite quoi ; un module coupé garde ses événements en attente, rien n'est perdu)
select app.table_module('abonnements_evenements', 'socle', $c$ type text not null default '', module text not null default ''$c$);
