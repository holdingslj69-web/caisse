// Page « Informations légales » (legal.html) : À propos, mentions légales, conditions générales, confidentialité.
// Ouverte à tous, sans compte. L'identité de l'établissement vient de la base (caisse_infos_legales, caisse_v24.sql),
// celle qui est déjà imprimée sur chaque ticket ; le reste du texte est commun à toutes les applis.
// Lien depuis le pied de page de chaque appli : legal.html?app=<appli>&v=<version>#<rubrique>
import { CONFIG } from './config.js';
import { APPLIS, piedDePage, VERSION } from './applis.js';

const page = document.getElementById('contenu');
const q = new URLSearchParams(location.search);
const depuis = q.get('app') || '';
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const lignes = l => l.filter(Boolean).join('<br>');

async function infos() {
  try {
    const r = await fetch(`${CONFIG.supabaseUrl}/rest/v1/rpc/caisse_infos_legales`, {
      method: 'POST', headers: { apikey: CONFIG.supabaseKey, 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(8000) });
    return r.ok ? (await r.json()) || {} : {};
  } catch { return {}; }
}
async function versionSchedule() {
  try { return (await import(new URL('../schedule/js/config.js', location.href).href)).CONFIG?.version || ''; } catch { return ''; }
}

const APPS = [
  ['caisse', 'Prise de commande, encaissement, notes, ouverture et fermeture de caisse'],
  ['gestion', 'Carte, plan de salle, ventes, clôtures, réglages, contrôle fiscal'],
  ['cuisine', 'Bons à préparer en cuisine et au bar'],
  ['brigade', 'Factures fournisseurs, prix d\'achat, inventaire, food cost'],
  ['carte', 'Carte des clients : QR code à table et version papier'],
  ['macom', 'Réseaux sociaux, avis clients, idées de publications'],
  ['hygiene', 'Hygiène (HACCP) : températures, nettoyage, traçabilité des produits, registre sanitaire'],
  ['aide', 'Mode d\'emploi, questions, signalement d\'un problème'],
  ['schedule', 'Planning, demandes, heures, registre du personnel ; pointeuse sur la tablette du Bistrot'],
  ['copilote', 'Pilotage du gérant : résultat du jour, prévisions (météo : MET Norway, licence CC BY 4.0), comparaison avec l\'année précédente'],
  ['primes', 'Primes sur objectifs de l\'équipe : cagnotte du trimestre, part de chaque salarié'],
  ['fideles', 'Programme de fidélité des clients (site séparé)'],
  ['documents', 'Classement des factures fournisseurs et autres documents de l\'entreprise (GED)'],
  ['verbatim', 'Comptes rendus de réunion du gérant et des responsables (transcription et résumé par une IA)'],
  ['site', 'Site internet du restaurant : présentation, carte, demandes de réservation, boutique en ligne (vins, traiteur) avec retrait sur place'],
];
const LIBRES = [
  ['supabase-js', 'MIT', 'connexion à la base de données'],
  ['QR Code Generator (Kazuhiko Arase)', 'MIT', 'QR codes des notes et de la carte'],
  ['jsQR', 'Apache 2.0', 'lecture des cartes de fidélité'],
  ['PDF.js (Mozilla)', 'Apache 2.0', 'lecture des factures en PDF (Brigade)'],
  ['SheetJS Community Edition', 'Apache 2.0', 'fichiers Excel (Brigade)'],
  ['Polices Lora, Playfair Display, Cormorant Garamond, Montserrat, Caveat, Special Elite', 'SIL Open Font License', 'mise en page de La Carte'],
];

function rendre(i, vSchedule) {
  const nom = i.enseigne || CONFIG.etablissement || 'Le Bistrot';
  const societe = i.raison_sociale || nom;
  const adresse = [i.adresse, i.code_postal_ville].filter(Boolean).join(', ');
  const contact = i.email_contact ? `<a href="mailto:${esc(i.email_contact)}">${esc(i.email_contact)}</a>` : '';
  const ecrireA = contact ? `à ${contact}` : adresse ? `par courrier à ${esc(societe)}, ${esc(adresse)}` : 'à l\'équipe, sur place';
  document.querySelector('[data-x=enseigne]').textContent = nom;
  document.querySelector('[data-x=ville]').textContent = i.code_postal_ville || '';
  document.title = `Informations légales · ${nom}`;
  const app = APPLIS.find(a => a.id === depuis);
  const version = id => (id === 'fideles' ? '' : id === 'schedule' ? vSchedule : VERSION);
  const maj = i.maj ? new Date(i.maj + 'T12:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : '';

  page.innerHTML = `
  <section id="apropos" class="lg-bloc">
    <h2>À propos</h2>
    ${app ? `<p class="lg-ici">Vous venez de <b>${esc(app.nom)}</b>${q.get('v') ? `, version <b>${esc(q.get('v'))}</b>` : ''}.</p>` : ''}
    <p>Les applis du Bistrot sont les outils de travail de l'équipe du restaurant « ${esc(nom)} ». Elles s'ouvrent dans le navigateur, sans rien installer, sur iPad, téléphone et ordinateur, et se partagent la même base de données : une commande prise en salle part en cuisine, ses ventes arrivent dans la gestion et dans Brigade, l'équipe pointe dans Schedule.</p>
    <div class="lg-table-defile"><table class="lg-table">
      <thead><tr><th>Appli et version</th><th>À quoi elle sert</th></tr></thead>
      <tbody>${APPS.map(([id, role]) => { const a = APPLIS.find(x => x.id === id); const v = version(id); return a ? `<tr class="${id === depuis ? 'ici' : ''}"><td><a href="${a.href}">${esc(a.nom)}</a>${v ? ` <span class="lg-v">v${esc(v)}</span>` : ''}</td><td>${esc(role)}</td></tr>` : ''; }).join('')}</tbody>
    </table></div>
    <h3>Logiciel de caisse</h3>
    <p>Nom : <b>Caisse du Bistrot</b>, version ${esc(VERSION)} (version majeure ${esc(String(VERSION).split('.')[0])}).${i.editeur ? ` Éditeur : ${esc(i.editeur)}.` : ''}
      Chaque vente est enregistrée sans pouvoir être modifiée ni supprimée : tickets numérotés sans trou, chaînés et signés, journal des événements,
      clôtures journalières, mensuelles et annuelles, archives et dossier pour le contrôle fiscal (article 286-I-3° bis du code général des impôts).</p>
    <h3>Composants libres utilisés</h3>
    <ul class="lg-liste">${LIBRES.map(([n, l, r]) => `<li><b>${esc(n)}</b> · licence ${esc(l)} · ${esc(r)}</li>`).join('')}</ul>
    <h3>Aide</h3>
    <p>Une question, un problème ? Ouvrez le <a href="/caisse/aide/">Mode d'emploi</a> (aussi dans le menu des applis, en touchant le logo) : il répond et prévient le gérant si besoin.</p>
  </section>

  <section id="mentions" class="lg-bloc">
    <h2>Mentions légales</h2>
    <p class="lg-ref">Article 6 de la loi n° 2004-575 du 21 juin 2004 pour la confiance dans l'économie numérique.</p>
    <h3>Éditeur du site</h3>
    <p>${lignes([`<b>${esc(societe)}</b>${i.enseigne && i.raison_sociale ? ` (nom commercial : ${esc(i.enseigne)})` : ''}`, esc(i.forme_capital),
      adresse && `Siège : ${esc(adresse)}`, esc(i.rcs), i.siret && `SIRET ${esc(i.siret)}`, i.tva_intra && `TVA intracommunautaire ${esc(i.tva_intra)}`,
      i.telephone && `Téléphone : ${esc(i.telephone)}`, contact && `E-mail : ${contact}`])}</p>
    ${i.directeur_publication ? `<h3>Directeur de la publication</h3><p>${esc(i.directeur_publication)}</p>` : ''}
    <h3>Hébergement</h3>
    <p><b>Pages des applis</b> : Cloudflare, Inc., 101 Townsend Street, San Francisco, CA 94107, États-Unis (cloudflare.com).
      Copie de secours : GitHub, Inc., 88 Colin P. Kelly Jr. Street, San Francisco, CA 94107, États-Unis (github.com).</p>
    <p><b>Base de données</b> : Supabase, Inc., 970 Toa Payoh North #07-04, Singapour 318992 (supabase.com)${i.hebergement_donnees ? ` ; ${esc(i.hebergement_donnees)}` : ''}.</p>
    <h3>Propriété intellectuelle</h3>
    <p>Les textes, photos, logos et la mise en page des applis appartiennent à ${esc(societe)} ou à leurs auteurs. Leur reproduction sans autorisation est interdite. Les composants libres restent soumis à leur propre licence (voir À propos).</p>
  </section>

  <section id="conditions" class="lg-bloc">
    <h2>Conditions générales</h2>
    <h3>Au restaurant : conditions de vente</h3>
    <ol class="lg-articles">
      <li><b>Prix.</b> Les prix de la carte sont en euros, toutes taxes comprises, service compris (prix nets).</li>
      <li><b>Note.</b> Une note est remise pour toute addition de 25 € TTC ou plus, et sur simple demande en dessous. Pour les frais professionnels, une note « repas complet » (nombre de couverts et montant) peut être imprimée en plus ; le détail reste disponible sur demande.</li>
      <li><b>Paiement.</b> L'addition se règle sur place, par les moyens proposés en caisse (espèces, carte bancaire, titres-restaurant dans les limites prévues par la réglementation…). Elle peut être partagée entre plusieurs personnes.</li>
      <li><b>Allergènes.</b> Les allergènes présents dans chaque plat sont indiqués sur la carte en ligne (QR code) et communiqués par l'équipe sur demande (règlement (UE) n° 1169/2011).</li>
      <li><b>Alcool.</b> La vente d'alcool aux mineurs est interdite (article L3342-1 du code de la santé publique). L'abus d'alcool est dangereux pour la santé, à consommer avec modération.</li>
      <li><b>Fidélité.</b> Le programme <a href="https://fideles-du-seze.pages.dev/" rel="noopener">Les Fidèles du Bistrot</a> est gratuit, facultatif et réservé aux personnes majeures. Les points n'ont pas de valeur en argent ; ils ne sont ni échangeables ni remboursables. Le QR code imprimé sur une note crédite les points de ce repas une seule fois, pendant une durée limitée ; une note annulée retire les points correspondants. Le règlement complet est sur le site des Fidèles.</li>
      <li><b>Réclamations.</b> Adressez-vous à l'équipe sur place ou écrivez ${ecrireA}.${i.mediateur ? ` Si le désaccord persiste, vous pouvez saisir gratuitement le médiateur de la consommation (articles L612-1 et suivants du code de la consommation) : ${esc(i.mediateur)}.` : ''}</li>
    </ol>
    <h3>Les applis de l'équipe : conditions d'utilisation</h3>
    <ol class="lg-articles">
      <li><b>Accès.</b> La caisse, l'espace gérant, Schedule, Brigade, La Carte, Ma Com' et Hygiène sont réservés à l'équipe du restaurant. Chacun a son compte et son code personnel, qu'il ne donne à personne. Le gérant ouvre et retire les accès.</li>
      <li><b>Traçabilité.</b> Pour des raisons fiscales, chaque opération de caisse (vente, annulation, remise, duplicata, ouverture du tiroir, fermeture) est enregistrée avec le nom de la personne, sans possibilité de modification ni de suppression.</li>
      <li><b>Pointage.</b> La pointeuse enregistre seulement les heures d'arrivée et de départ, sans géolocalisation ni photo. Chaque salarié consulte et signe ses propres relevés d'heures ; un relevé signé ne peut plus être modifié.</li>
      <li><b>Disponibilité.</b> Les applis sont fournies en l'état et peuvent être momentanément indisponibles (maintenance, réseau). Sans réseau, la caisse garde les articles saisis et les envoie dès le retour de la connexion.</li>
    </ol>
  </section>

  <section id="confidentialite" class="lg-bloc">
    <h2>Confidentialité</h2>
    <p>${esc(societe)} traite les données personnelles dans le respect du règlement général sur la protection des données (RGPD) et de la loi Informatique et Libertés. Nous ne collectons que ce qui est utile, et chaque personne de l'équipe ne voit que ce qui la concerne.</p>
    <h3>Responsable du traitement</h3>
    <p>${lignes([`<b>${esc(societe)}</b>`, esc(adresse), contact && `Contact : ${contact}`])}</p>
    <h3>Quelles données, pourquoi, combien de temps</h3>
    <div class="lg-table-defile"><table class="lg-table">
      <thead><tr><th>Pour qui</th><th>Données</th><th>Pourquoi</th><th>Conservation</th></tr></thead>
      <tbody>
        <tr><td>Clients fidèles</td><td data-l="Données">Prénom, e-mail, téléphone, date de naissance (majorité), points et passages ; offres par SMS seulement si vous l'avez accepté</td><td data-l="Pourquoi">Tenir votre carte de fidélité (contrat) ; offres (consentement, retirable à tout moment)</td><td data-l="Conservation">Tant que la carte est active, puis 3 ans au plus après le dernier passage</td></tr>
        <tr><td>Clients</td><td data-l="Données">Aucun nom sur les notes, sauf le prénom d'un fidèle qui présente sa carte</td><td data-l="Pourquoi">Obligation fiscale (ventes enregistrées)</td><td data-l="Conservation">6 ans (article L102 B du livre des procédures fiscales)</td></tr>
        <tr><td>Équipe : planning et heures</td><td data-l="Données">Identité, contrat, planning, heures pointées, absences, registre du personnel</td><td data-l="Pourquoi">Obligations de l'employeur et contrat de travail</td><td data-l="Conservation">Durée du contrat, puis délais légaux (registre : 5 ans après le départ ; décomptes d'heures : 1 an au moins ; doubles des fiches de paie : 5 ans)</td></tr>
        <tr><td>Équipe : caisse</td><td data-l="Données">Prénom et initiale, code personnel (chiffré), opérations faites en caisse</td><td data-l="Pourquoi">Obligation fiscale (traçabilité des opérations)</td><td data-l="Conservation">6 ans</td></tr>
        <tr><td>Équipe : Ma Com'</td><td data-l="Données">Photos déposées, avec l'accord des personnes photographiées</td><td data-l="Pourquoi">Communication du restaurant (consentement, droit à l'image)</td><td data-l="Conservation">Jusqu'au retrait de l'accord</td></tr>
        <tr><td>Réservations</td><td data-l="Données">Nom, téléphone (et e-mail facultatif pour une demande faite sur le site), nombre de personnes, notes ; allergies annoncées ; lien avec la carte des Fidèles si le client en a une</td><td data-l="Pourquoi">Gérer la réservation (mesures précontractuelles) ; allergies : sécurité du repas, à la demande du client</td><td data-l="Conservation">Allergies : effacées 2 jours après le repas ; nom et téléphone : 1 an</td></tr>
        <tr><td>Comptes rendus de réunion (Verbatim)</td><td data-l="Données">Titre, participants, transcription de la réunion et son résumé ; visibles uniquement par la personne qui les a créés. La dictée en direct passe par le service vocal du navigateur (Apple ou Google) ; le résumé est rédigé par l'IA de Cloudflare, qui ne garde rien</td><td data-l="Pourquoi">Garder la trace des rendez-vous professionnels (intérêt légitime) ; les personnes présentes sont prévenues avant toute prise de notes</td><td data-l="Conservation">Jusqu'à suppression par son auteur ; entretiens d'embauche effacés automatiquement au bout de 2 ans</td></tr>
        <tr><td>Boutique en ligne</td><td data-l="Données">Nom, téléphone, e-mail, produits commandés, jour et heure de retrait, confirmation d'avoir 18 ans (vin) ; le paiement par carte est fait chez Stripe : nous ne voyons jamais le numéro de carte</td><td data-l="Pourquoi">Exécuter la commande (contrat) ; obligations comptables et fiscales ; interdiction de vendre de l'alcool aux mineurs (obligation légale)</td><td data-l="Conservation">Téléphone et e-mail : 13 mois après le retrait ; commande (nom, produits, montant) : 10 ans (pièce comptable)</td></tr>
        <tr><td>Équipe : pourboires</td><td data-l="Données">Prénom du serveur, montant et date des pourboires reçus par carte</td><td data-l="Pourquoi">Reverser les pourboires et les déclarer (paie)</td><td data-l="Conservation">6 ans</td></tr>
        <tr><td>Équipe : Hygiène</td><td data-l="Données">Prénom et nom de la personne qui fait un relevé, un nettoyage, une réception ou une étiquette ; températures des frigos (saisies ou envoyées par les sondes)</td><td data-l="Pourquoi">Obligation de traçabilité sanitaire (règlement (CE) n° 852/2004, plan de maîtrise sanitaire)</td><td data-l="Conservation">Registre : le temps fixé par le plan de maîtrise sanitaire (à préciser) ; mesures brutes des sondes : 120 jours</td></tr>
        <tr><td>Mode d'emploi</td><td data-l="Données">Prénom, question posée, détails techniques de l'appareil (sans e-mail ni numéro)</td><td data-l="Pourquoi">Dépannage (intérêt légitime)</td><td data-l="Conservation">Jusqu'à la résolution, puis 1 an au plus</td></tr>
      </tbody>
    </table></div>
    <h3>Qui reçoit les données</h3>
    <p>Les personnes habilitées du restaurant, chacune pour ce qui la concerne ; l'expert-comptable ; l'administration fiscale ou l'inspection du travail lorsque la loi le prévoit.
      Prestataires techniques, qui agissent sur nos instructions : Supabase (base de données), Cloudflare (hébergement des pages et du site internet, assistant d'aide), Stripe (paiement en ligne de la boutique), FormSubmit (e-mails de signalement d'un problème).
      Certains sont des sociétés américaines : les transferts éventuels hors de l'Union européenne sont encadrés par les garanties prévues par le RGPD (clauses contractuelles types de la Commission européenne ou cadre de protection des données UE–États-Unis).</p>
    <h3>Vos droits</h3>
    <p>Vous pouvez demander l'accès à vos données, leur rectification, leur effacement, la limitation ou l'opposition à leur traitement, leur portabilité, et retirer votre consentement à tout moment. Écrivez ${ecrireA}. Nous répondons sous un mois.
      Si vous estimez que vos droits ne sont pas respectés, vous pouvez saisir la CNIL : 3 place de Fontenoy, TSA 80715, 75334 Paris Cedex 07 (cnil.fr).</p>
    <h3>Cookies et stockage dans le navigateur</h3>
    <p>Aucun cookie publicitaire ni de mesure d'audience. Les applis et le site gardent seulement dans votre navigateur ce qui est nécessaire à leur fonctionnement (connexion, appareil autorisé, préférences d'affichage, articles en attente sans réseau, panier de la boutique). Ce stockage strictement nécessaire ne demande pas de consentement (article 82 de la loi Informatique et Libertés).</p>
    <h3>Sécurité</h3>
    <p>Connexion chiffrée (HTTPS), droits vérifiés par la base de données pour chaque personne, codes personnels chiffrés, journal des opérations de caisse inaltérable.</p>
  </section>
  ${maj ? `<p class="lg-maj">Dernière mise à jour : ${esc(maj)}</p>` : ''}`;

  const pied = document.querySelector('.pied-bistrot');
  if (pied) { pied.innerHTML = piedDePage(app ? depuis : 'accueil', { version: q.get('v') || VERSION }); pied.dataset.rempli = '1'; }
  if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
}

Promise.all([infos(), versionSchedule()]).then(([i, v]) => rendre(i, v));
