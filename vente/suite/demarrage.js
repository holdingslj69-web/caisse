// Formulaire de départ : une partie commune (une seule fois), puis une partie par module ouvert. Chaque partie est enregistrée tout de suite
// (suite_demarrage_enregistrer) dans les réglages du module. On peut passer, ou continuer plus tard.
import { sb, rpc, esc, toast } from '/caisse/js/outils.js';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const vue = $('#vue'), q = new URLSearchParams(location.search), PLUS_TARD = 'suite-demarrage-plus-tard';
const RETOUR = /^\/(schedule|caisse\/[a-z]+)?\/?$/.test(q.get('retour') || '') ? q.get('retour') : '/';
const champ = (n, l, v = '', plus = '') => `<label>${l}<input name="${n}" value="${esc(v)}" ${plus}></label>`;
const puces = (n, liste, choisis = [], type = 'checkbox') => `<div class="d-puces">${liste.map(([k, l]) => `<label><input type="${type}" name="${n}" value="${esc(k)}" ${choisis.includes(k) ? 'checked' : ''}><span>${esc(l)}</span></label>`).join('')}</div>`;
const JOURS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'], SERVICES = [['continu', 'Continu', '08:00', '18:00'], ['midi', 'Midi', '12:00', '14:30'], ['soir', 'Soir', '19:00', '22:30']];
const FAIT = [['cru', 'Poisson ou viande crus'], ['hache', 'Viande hachée sur place'], ['minute', 'Cuisson minute'], ['avance', 'Plats cuits à l\'avance'], ['chaud', 'Maintien au chaud'], ['friture', 'Friture'], ['congele', 'Congélation maison'], ['decongele', 'Décongélation'], ['oeufs', 'Œufs frais, mayonnaise'], ['sousvide', 'Sous vide'], ['planches', 'Planches, charcuterie'], ['emporter', 'Vente à emporter'], ['glace', 'Glaçons, tireuse']];
const APPAREILS = [['frigo', 'Frigo ou chambre froide (0 à 3 °C)'], ['bar', 'Frigo à boissons (0 à 6 °C)'], ['congelateur', 'Congélateur (−18 °C)']];
const appareil = (n = '', t = 'frigo') => `<div class="d-ligne" data-app><label>Nom<input data-k="nom" maxlength="80" value="${esc(n)}"></label><label>Type<select data-k="type">${APPAREILS.map(([k, l]) => `<option value="${k}" ${k === t ? 'selected' : ''}>${l}</option>`).join('')}</select></label><button type="button" class="d-x" data-oter aria-label="Retirer cet appareil">✕</button></div>`;
const fournisseur = i => `<div class="d-four" data-four><div class="d-deux"><label>Nom<input data-k="nom" maxlength="120"></label><label>Téléphone<input data-k="tel" type="tel" maxlength="30"></label><label>E-mail<input data-k="email" type="email" maxlength="120"></label><label>Délai de paiement, en jours<input data-k="delai" type="number" min="0" max="120" inputmode="numeric"></label></div>
  <p class="d-aide">Jours de commande</p><div class="d-puces">${JOURS.map((j, n) => `<label><input type="checkbox" data-jour="${n + 1}"><span>${j.slice(0, 3)}</span></label>`).join('')}</div></div>`;
const h = t => { const [a, b] = t.split(':'); return `${Number(a)}h${b === '00' ? '' : b}`; };

const ETAPES = {
  commun: { nom: 'Ton restaurant', intro: 'Ces informations servent à tous tes modules : tu ne les donnes qu\'une fois.',
    corps: d => { const i = d.identite || {}, c = d.reponses.commun || {}, [, cp, v] = (i.code_postal_ville || '').match(/^(\d{5})?\s*(.*)$/) || [];
      return `<fieldset><legend>L'essentiel</legend>${champ('prenom', 'Ton prénom', '', 'maxlength="40" autocomplete="given-name"')}${champ('enseigne', 'Nom du restaurant', i.enseigne || '', 'required maxlength="60" autocomplete="organization"')}
        <p class="d-aide">Quel genre d'endroit ?</p>${puces('type', ['Restaurant', 'Bistrot', 'Brasserie', 'Café, bar', 'Restauration rapide', 'Autre'].map(x => [x, x]), [c.type], 'radio')}</fieldset>
        <fieldset><legend>Coordonnées</legend>${champ('adresse', 'Adresse', i.adresse || '', 'maxlength="80" autocomplete="street-address"')}<div class="d-deux">${champ('code_postal', 'Code postal', cp || '', 'maxlength="5" inputmode="numeric" autocomplete="postal-code"')}${champ('ville', 'Ville', v || '', 'maxlength="45" autocomplete="address-level2"')}
        ${champ('telephone', 'Téléphone', i.telephone || '', 'type="tel" maxlength="20" autocomplete="tel"')}</div></fieldset>
        <fieldset><legend>Société</legend><p class="d-aide">Sur ton extrait Kbis. Sert au registre d'hygiène et aux documents d'embauche.</p><div class="d-deux">${champ('raison_sociale', 'Raison sociale', i.raison_sociale || '', 'maxlength="80"')}${champ('siret', 'SIRET (14 chiffres)', i.siret || '', 'inputmode="numeric" maxlength="18"')}</div></fieldset>`; },
    lire: f => ({ ...Object.fromEntries(new FormData(f)) }) },
  schedule: { nom: 'Schedule', intro: 'Pour préparer ton planning et les documents d\'embauche.',
    corps: () => `<fieldset><legend>Tes heures d'ouverture</legend><p class="d-aide">Règle les heures une fois, puis touche les services de chaque jour. Un jour sans service est fermé.</p>
        <div class="d-heures">${SERVICES.map(([k, l, a, b]) => `<div><b>${l}</b><input type="time" id="${k}-a" value="${a}" aria-label="${l}, début"> à <input type="time" id="${k}-b" value="${b}" aria-label="${l}, fin"></div>`).join('')}</div>
        ${JOURS.map((j, n) => `<div class="d-jour"><b>${j}</b><div class="d-puces" role="group" aria-label="${j}">${SERVICES.map(([k, l]) => `<label><input type="checkbox" data-j="${n + 1}" value="${k}"><span>${l}</span></label>`).join('')}</div></div>`).join('')}</fieldset>
      <fieldset><legend>Employeur</legend><div class="d-deux">${champ('code_ape', 'Code APE', '', 'maxlength="6" placeholder="56.10A pour un restaurant"')}${champ('sante_travail', 'Service de santé au travail', '', 'maxlength="160" placeholder="Son nom, si tu en as un"')}</div></fieldset>`,
    lire: f => { const c = $$('[data-j]:checked', f), o = Object.fromEntries(new FormData(f));
      if (c.length) o.horaires = Object.fromEntries(JOURS.map((_, n) => [n + 1, SERVICES.filter(([k]) => c.some(x => x.dataset.j === String(n + 1) && x.value === k)).map(([k]) => `${h($(`#${k}-a`, f).value)}–${h($(`#${k}-b`, f).value)}`).join(' · ') || 'Fermé']));
      return o; } },
  hygiene: { nom: 'Hygiène', intro: 'Tes relevés et ton plan sanitaire partiront de là.',
    corps: () => `<fieldset><legend>Tes frigos et congélateurs</legend><p class="d-aide">Un par un, avec le nom que l'équipe utilise.</p><div id="apps">${appareil('Chambre froide')}${appareil('Frigo du bar', 'bar')}${appareil('Congélateur', 'congelateur')}</div><button type="button" class="btn" data-plus="app">＋ Un autre appareil</button></fieldset>
      <fieldset><legend>Ce que tu fais</legend><p class="d-aide">Touche tout ce qui existe chez toi.</p>${puces('fait', FAIT, ['minute'])}</fieldset>
      <fieldset><legend>Plan sanitaire</legend><p class="d-aide">Remplis ce que tu sais. Le reste se complète dans Hygiène › Contrôle.</p><div class="d-deux">${champ('resp', 'Responsable de l\'hygiène', '', 'maxlength="200" placeholder="Prénom et nom"')}${champ('couverts', 'Repas servis par jour, environ', '', 'maxlength="20" inputmode="numeric"')}${champ('declaration', 'Date de déclaration d\'activité (DDPP)', '', 'type="date"')}${champ('ddpp', 'Téléphone de la DDPP de ton département', '', 'type="tel" maxlength="30"')}
        ${champ('nuis_presta', 'Entreprise contre les nuisibles', '', 'maxlength="200"')}${champ('degraissant', 'Produit pour nettoyer', '', 'maxlength="200"')}${champ('desinfectant', 'Produit pour désinfecter', '', 'maxlength="200"')}${champ('huiles', 'Qui reprend les huiles ?', '', 'maxlength="200"')}${champ('biodechets', 'Qui reprend les biodéchets ?', '', 'maxlength="200"')}</div></fieldset>`,
    lire: f => { const d = new FormData(f); return { ...Object.fromEntries(d), fait: d.getAll('fait'), equipements: $$('[data-app]', f).map(l => Object.fromEntries($$('[data-k]', l).map(i => [i.dataset.k, i.value]))) }; } },
  brigade: { nom: 'Achats & Marges', intro: 'Pour te proposer les bons prix et suivre tes fournisseurs.',
    corps: d => `<fieldset><legend>La marge brute que tu vises, en %</legend><p class="d-aide">Des repères courants sont déjà là. Tu pourras la changer plat par plat.</p><div class="d-deux">${champ('m_cuisine', 'Cuisine', d.marges?.cuisine || 70, 'type="number" min="30" max="95" inputmode="numeric"')}${champ('m_bar', 'Bar', d.marges?.bar || 75, 'type="number" min="30" max="95" inputmode="numeric"')}${champ('m_vin', 'Vin', d.marges?.vin || 70, 'type="number" min="30" max="95" inputmode="numeric"')}</div></fieldset>
      <fieldset><legend>Tes principaux fournisseurs</legend><p class="d-aide">Deux ou trois suffisent : les autres se créent avec tes factures. Ne note jamais leur RIB ici.</p><div id="fours">${fournisseur()}</div><button type="button" class="btn" data-plus="four">＋ Un autre fournisseur</button></fieldset>`,
    lire: f => ({ marges: { cuisine: $('[name=m_cuisine]', f).value, bar: $('[name=m_bar]', f).value, vin: $('[name=m_vin]', f).value },
      fournisseurs: $$('[data-four]', f).map(l => ({ ...Object.fromEntries($$('[data-k]', l).map(i => [i.dataset.k, i.value])), jours_commande: $$('[data-jour]:checked', l).map(i => i.dataset.jour) })).filter(x => x.nom.trim()) }) },
  carte: { nom: 'La Carte', intro: 'Ce qui s\'affiche en haut et en bas de ta carte.',
    corps: d => `<fieldset><legend>En haut</legend>${champ('sous_titre', 'Une phrase sous ton nom', d.reponses.commun?.type === 'Autre' ? '' : d.reponses.commun?.type || '', 'maxlength="80" placeholder="Ex. : cuisine maison depuis 1998"')}</fieldset>
      <fieldset><legend>En bas</legend>${champ('viandes', 'Origine des viandes', '', 'maxlength="300" placeholder="Ex. : bœuf, né, élevé et abattu en France"')}<p class="d-aide">L'origine des viandes doit être indiquée à tes clients. Mets-la à jour quand ton fournisseur change.</p>${champ('mention', 'Autre mention (facultatif)', '', 'maxlength="400"')}</fieldset>`,
    lire: f => Object.fromEntries(new FormData(f)) },
  macom: { nom: 'Ma Com\'', intro: 'Pour que tes textes te ressemblent.',
    corps: () => `<fieldset><legend>Ton style</legend>${puces('ton', [['Chaleureux, simple et gourmand', 'Chaleureux'], ['Drôle et décontracté', 'Drôle'], ['Élégant et sobre', 'Élégant'], ['Direct, phrases courtes', 'Direct']], ['Chaleureux, simple et gourmand'], 'radio')}${champ('a_eviter', 'Ce que tu ne veux jamais lire', '', 'maxlength="300" placeholder="Ex. : pas d\'emoji, pas de « foodies »"')}
        <p class="d-aide">Combien de publications par semaine ?</p>${puces('rythme', ['1', '2', '3', '5', '7'].map(x => [x, x]), ['3'], 'radio')}</fieldset>
      <fieldset><legend>Tes pages</legend><p class="d-aide">Colle l'adresse de chaque page que tu as. Jamais tes mots de passe.</p>${['instagram|Instagram', 'facebook|Facebook', 'tiktok|TikTok', 'google|Avis Google'].map(x => x.split('|')).map(([k, l]) => champ(k, l, '', 'type="url" placeholder="https://"')).join('')}</fieldset>`,
    lire: f => Object.fromEntries(new FormData(f)) },
};

let D, faits = 0, total = 0, brouillons = {};
function avancer() { const p = Math.round(100 * faits / Math.max(1, total)), b = $('.d-barre'); b.setAttribute('aria-valuenow', p); $('i', b).style.width = p + '%'; }
function etape() {
  const id = D.a_faire[0]; avancer(); if (!id) return fini();
  const E = ETAPES[id];
  $('#ou').textContent = total > 1 ? `Étape ${faits + 1} sur ${total}` : E.nom;
  vue.innerHTML = `<h1 tabindex="-1">${esc(E.nom)}</h1><p class="d-intro">${E.intro} Tout se change plus tard.</p><form novalidate>${E.corps(D)}<p class="erreur" role="alert"></p>
    <div class="d-pied"><button type="button" class="d-lien" data-tard>Finir plus tard</button>${id === 'commun' ? '' : '<button type="button" class="d-lien" data-passer>Passer cette étape</button>'}<button class="btn primary">Continuer</button></div></form>`;
  scrollTo(0, 0); $('h1', vue).focus();
  const f = $('form', vue), err = $('.erreur', f);
  f.addEventListener('click', e => {
    const p = e.target.closest('[data-plus]'), x = e.target.closest('[data-oter]');
    if (p) { const z = $(p.dataset.plus === 'app' ? '#apps' : '#fours', f); z.insertAdjacentHTML('beforeend', p.dataset.plus === 'app' ? appareil() : fournisseur()); $('input', z.lastElementChild).focus(); }
    if (x) x.closest('[data-app]').remove();
  });
  const suivant = async fn => {
    err.textContent = ''; $$('button', f).forEach(b => { b.disabled = true; });
    try { const r = await fn(); if (id === 'commun') { const i = await rpc('suite_demarrage_lire'); D = { ...i, a_faire: D.a_faire }; } D.a_faire = D.a_faire.filter(m => r.a_faire.includes(m)); faits++; etape(); }
    catch (e) { err.textContent = e.message; $$('button', f).forEach(b => { b.disabled = false; }); err.scrollIntoView({ block: 'center' }); }
  };
  f.addEventListener('submit', e => { e.preventDefault(); if (!f.reportValidity()) return; const { prenom, ...p } = E.lire(f);
    suivant(async () => { const r = await rpc('suite_demarrage_enregistrer', { p_module: id, p }); if (prenom?.trim()) await rpc('prenom_definir', { p_prenom: prenom.trim() }).catch(() => {}); return r; }); });
  $('[data-passer]', f)?.addEventListener('click', () => suivant(() => rpc('suite_demarrage_passer', { p_module: id })));
  $('[data-tard]', f).addEventListener('click', () => { try { sessionStorage.setItem(PLUS_TARD, '1'); } catch { /* rien */ } location.href = RETOUR; });
}
const LIENS = { schedule: ['Ajouter mon équipe', '/schedule/?vue=equipe'], hygiene: ['Ouvrir Hygiène', '/caisse/hygiene/'], brigade: ['Scanner ma première facture', '/caisse/achats/'], carte: ['Écrire ma carte', '/caisse/carte/'], macom: ['Ouvrir Ma Com\'', '/caisse/macom/'] };
let vus = [];
function fini() {
  $('#ou').textContent = 'Terminé';
  const l = vus.filter(m => LIENS[m]);
  vue.innerHTML = `<h1 tabindex="-1">C'est prêt</h1><p class="d-intro">Tes modules sont réglés. À la première ouverture de chacun, un mini-tuto te montre l'essentiel.</p>
    ${l.length ? `<div class="d-fin">${l.map(m => `<a href="${LIENS[m][1]}">${LIENS[m][0]}<span aria-hidden="true">›</span></a>`).join('')}</div>` : ''}<div class="d-pied"><a class="btn" href="/">Accueil</a></div>`;
  $('h1', vue).focus();
}
(async () => {
  if (!(await sb.auth.getSession()).data.session) { location.replace('/schedule/'); return; }
  try { D = await rpc('suite_demarrage_lire'); } catch (e) { vue.innerHTML = `<h1>Préparer mes modules</h1><p>${esc(e.message)}</p><a class="btn" href="/">Accueil</a>`; return; }
  const m = q.get('module') === 'documents' ? 'brigade' : q.get('module');
  D.a_faire.sort((a, b) => (a === 'commun' ? -2 : a === m ? -1 : 0) - (b === 'commun' ? -2 : b === m ? -1 : 0));
  // « Refaire » depuis Réglages : une seule partie
  if (q.has('refaire') && ETAPES[m]) D.a_faire = [m];
  vus = [...D.a_faire]; total = D.a_faire.length;
  if (!total) { location.replace(RETOUR); return; }
  etape();
})();
