// Espace gérant de la caisse : carte, tables, ventes et clôtures, journal, réglages et appareils.
// Même compte que Schedule (e-mail du gérant, ou identifiant d'un administrateur / manager).
import { CONFIG } from './config.js';
import { sb, rpc, traduire, eur, nb2, arrondi, dateHeure, dateCourte, isoJour, esc, html, brut, toast, modale, confirmer, demander,
  telecharger, MODES, MODES_LIB, TVA, DESTINATIONS, enregistrerSW, fonctionAbsente, boissonAlcoolisee, questionTvaAlcool } from './outils.js';
import { imprimer, docTicket, docRapport, versHtml } from './impression.js';
import { editeurPlan } from './plan-editeur.js';
import { telechargerDossierControle, dossierParMorceaux, verifierParMorceaux } from './dossier-controle.js';
import { memo } from './memo.js';
import { menuParLogo, PAGE_LEGALE, APPLIS, applisMasquees, definirMasquees, activerKiosque, PAGE_KIOSQUE } from './applis.js';
import { envoyerEmail, ETAT_EMAIL } from './signalement.js';
menuParLogo('#ecran-app .topbar .brand', 'gestion', [{ label: 'Se déconnecter', icone: '⎋', action: async () => { await sb.auth.signOut(); location.reload(); } }]);

const vue = document.getElementById('vue');
const G = { onglet: 'ventes', cats: [], arts: [], tables: [], params: null, catSel: null, periode: 'jour', debut: null, fin: null };

function check({ data, error }) { if (error) throw new Error(traduire(error.message)); return data; }

// ------------------------------------------------------------------ Connexion
async function connexion(identifiant, motdepasse) {
  const id = identifiant.trim();
  if (id.includes('@')) return check(await sb.auth.signInWithPassword({ email: id, password: motdepasse }));
  const r = await fetch(`${CONFIG.supabaseUrl}/functions/v1/compte-salarie`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey },
    body: JSON.stringify({ action: 'connexion', login: id.toLowerCase(), password: motdepasse }),
  }).catch(() => { throw new Error('Pas de connexion internet.'); });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erreur || 'Identifiant ou mot de passe incorrect.');
  return check(await sb.auth.setSession(j.session));
}

document.getElementById('form-login').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, err = document.getElementById('login-erreur');
  err.textContent = ''; f.querySelector('button').disabled = true;
  try { await connexion(f.identifiant.value, f.password.value); await ouvrir(); }
  catch (ex) { err.textContent = ex.message; }
  finally { f.querySelector('button').disabled = false; }
});

async function ouvrir() {
  const s = (await sb.auth.getSession()).data.session;
  document.getElementById('ecran-login').hidden = !!s;
  document.getElementById('ecran-app').hidden = !s;
  if (!s) return;
  let niveau = 'aucun';
  try { niveau = await rpc('mon_niveau'); } catch {}
  if (!['proprietaire', 'admin', 'manager'].includes(niveau)) {
    vue.innerHTML = html`<div class="carte-msg"><h2>Accès réservé</h2><p>La gestion de la caisse est réservée au gérant et aux responsables.</p><button class="btn" data-a="deconnexion">Se déconnecter</button></div>`;
    return;
  }
  // Case « Espace gérant » (Accès de l'équipe) : un responsable peut en être privé
  try { if (await rpc('acces_appli', { p_appli: 'gestion' }) === false) {
    vue.innerHTML = html`<div class="carte-msg"><h2>Accès retiré</h2><p>Le gérant t'a retiré l'accès à l'espace gérant. Vois avec lui si c'est une erreur.</p></div>`;
    return;
  } } catch { /* base sans les accès (acces_v1.sql) : comme avant */ }
  G.admin = niveau !== 'manager';
  G.niveau = niveau;
  rpc('caisse_version_gestion', { p_version: CONFIG.version }).catch(() => {});
  await charger();
  await chargerDossier();
  await compterProblemes();
  if (location.hash === '#problemes') G.onglet = 'problemes';
  if (location.hash === '#acces' && G.admin) G.onglet = 'acces';
  afficher();   // tout l'espace gérant sur ordinateur, iPad et téléphone (onglets en bas sur petit écran)
}

async function charger() {
  const [cats, arts, tables, params, salles, decors, options, postes] = await Promise.all([
    sb.from('caisse_categories').select('*').order('ordre').order('nom').then(check),
    sb.from('caisse_articles').select('*').order('ordre').order('nom').then(check),
    sb.from('caisse_tables').select('*').order('ordre').order('nom').then(check),
    sb.from('caisse_parametres').select('*').maybeSingle().then(check),
    sb.from('caisse_salles').select('*').order('ordre').order('nom').then(check),
    sb.from('caisse_decors').select('*').then(check),
    sb.from('caisse_options').select('*').order('ordre').order('nom').then(check),
    // postes de production (base v11) ; sans eux : Cuisine et Bar
    sb.from('caisse_postes').select('*').order('ordre').order('nom').then(r => (r.error ? null : r.data)),
  ]);
  Object.assign(G, { cats, arts, tables, params: params || {}, salles, decors, options, postes });
  if (!G.catSel || !cats.some(c => c.id === G.catSel)) G.catSel = cats[0]?.id || null;
  document.getElementById('etab').textContent = G.params.enseigne || 'Le Bistrot';
}

// ------------------------------------------------------------------ Navigation
const ONGLETS = [['ventes', 'Ventes', '📊'], ['carte', 'Carte', '🍽'], ['offres', 'Formules et happy hour', '🍹'], ['plan', 'Plan de salle', '🪑'], ['journal', 'Journal', '🗒'], ['appareils', 'Appareils', '📱'], ['pourboires', 'Pourboires', '💶'], ['reglages', 'Réglages', '⚙️'], ['acces', 'Accès équipe', '🔑'], ['applis', 'Applis affichées', '🧩'], ['problemes', 'Problèmes', '🛟'], ['controle', 'Contrôle fiscal', '🛡'], ['attestation', 'Attestation', '📜']];
// Onglet « Contrôle fiscal » : gérant et administrateurs, ou manager qui a le droit « Contrôle fiscal » (caisse › Profils et droits)
const voitControle = () => G.admin || !!G.dossier?.acces;
async function chargerDossier() { try { G.dossier = await rpc('caisse_dossier_infos'); } catch { G.dossier = null; } }
function afficher() {
  document.getElementById('tabs').innerHTML = ONGLETS.filter(([k]) => (k !== 'offres' || !applisMasquees().includes('offres') || G.onglet === 'offres') && (k !== 'attestation' || G.admin) && (k !== 'acces' || G.admin) && (k !== 'problemes' || G.voitProblemes) && (k !== 'controle' || voitControle()))
    .map(([k, l, i]) => `<button class="${k === (G.onglet === 'chiffres' ? 'ventes' : G.onglet) ? 'actif' : ''}" data-onglet="${k}"><span>${i}</span>${l}${k === 'problemes' && G.problemesOuverts ? ` <b class="badge-pb">${G.problemesOuverts}</b>` : ''}</button>`).join('');
  // l'éditeur de plan pose ses propres gestionnaires : on les retire en changeant d'onglet
  vue.onclick = vue.onchange = vue.onpointerdown = vue.onpointermove = vue.onpointerup = null;
  ({ chiffres: vueChiffres, carte: vueCarte, plan: () => editeurPlan(vue, G, { recharger: charger }), ventes: vueVentes, journal: vueJournal, appareils: vueAppareils, offres: vueOffres, pourboires: vuePourboires, reglages: vueReglages, acces: vueAcces, applis: vueApplis, problemes: vueProblemes, controle: vueControle, attestation: vueAttestation })[G.onglet]();
}
// Effet « Dock du Mac » sur la colonne d'onglets (ordinateur) : l'onglet sous la souris grossit, ses voisins un peu moins
(() => {
  const barre = document.getElementById('tabs');
  const actif = () => matchMedia('(min-width: 900px) and (hover: hover)').matches && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  let attente = 0;
  barre.addEventListener('mousemove', e => {
    if (!actif()) return;
    cancelAnimationFrame(attente);
    attente = requestAnimationFrame(() => barre.querySelectorAll('button').forEach(b => {
      const r = b.getBoundingClientRect(), d = Math.abs(e.clientY - (r.top + r.height / 2));
      b.style.transform = `scale(${(1 + 0.22 * Math.max(0, 1 - d / 110)).toFixed(3)})`;
    }));
  });
  barre.addEventListener('mouseleave', () => { cancelAnimationFrame(attente); barre.querySelectorAll('button').forEach(b => { b.style.transform = ''; }); });
})();
document.getElementById('tabs').addEventListener('click', e => {
  const b = e.target.closest('[data-onglet]'); if (!b) return;
  G.onglet = b.dataset.onglet; afficher(); window.scrollTo(0, 0);
});

const lectureSeule = () => (G.admin ? '' : '<p class="bandeau">Lecture seule : seuls le gérant et les administrateurs modifient la carte et les réglages.</p>');

// ------------------------------------------------------------------ Carte (façon L'Addition : tout se modifie en un geste)
function vueCarte() {
  const cat = G.cats.find(c => c.id === G.catSel);
  const arts = G.arts.filter(a => (G.catSel ? a.categorie_id === G.catSel : !a.categorie_id));
  const orphelins = G.arts.some(a => !a.categorie_id);
  vue.innerHTML = html`${brut(lectureSeule())}<div class="carte-gestion">
    <aside class="liste-cats">
      <h3>Catégories</h3>
      ${G.cats.map(c => html`<button class="cat-g ${c.id === G.catSel ? 'actif' : ''} ${c.actif ? '' : 'archive'}" data-cat="${c.id}" style="--c:${c.couleur}">
        ${c.logo ? html`<i class="logo-cat">${logoCat(c)}</i>` : brut('<i></i>')}<span>${c.nom}</span><small>${G.arts.filter(a => a.categorie_id === c.id && a.actif).length}</small></button>`)}
      ${orphelins ? html`<button class="cat-g ${!G.catSel ? 'actif' : ''}" data-cat=""><i></i><span>Sans catégorie</span></button>` : ''}
      ${G.admin ? brut('<button class="btn ghost" data-a="nouvelle-cat">＋ Catégorie</button><button class="btn" data-a="options">Options (cuisson, suppléments…)</button>') : ''}
    </aside>
    <section class="liste-arts">
      <div class="tete-section">
        <h2>${cat ? cat.nom : 'Sans catégorie'}</h2>
        ${cat && G.admin ? html`<button class="btn" data-a="modifier-cat">Modifier la catégorie</button>` : ''}
      </div>
      ${G.admin ? html`<form class="ajout-rapide" id="f-ajout">
        <input name="nom" placeholder="Nouvel article (ex. Croque-monsieur)" maxlength="40" required>
        <input name="prix" placeholder="Prix TTC" inputmode="decimal" required class="prix">
        <select name="tva" title="TVA">${TVA.map(t => html`<option value="${t}" ${brut(t === dernierTaux() ? 'selected' : '')}>${String(t).replace('.', ',')} %</option>`)}</select>
        <select name="destination" title="Imprimé en">${Object.entries(destinations()).map(([k, v]) => html`<option value="${k}" ${brut(k === derniereDest() ? 'selected' : '')}>${v}</option>`)}</select>
        <button class="btn primary">Ajouter</button>
      </form>` : ''}
      <table class="tableau articles">
        <thead><tr><th>Article</th><th>Prix TTC</th><th>TVA</th><th>Envoi</th><th>En vente</th><th></th></tr></thead>
        <tbody>${arts.map(a => html`<tr class="${a.actif ? '' : 'archive'}" data-art="${a.id}">
          <td><input data-champ="nom" value="${a.nom}" maxlength="40" ${brut(G.admin ? '' : 'disabled')}>${(a.options || []).length ? html`<small class="opts">${a.options.map(id => G.options.find(o => o.id === id)?.nom).filter(Boolean).join(' · ')}</small>` : ''}</td>
          <td><input data-champ="prix" value="${nb2(a.prix)}" inputmode="decimal" class="prix" ${brut(G.admin ? '' : 'disabled')}></td>
          <td><select data-champ="tva" ${brut(G.admin ? '' : 'disabled')}>${TVA.map(t => html`<option value="${t}" ${brut(Number(a.tva) === t ? 'selected' : '')}>${String(t).replace('.', ',')} %</option>`)}</select></td>
          <td><select data-champ="destination" ${brut(G.admin ? '' : 'disabled')}>${Object.entries(destinations(a.destination)).map(([k, v]) => html`<option value="${k}" ${brut(a.destination === k ? 'selected' : '')}>${v}</option>`)}</select></td>
          <td><label class="interrupteur"><input type="checkbox" data-champ="actif" ${brut(a.actif ? 'checked' : '')} ${brut(G.admin ? '' : 'disabled')}><span></span></label></td>
          <td class="fleches">${G.admin ? brut('<button class="icone" data-a="monter" title="Monter">↑</button><button class="icone" data-a="plus-art" title="Plus d\'options">⋯</button>') : ''}</td>
        </tr>`)}</tbody>
      </table>
      ${arts.length ? '' : brut('<p class="muted">Aucun article ici pour l\'instant.</p>')}
      ${tvaAVoir().length ? html`<p class="bandeau">⚠️ TVA à vérifier (l'alcool est à 20 %) : ${tvaAVoir().slice(0, 12).map(a => a.nom).join(', ')}${tvaAVoir().length > 12 ? '…' : ''}</p>` : ''}
      <p class="muted small">Chaque création ou changement de prix est tracé dans le journal de la caisse. Un article retiré de la vente reste dans l'historique des tickets.</p>
    </section>
  </div>`;
}
const tvaAVoir = () => G.arts.filter(a => a.actif && Number(a.tva) !== 20 && boissonAlcoolisee(a.nom, G.cats.find(c => c.id === a.categorie_id)?.nom));
const dernierTaux = () => Number(G.arts.filter(a => a.categorie_id === G.catSel).slice(-1)[0]?.tva ?? 10);
// Postes où un produit peut être envoyé (+ « Aucune ») ; garde le poste actuel même s'il a été retiré
function destinations(actuel) {
  if (!G.postes) return DESTINATIONS;
  const d = Object.fromEntries(G.postes.filter(p => p.actif || p.code === actuel).map(p => [p.code, p.nom]));
  return { ...d, aucune: 'Aucune' };
}
const derniereDest = () => G.arts.filter(a => a.categorie_id === G.catSel).slice(-1)[0]?.destination ?? 'cuisine';
const lirePrix = v => { const n = Number(String(v).replace(/\s|€/g, '').replace(',', '.')); return Number.isFinite(n) && n >= 0 ? arrondi(n) : null; };

async function majArticle(id, champ, valeur) {
  const a = G.arts.find(x => x.id === id);
  const patch = {};
  if (champ === 'prix') { const p = lirePrix(valeur); if (p == null) { toast('Prix invalide', 'err'); return vueCarte(); } patch.prix = p; }
  else if (champ === 'tva') patch.tva = Number(valeur);
  else if (champ === 'nom') { if (!valeur.trim()) return vueCarte(); patch.nom = valeur.trim(); }
  else patch[champ] = valeur;
  const nv = { ...a, ...patch }, cat = G.cats.find(c => c.id === a.categorie_id)?.nom;
  if (champ !== 'actif' && champ !== 'prix' && Number(nv.tva) !== 20 && boissonAlcoolisee(nv.nom, cat) && !(await confirmer(questionTvaAlcool(nv.nom, nv.tva), { ok: 'Garder quand même', danger: true }))) return vueCarte();
  try {
    const [r] = check(await sb.from('caisse_articles').update(patch).eq('id', id).select());
    Object.assign(a, r); toast('Enregistré ✓');
  } catch (e) { toast(e.message, 'err'); }
  vueCarte();
}

vue.addEventListener('change', e => {
  const tr = e.target.closest('[data-art]');
  if (tr && e.target.dataset.champ) {
    const c = e.target.dataset.champ;
    majArticle(tr.dataset.art, c, c === 'actif' ? e.target.checked : e.target.value);
  }
});

// Logo d'une catégorie : emoji ou petite image (réduite à 96 px et gardée dans la base, rien à héberger)
const EMOJIS_CATS = ['☕', '🍵', '🥤', '🧃', '🍺', '🍷', '🥂', '🍸', '🍹', '🥃', '🍾', '💧', '🥐', '🥗', '🍳', '🥩', '🍗', '🐟', '🍝', '🍔', '🍕', '🥪', '🧀', '🍟', '🍰', '🍨', '🍮', '🍫', '🧒', '⭐', '🌿', '🔥'];
function logoCat(k) {
  const l = k.logo || '';
  if (/^data:image\/(png|jpeg|webp|gif);base64,/.test(l)) return brut(`<img src="${esc(l)}" alt="">`);
  return l || (k.nom || '?').slice(0, 1);
}
function reduireImage(fichier, cote = 96) {
  return new Promise((resolve, reject) => {
    if (!/^image\//.test(fichier.type)) return reject(new Error('Choisis une image (PNG, JPG…).'));
    const img = new Image(), url = URL.createObjectURL(fichier);
    img.onload = () => {
      const cv = document.createElement('canvas'); cv.width = cv.height = cote;
      const x = cv.getContext('2d'), r = Math.max(cote / img.width, cote / img.height);
      const w = img.width * r, h = img.height * r;
      x.drawImage(img, (cote - w) / 2, (cote - h) / 2, w, h);
      URL.revokeObjectURL(url);
      const webp = cv.toDataURL('image/webp', .85);
      resolve(webp.startsWith('data:image/webp') ? webp : cv.toDataURL('image/png'));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Image illisible.')); };
    img.src = url;
  });
}

async function editerCategorie(c) {
  let logo = c?.logo || '';
  const m = modale(html`<form><h2>${c ? 'Modifier la catégorie' : 'Nouvelle catégorie'}</h2>
    <label>Nom<input name="nom" value="${c?.nom || ''}" maxlength="30" required placeholder="ex. Entrées, Vins, Softs"></label>
    <label>Couleur<input name="couleur" type="color" value="${c?.couleur || '#2f6f4f'}"></label>
    <div class="champ-logo"><span class="etiquette">Logo sur la caisse</span>
      <div class="logo-apercu" id="logo-apercu" style="--c:${c?.couleur || '#2f6f4f'}"></div>
      <div class="emojis">${EMOJIS_CATS.map(e => html`<button type="button" class="emoji" data-emoji="${e}">${e}</button>`)}</div>
      <div class="logo-actions"><label class="btn">Choisir une image…<input type="file" accept="image/*" id="logo-fichier" hidden></label>
        <button type="button" class="btn ghost" data-sans-logo>Sans logo</button></div></div>
    <label>Envoi en cuisine par défaut<select name="suite">${[0, 1, 2, 3, 4].map(n => html`<option value="${n}" ${brut((c?.suite ?? 0) === n ? 'selected' : '')}>${n ? 'Suite ' + n + (n === 1 ? ' (ex. entrées)' : n === 2 ? ' (ex. plats)' : n === 3 ? ' (ex. desserts)' : '') : 'Direct (boissons, cafés…)'}</option>`)}</select></label>
    ${c ? html`<label class="check"><input type="checkbox" name="actif" ${brut(c.actif ? 'checked' : '')}> Visible sur la caisse</label>` : ''}
    <div class="actions"><button type="button" class="btn" data-fermer>Annuler</button><button class="btn primary">Enregistrer</button></div></form>`);
  const apercu = () => { const r = logoCat({ logo }); m.querySelector('#logo-apercu').innerHTML = !logo ? '<small>aucun</small>' : typeof r === 'string' ? esc(r) : String(r); };
  apercu();
  m.querySelector('[name="couleur"]').oninput = e => m.querySelector('#logo-apercu').style.setProperty('--c', e.target.value);
  m.addEventListener('click', e => {
    const b = e.target.closest('[data-emoji], [data-sans-logo]'); if (!b) return;
    logo = b.dataset.emoji || ''; apercu();
  });
  m.querySelector('#logo-fichier').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { logo = await reduireImage(f); apercu(); } catch (ex) { toast(ex.message, 'err'); }
  };
  m.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const f = e.target;
    const v = { nom: f.nom.value.trim(), couleur: f.couleur.value, suite: Number(f.suite.value) };
    if (logo !== (c?.logo || '')) v.logo = logo || null;
    if (c) v.actif = f.actif.checked; else v.ordre = G.cats.length;
    try {
      const [r] = check(c ? await sb.from('caisse_categories').update(v).eq('id', c.id).select() : await sb.from('caisse_categories').insert(v).select());
      m.fermer(); await charger(); G.catSel = r.id; vueCarte();
    } catch (ex) { toast(ex.message, 'err'); }
  };
}

async function optionsArticle(a) {
  const m = modale(html`<form><h2>${a.nom}</h2>
    <label>Catégorie<select name="cat"><option value="">Sans catégorie</option>${G.cats.map(c => html`<option value="${c.id}" ${brut(c.id === a.categorie_id ? 'selected' : '')}>${c.nom}</option>`)}</select></label>
    <label>Couleur du bouton (sinon celle de la catégorie)<input name="couleur" type="color" value="${a.couleur || G.cats.find(c => c.id === a.categorie_id)?.couleur || '#2f6f4f'}"></label>
    <label class="check"><input type="checkbox" name="sansCouleur" ${brut(a.couleur ? '' : 'checked')}> Utiliser la couleur de la catégorie</label>
    <h3>Options proposées à la commande</h3>
    ${G.options.length ? html`<div class="liste-check">${G.options.map(o => html`<label class="check"><input type="checkbox" name="opt" value="${o.id}" ${brut((a.options || []).includes(o.id) ? 'checked' : '')}> ${o.nom} <small class="muted">${o.choix.map(c => c.nom).join(', ')}</small></label>`)}</div>`
      : brut('<p class="muted small">Aucune option : crée-les avec le bouton « Options » sous les catégories (cuisson, accompagnements, suppléments…).</p>')}
    <label>Référence Brigade (facultatif)<input name="ref" value="${a.ref_externe || ''}" maxlength="60"></label>
    <div class="actions"><button type="button" class="btn" data-dupliquer>Dupliquer</button><button type="button" class="btn" data-fermer>Annuler</button><button class="btn primary">Enregistrer</button></div></form>`);
  m.querySelector('form').onsubmit = async e => {
    e.preventDefault(); const f = e.target;
    try {
      const options = [...f.querySelectorAll('[name=opt]:checked')].map(x => x.value);
      check(await sb.from('caisse_articles').update({ categorie_id: f.cat.value || null, couleur: f.sansCouleur.checked ? null : f.couleur.value, ref_externe: f.ref.value.trim() || null, options }).eq('id', a.id));
      m.fermer(); await charger(); vueCarte();
    } catch (ex) { toast(ex.message, 'err'); }
  };
  m.querySelector('[data-dupliquer]').onclick = async () => {
    try {
      check(await sb.from('caisse_articles').insert({ categorie_id: a.categorie_id, nom: (a.nom + ' (copie)').slice(0, 40), prix: a.prix, tva: a.tva, destination: a.destination, couleur: a.couleur, ordre: a.ordre + 1, options: a.options || [] }));
      m.fermer(); await charger(); vueCarte();
    } catch (ex) { toast(ex.message, 'err'); }
  };
}

async function monterArticle(id) {
  const liste = G.arts.filter(a => a.categorie_id === G.catSel);
  const i = liste.findIndex(a => a.id === id); if (i <= 0) return;
  [liste[i - 1], liste[i]] = [liste[i], liste[i - 1]];
  try { await Promise.all(liste.map((a, k) => sb.from('caisse_articles').update({ ordre: k }).eq('id', a.id).then(check))); await charger(); vueCarte(); }
  catch (e) { toast(e.message, 'err'); }
}

// ------------------------------------------------------------------ Options (cuisson, accompagnements, suppléments)
function gererOptions() {
  const m = modale('<div id="opts"></div>', { large: true });
  const zone = m.querySelector('#opts');
  const dessiner = () => {
    zone.innerHTML = html`<h2>Options</h2><p class="muted small">Proposées au serveur quand il touche l'article (ex. Cuisson : bleu, saignant, à point). Un supplément s'ajoute au prix.</p>
      <table class="tableau compact"><tbody>${G.options.map(o => html`<tr><td><strong>${o.nom}</strong><br><small class="muted">${o.choix.map(c => c.nom + (Number(c.prix) ? ` (+${nb2(c.prix)} €)` : '')).join(', ')}</small></td>
        <td>${o.min ? 'obligatoire' : 'facultatif'}${o.max > 1 ? ` · ${o.max} max` : ''}</td>
        <td>${G.arts.filter(a => (a.options || []).includes(o.id)).length} article(s)</td>
        <td class="fleches"><button class="btn petit" data-edit="${o.id}">Modifier</button></td></tr>`)}</tbody></table>
      ${G.options.length ? '' : brut('<p class="muted">Aucune option pour l\'instant.</p>')}
      <div class="actions"><button class="btn" data-fermer>Fermer</button><button class="btn primary" data-edit="">＋ Nouvelle option</button></div>`;
  };
  zone.addEventListener('click', e => { const b = e.target.closest('[data-edit]'); if (b) editerOption(G.options.find(o => o.id === b.dataset.edit), dessiner); });
  dessiner();
}

function editerOption(o, apres) {
  let choix = o ? o.choix.map(c => ({ ...c })) : [{ nom: '', prix: 0 }];
  const etat = { nom: o?.nom || '', oblig: !!o?.min, max: o?.max || 1 };
  const m = modale('<form id="f-opt"></form>');
  const f = m.querySelector('form');
  const dessiner = () => {
    f.innerHTML = html`<h2>${o ? 'Modifier l\'option' : 'Nouvelle option'}</h2>
      <label>Nom<input name="nom" value="${etat.nom}" maxlength="30" required placeholder="ex. Cuisson, Accompagnement, Suppléments"></label>
      <div class="row"><label class="check"><input type="checkbox" name="oblig" ${brut(etat.oblig ? 'checked' : '')}> Choix obligatoire</label>
        <label>Nombre de choix maximum<input name="max" type="number" min="1" max="10" value="${etat.max}"></label></div>
      <h3>Choix</h3>
      ${choix.map((c, i) => html`<div class="choix-ligne"><label>Libellé<input data-i="${i}" data-k="nom" value="${c.nom}" maxlength="30" required></label>
        <label>Supplément €<input data-i="${i}" data-k="prix" value="${nb2(c.prix)}" inputmode="decimal" class="prix"></label>
        <button type="button" class="icone" data-retirer="${i}" title="Retirer">✕</button></div>`)}
      <button type="button" class="btn petit" data-ajout-choix>＋ Ajouter un choix</button>
      <div class="actions">${o ? brut('<button type="button" class="btn danger" data-suppr>Supprimer</button>') : ''}<button type="button" class="btn" data-fermer>Annuler</button><button class="btn primary">Enregistrer</button></div>`;
  };
  const lire = () => (Object.assign(etat, { nom: f.nom.value, oblig: f.oblig.checked, max: f.max.value }), f.querySelectorAll('[data-i]')).forEach(inp => { choix[inp.dataset.i][inp.dataset.k] = inp.dataset.k === 'prix' ? Number(String(inp.value).replace(',', '.')) || 0 : inp.value.trim(); });
  f.addEventListener('click', async e => {
    if (e.target.closest('[data-ajout-choix]')) { lire(); choix.push({ nom: '', prix: 0 }); dessiner(); }
    const r = e.target.closest('[data-retirer]'); if (r) { lire(); choix.splice(Number(r.dataset.retirer), 1); dessiner(); }
    if (e.target.closest('[data-suppr]')) {
      if (!(await confirmer(`Supprimer l'option « ${o.nom} » ? Elle sera retirée des articles.`, { ok: 'Supprimer', danger: true }))) return;
      try {
        for (const a of G.arts.filter(x => (x.options || []).includes(o.id))) check(await sb.from('caisse_articles').update({ options: a.options.filter(id => id !== o.id) }).eq('id', a.id));
        check(await sb.from('caisse_options').delete().eq('id', o.id)); m.fermer(); await charger(); apres();
      } catch (ex) { toast(ex.message, 'err'); }
    }
  });
  f.onsubmit = async e => {
    e.preventDefault(); lire();
    const propres = choix.filter(c => c.nom).map(c => ({ nom: c.nom, prix: arrondi(Math.max(0, c.prix)) }));
    if (!propres.length) return toast('Ajoute au moins un choix.', 'err');
    const v = { nom: f.nom.value.trim(), choix: propres, min: f.oblig.checked ? 1 : 0, max: Math.max(1, Math.min(10, Number(f.max.value) || 1)) };
    try {
      check(o ? await sb.from('caisse_options').update(v).eq('id', o.id) : await sb.from('caisse_options').insert({ ...v, ordre: G.options.length }));
      m.fermer(); await charger(); apres(); toast('Enregistré ✓');
    } catch (ex) { toast(ex.message, 'err'); }
  };
  dessiner();
}

// ------------------------------------------------------------------ Chiffres clés (iPad / téléphone du gérant)
let minuteurChiffres;
async function vueChiffres() {
  let c;
  try { c = await rpc('caisse_chiffres_cles'); } catch (e) { vue.innerHTML = html`<p class="erreur">${e.message}</p>`; return; }
  const a = c.aujourdhui, s = c.semaine_derniere;
  const evol = (x, y) => { if (!Number(y)) return ''; const p = Math.round(((x - y) / Math.abs(y)) * 100); return html`<em class="${p >= 0 ? 'hausse' : 'baisse'}">${p >= 0 ? '▲' : '▼'} ${Math.abs(p)} %</em>`; };
  const tm = x => { const n = x.nb_ventes - (x.nb_avoirs || 0); return n > 0 ? x.total_ttc / n : 0; };   // une vente annulée par un avoir ne compte pas (comme dans Ventes)
  const maxH = Math.max(1, ...c.par_heure.map(h => Number(h.ttc)));
  vue.innerHTML = html`<div class="chiffres-cles">
    <div class="tete-section"><div><h2>En direct</h2><p class="muted small">${dateCourte(c.jour)} · comparé au même jour la semaine dernière</p></div>
      <div class="actions gauche"><button class="btn" data-a="voir-ventes">‹ Toutes les ventes</button><button class="btn" data-a="rafraichir-chiffres">Actualiser</button></div></div>
    ${G.problemesOuverts ? brut(`<button class="bandeau-pb" data-seul="problemes">🛟 <b>${G.problemesOuverts} problème${G.problemesOuverts > 1 ? 's' : ''} signalé${G.problemesOuverts > 1 ? 's' : ''}</b> dans le mode d'emploi · voir et régler ›</button>`) : ''}
    <div class="chiffres grands">
      <div><small>CA TTC du jour${brut(memo('ca_ttc'))}</small><strong>${eur(a.total_ttc)}</strong>${evol(a.total_ttc, s.total_ttc)}</div>
      <div><small>En cours (non encaissé)${brut(memo('en_cours'))}</small><strong>${eur(c.en_cours.montant)}</strong><span class="muted small">${c.en_cours.tables} commande(s) · ${c.en_cours.couverts} cvt</span></div>
      <div><small>Couverts${brut(memo('couverts'))}</small><strong>${a.couverts}</strong>${evol(a.couverts, s.couverts)}</div>
      <div><small>Ticket moyen${brut(memo('ticket_moyen'))}</small><strong>${eur(tm(a))}</strong>${evol(tm(a), tm(s))}</div>
      <div><small>CA HT du jour${brut(memo('ca_ht'))}</small><strong>${eur(a.total_ht)}</strong></div>
      <div><small>Mois en cours TTC</small><strong>${eur(c.mois.total_ttc)}</strong>${evol(c.mois.total_ttc, c.mois_dernier.total_ttc)}</div>
    </div>
    <div class="deux-col">
      <section class="bloc"><h3>Ventes par heure</h3>
        <div class="barres">${c.par_heure.map(h => html`<div class="barre"><i style="height:${Math.round((h.ttc / maxH) * 100)}%"></i><small>${h.heure}h</small></div>`)}</div>
        ${c.par_heure.length ? '' : brut('<p class="muted">Pas encore de vente aujourd\'hui.</p>')}</section>
      <section class="bloc"><h3>Règlements</h3><table class="tableau compact"><tbody>${Object.entries(a.reglements).map(([m, v]) => html`<tr><td>${MODES_LIB[m] || m}</td><td>${eur(v)}</td></tr>`)}</tbody></table></section>
    </div>
    <div class="deux-col">
      <section class="bloc"><h3>Top ventes du jour</h3><table class="tableau compact"><tbody>${c.top.map(t => html`<tr><td>${t.libelle}</td><td>${t.quantite}</td><td>${eur(t.ttc)}</td></tr>`)}</tbody></table></section>
      <section class="bloc"><h3>Par serveur</h3><table class="tableau compact"><tbody>${c.par_serveur.map(x => html`<tr><td>${x.serveur}</td><td>${x.nb} ticket${x.nb > 1 ? 's' : ''}</td><td>${eur(x.ttc)}</td></tr>`)}</tbody></table></section>
    </div>
  </div>`;
  clearTimeout(minuteurChiffres);
  minuteurChiffres = setTimeout(() => { if (document.visibilityState === 'visible' && G.onglet === 'chiffres' && !document.querySelector('.modale-fond')) vueChiffres(); }, 60000);
}

// ------------------------------------------------------------------ Ventes, clôtures, intégrité
function bornes() {
  const auj = new Date(); const j = d => isoJour(d);
  const heureB = G.params.heure_bascule ?? 5;
  const jourCompta = new Date(auj.getTime() - heureB * 3600000);
  switch (G.periode) {
    case 'jour': return [j(jourCompta), j(jourCompta)];
    case 'hier': { const h = new Date(jourCompta); h.setDate(h.getDate() - 1); return [j(h), j(h)]; }
    case 'semaine': { const d = new Date(jourCompta); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return [j(d), j(jourCompta)]; }
    case 'mois': return [j(new Date(jourCompta.getFullYear(), jourCompta.getMonth(), 1)), j(jourCompta)];
    case 'mois-1': return [j(new Date(jourCompta.getFullYear(), jourCompta.getMonth() - 1, 1)), j(new Date(jourCompta.getFullYear(), jourCompta.getMonth(), 0))];
    default: return [G.debut, G.fin];
  }
}

async function vueVentes() {
  vue.innerHTML = '<div class="spinner"></div>';
  try { await rpc('caisse_clotures_a_jour'); } catch {}
  const [debut, fin] = bornes(); G.debut = debut; G.fin = fin;
  let r, tickets, clotures;
  try {
    [r, tickets, clotures] = await Promise.all([
      rpc('caisse_rapport', { p_debut: debut, p_fin: fin }),
      sb.from('caisse_tickets').select('id,numero,type,cree_le,table_nom,employe_nom,total_ttc,reglements,ticket_origine').gte('jour', debut).lte('jour', fin).order('numero', { ascending: false }).limit(500).then(check),
      sb.from('caisse_clotures').select('*').order('numero', { ascending: false }).limit(60).then(check),
    ]);
  } catch (e) { vue.innerHTML = html`<p class="erreur">${e.message}</p>`; return; }
  G.dernierRapport = r;
  const t = r.totaux;
  const rendus = {}; tickets.forEach(x => { if (x.ticket_origine) rendus[x.ticket_origine] = arrondi((rendus[x.ticket_origine] || 0) - Number(x.total_ttc)); });
  const annules = new Set(tickets.filter(x => rendus[x.id] != null && rendus[x.id] >= Number(x.total_ttc)).map(x => x.id));   // un avoir partiel n'annule pas le ticket
  const ventesValides = tickets.filter(x => x.type === 'vente' && !annules.has(x.id)).length;
  const panierMoyen = ventesValides ? t.total_ttc / ventesValides : 0;
  vue.innerHTML = html`<section class="bloc">
    <div class="periodes"><button class="puce" data-a="retour-chiffres">● En direct</button>${[['jour', 'Aujourd\'hui'], ['hier', 'Hier'], ['semaine', 'Cette semaine'], ['mois', 'Ce mois'], ['mois-1', 'Mois dernier'], ['libre', 'Dates…']].map(([k, l]) =>
      html`<button class="puce ${G.periode === k ? 'actif' : ''}" data-periode="${k}">${l}</button>`)}
      ${G.periode === 'libre' ? html`<input type="date" id="d1" value="${debut}"><input type="date" id="d2" value="${fin}"><button class="btn" data-a="periode-libre">OK</button>` : ''}</div>
    <p class="muted">${debut === fin ? dateCourte(debut) : `Du ${dateCourte(debut)} au ${dateCourte(fin)}`} · journée comptable${brut(memo('journee_comptable'))} de ${G.params.heure_bascule ?? 5} h à ${G.params.heure_bascule ?? 5} h</p>
    <div class="chiffres">
      <div><small>Chiffre d'affaires TTC${brut(memo('ca_ttc'))}</small><strong>${eur(t.total_ttc)}</strong></div>
      <div><small>HT${brut(memo('ca_ht'))}</small><strong>${eur(t.total_ht)}</strong></div>
      <div><small>Tickets payés</small><strong>${ventesValides}</strong>${annules.size ? html`<small>+ ${annules.size} annulé${annules.size > 1 ? 's' : ''}</small>` : ''}</div>
      <div><small>Couverts${brut(memo('couverts'))}</small><strong>${t.couverts}</strong></div>
      <div><small>Ticket moyen${brut(memo('ticket_moyen'))}</small><strong>${eur(panierMoyen)}</strong></div>
      <div><small>Avoirs${brut(memo('avoirs'))}</small><strong>${eur(t.avoirs_ttc)}</strong></div>
    </div>
    <div class="deux-col">
      <div><h3>TVA</h3><table class="tableau compact"><thead><tr><th>Taux</th><th>HT</th><th>TVA</th><th>TTC</th></tr></thead><tbody>
        ${t.tva.map(v => html`<tr><td>${nb2(v.taux).replace(',00', '')} %</td><td>${nb2(v.ht)}</td><td>${nb2(v.tva)}</td><td>${nb2(v.ttc)}</td></tr>`)}
        <tr class="total"><td>Total</td><td>${nb2(t.total_ht)}</td><td>${nb2(t.total_tva)}</td><td>${nb2(t.total_ttc)}</td></tr></tbody></table></div>
      <div><h3>Règlements</h3><table class="tableau compact"><tbody>${Object.entries(t.reglements).map(([m, v]) => html`<tr><td>${MODES_LIB[m] || m}</td><td>${eur(v)}</td></tr>`)}</tbody></table></div>
    </div>
    <div class="deux-col">
      <div><h3>Meilleures ventes</h3><table class="tableau compact"><tbody>${r.par_article.filter(a => Number(a.quantite) > 0).slice(0, 15).map(a => html`<tr><td>${a.libelle}</td><td>${a.quantite}</td><td>${eur(a.ttc)}</td></tr>`)}</tbody></table></div>
      <div><h3>Par serveur</h3><table class="tableau compact"><tbody>${r.par_serveur.map(s => html`<tr><td>${s.serveur || '—'}</td><td>${s.nb} ticket${s.nb > 1 ? 's' : ''}</td><td>${eur(s.ttc)}</td></tr>`)}</tbody></table>
        ${r.par_jour.length > 1 ? html`<h3>Par jour</h3><table class="tableau compact"><tbody>${r.par_jour.map(d => html`<tr><td>${dateCourte(d.jour)}</td><td>${d.nb} ticket${d.nb > 1 ? 's' : ''}</td><td>${d.couverts || 0} cvt</td><td>${eur(d.ttc)}</td></tr>`)}</tbody></table>` : ''}</div>
    </div>
    <div class="actions gauche">
      <button class="btn" data-a="export-csv">Export comptable (CSV)</button>
      <button class="btn" data-a="imprimer-rapport">Imprimer le rapport</button>
    </div>
  </section>

  <section class="bloc"><h3>Tickets (${tickets.length})</h3>
    <table class="tableau compact cliquable"><thead><tr><th>N°</th><th>Heure</th><th>Table</th><th>Serveur</th><th>Paiement</th><th>Montant</th></tr></thead><tbody>
    ${tickets.map(x => html`<tr data-ticket="${x.id}" class="${x.type === 'avoir' ? 'avoir' : annules.has(x.id) ? 'annule' : ''}">
      <td>${x.numero}</td><td>${dateHeure(x.cree_le)}</td><td>${x.type === 'avoir' ? 'Avoir' : x.table_nom || 'Comptoir'}</td><td>${x.employe_nom}</td>
      <td>${[...new Set(x.reglements.map(p => MODES_LIB[p.mode] || p.mode))].join(', ')}</td><td>${eur(x.total_ttc)}</td></tr>`)}</tbody></table>
  </section>

  <section class="bloc"><div class="tete-section"><h3>Clôtures (Z)</h3><span class="muted small">Faites automatiquement à la fin de chaque journée, mois et année.</span></div>
    <table class="tableau compact cliquable"><thead><tr><th>N°</th><th>Type</th><th>Période</th><th>TTC</th><th>Grand total perpétuel</th></tr></thead><tbody>
    ${clotures.map(z => html`<tr data-cloture="${z.id}"><td>${z.numero}</td><td>${{ jour: 'Journée', mois: 'Mois', annee: 'Année' }[z.type]}</td>
      <td>${z.debut === z.fin ? dateCourte(z.debut) : `${dateCourte(z.debut)} → ${dateCourte(z.fin)}`}</td><td>${eur(z.totaux.total_ttc)}</td><td>${eur(z.cumul)}</td></tr>`)}</tbody></table>
    ${clotures.length ? '' : brut('<p class="muted">Pas encore de clôture : la première sera faite automatiquement après la première journée de ventes.</p>')}
  </section>

  <section class="bloc"><h3>Données fiscales</h3>
    <p class="muted small">Total perpétuel : <strong>${eur(r.cumul || 0)}</strong>. Les tickets, clôtures, archives et le journal sont chaînés et signés ; ils ne peuvent être ni modifiés ni supprimés.
      Une archive est créée automatiquement à chaque fin de mois et d'exercice. <strong>Télécharge-la et garde-la 6 ans hors de Supabase</strong> (clé USB, disque, cloud) : une sauvegarde de la base n'est pas un archivage fiscal.</p>
    <div class="actions gauche"><button class="btn" data-a="verifier">Vérifier l'intégrité</button>
      <button class="btn" data-a="archives">Archives conservées</button>
      <button class="btn" data-a="export-fiscal">Export pour l'administration fiscale (période)</button>
      ${G.admin ? brut('<button class="btn" data-a="archive">Créer une archive de la période</button>') : ''}</div>
  </section>`;
  G.tickets = tickets; G.clotures = clotures;
}

async function voirTicketGestion(id) {
  const t0 = check(await sb.from('caisse_tickets').select('*').eq('id', id).single());
  const origine = t0.ticket_origine ? G.tickets?.find(x => x.id === t0.ticket_origine)?.numero : null;
  const avoirs = check(await sb.from('caisse_tickets').select('total_ttc,lignes').eq('ticket_origine', id));
  const annule = avoirs.length && -avoirs.reduce((s, a) => s + Number(a.total_ttc), 0) >= Number(t0.total_ttc) - 0.001;
  const dejaRendu = i => avoirs.reduce((s, a) => s - a.lignes.filter(l => l.ligne_origine === i).reduce((q, l) => q + l.quantite, 0), 0);
  const reste = t0.lignes.map((l, n) => ({ n, libelle: l.libelle, quantite: l.quantite - dejaRendu(n) })).filter(l => l.quantite > 0);
  const t = { ...t0, date: t0.cree_le, serveur: t0.employe_nom, table: t0.table_nom, tva: t0.detail_tva, appareil: t0.appareil_nom, empreinte: t0.signature.slice(0, 8), origine };
  const m = modale(html`<div class="apercu">${brut(versHtml(docTicket(t, G.params)))}</div>
    <p class="muted small">Empreinte : ${t0.hash.slice(0, 16)}… · chaînée au ticket précédent</p>
    <div class="actions">${G.admin && t0.type === 'vente' && !annule ? brut('<button class="btn danger" data-avoir>Annuler par un avoir</button>') : ''}<button class="btn" data-fermer>Fermer</button><button class="btn primary" data-dup-note>🖨 Duplicata</button></div>`, { large: true });
  m.querySelector('[data-dup-note]').addEventListener('click', () => { m.fermer(); voirNoteGerant(id); });
  m.querySelector('[data-avoir]')?.addEventListener('click', async () => {
    const motif = await demander(`Motif de l'annulation du ticket n°${t0.numero} ?`, { obligatoire: true });
    if (!motif) return;
    const moyens = t0.reglements.map(r => MODES_LIB[r.mode] || r.mode).join(' + ');
    let lignes = null;
    if (reste.reduce((s, l) => s + l.quantite, 0) > 1) {
      lignes = await new Promise(resolve => {
        const mm = modale(html`<h2>Que faut-il annuler ?</h2><p class="muted">Remboursement par le moyen de paiement du client : ${moyens}.</p>
          <form>${reste.map(l => html`<label class="row"><span>${l.libelle} (${l.quantite} au plus)</span><input type="number" name="n${l.n}" min="0" max="${l.quantite}" value="${l.quantite}" inputmode="numeric"></label>`)}
          <div class="actions"><button type="button" class="btn" data-fermer>Annuler</button><button class="btn danger">Créer l'avoir</button></div></form>`, { onClose: () => resolve(undefined) });
        mm.querySelector('form').addEventListener('submit', ev => { ev.preventDefault(); const f = ev.target; resolve(reste.map(l => ({ n: l.n, quantite: Math.max(0, Math.min(l.quantite, Number(f['n' + l.n].value) || 0)) })).filter(l => l.quantite)); mm.closest('.modale-fond').remove(); });
      });
      if (!lignes) return;
      if (!lignes.length) return toast('Choisis au moins un article.', 'err');
      if (lignes.length === reste.length && lignes.every((l, i) => l.quantite === reste[i].quantite)) lignes = null;
    } else if (!(await confirmer(`Créer un avoir pour le ticket n°${t0.numero} (remboursement : ${moyens}) ?`, { ok: 'Créer l\'avoir', danger: true }))) return;
    try {
      let a;
      if (lignes) a = await rpc('caisse_avoir_lignes_gerant', { p_ticket: id, p_motif: motif, p_mode: 'origine', p_lignes: lignes });
      else a = await rpc('caisse_avoir_gerant', { p_ticket: id, p_motif: motif, p_mode: 'origine' }).catch(e => {
        if (/remboursement inconnu/i.test(e.message)) return rpc('caisse_avoir_gerant', { p_ticket: id, p_motif: motif, p_mode: t0.reglements[0]?.mode || 'especes' }); throw e; }); m.fermer(); toast(`Avoir n°${a.numero} créé`); vueVentes(); }
    catch (e) { toast(e.message, 'err'); }
  });
}

function voirCloture(id) {
  const z = G.clotures.find(x => x.id === id);
  const titre = `CLÔTURE ${{ jour: 'JOURNALIÈRE', mois: 'MENSUELLE', annee: 'ANNUELLE' }[z.type]} (Z) n°${z.numero}`;
  const doc = docRapport(`${titre} - ${z.debut === z.fin ? dateCourte(z.debut) : dateCourte(z.debut) + ' au ' + dateCourte(z.fin)}`, { totaux: z.totaux, cumul: z.cumul }, G.params);
  const m = modale(html`<div class="apercu">${brut(versHtml(doc))}</div><p class="muted small">Tickets n°${z.totaux.premier_ticket ?? '—'} à n°${z.totaux.dernier_ticket ?? '—'} · empreinte ${z.hash.slice(0, 16)}…</p>
    <div class="actions"><button class="btn" data-fermer>Fermer</button><button class="btn primary" data-imp>Imprimer</button></div>`, { large: true });
  m.querySelector('[data-imp]').onclick = async () => { const r = await imprimer('ticket', doc, G.params.imprimantes || {}); if (!r.ok) toast(r.message, 'err'); };
}

// L'API de la base ne rend jamais plus de 1 000 lignes à la fois : on lit page par page jusqu'au bout
async function lireTout(requete, colonne = 'numero') {
  const tout = [];
  for (let dernier = null; ;) {
    let r = requete(); if (dernier != null) r = r.gt(colonne, dernier);
    const page = check(await r.order(colonne).limit(1000));
    if (!page.length) return tout;
    tout.push(...page); dernier = page[page.length - 1][colonne];
  }
}

async function exporterCsv() {
  const [debut, fin] = [G.debut, G.fin];
  try {
    const tickets = await lireTout(() => sb.from('caisse_tickets').select('*').gte('jour', debut).lte('jour', fin));
    const numeros = Object.fromEntries(tickets.map(t => [t.id, t.numero]));
    const manquants = [...new Set(tickets.filter(t => t.ticket_origine && !numeros[t.ticket_origine]).map(t => t.ticket_origine))];   // avoir d'une vente d'une autre période
    for (let i = 0; i < manquants.length; i += 100) for (const o of check(await sb.from('caisse_tickets').select('id,numero').in('id', manquants.slice(i, i + 100)))) numeros[o.id] = o.numero;
    const taux = [...new Set(tickets.flatMap(t => t.detail_tva.map(d => Number(d.taux))))].sort((a, b) => a - b);
    const modes = Object.keys(MODES_LIB);
    const n = v => nb2(v);
    const entete = ['Numéro', 'Type', 'Journée', 'Date et heure', 'Table', 'Serveur', 'Total TTC', 'Total HT', 'Total TVA',
      ...taux.flatMap(x => [`HT ${x} %`, `TVA ${x} %`]), ...modes.map(m => MODES_LIB[m] || m), 'Rendu', 'Ticket annulé', 'Empreinte'];
    const lignes = tickets.map(t => {
      const tv = Object.fromEntries(t.detail_tva.map(d => [Number(d.taux), d]));
      const rg = {}; t.reglements.forEach(r => { rg[r.mode] = (rg[r.mode] || 0) + Number(r.montant); });
      return [t.numero, t.type, t.jour, dateHeure(t.cree_le), t.table_nom, t.employe_nom, n(t.total_ttc), n(t.total_ht), n(t.total_tva),
        ...taux.flatMap(x => [n(tv[x]?.ht || 0), n(tv[x]?.tva || 0)]), ...modes.map(m => n(rg[m] || 0)), n(t.rendu),
        t.ticket_origine ? numeros[t.ticket_origine] ?? '' : '', t.hash.slice(0, 16)];
    });
    const csv = '﻿' + [entete, ...lignes].map(l => l.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
    telecharger(`ventes-${debut}-au-${fin}.csv`, csv, 'text/csv;charset=utf-8');
  } catch (e) { toast(e.message, 'err'); }
}

// ------------------------------------------------------------------ Vérification d'intégrité : chaînes, signatures HMAC (serveur) et sceaux ECDSA (ici, avec la clé publique)
const CHAINES_FR = { ticket: 'Ticket', journal: 'Journal', cloture: 'Clôture', archive: 'Archive', export: 'Export', sceaux: 'Signature', compteurs: 'Compteurs' };
function derVersBrut(der) {
  const o = Uint8Array.from(atob(der), c => c.charCodeAt(0)); let i = 2;
  const lire = () => { i++; const n = o[i++]; let v = o.slice(i, i + n); i += n; while (v.length > 32 && v[0] === 0) v = v.slice(1); const r = new Uint8Array(32); r.set(v, 32 - v.length); return r; };
  const r = lire(), s2 = lire(); const b = new Uint8Array(64); b.set(r); b.set(s2, 32); return b;
}
async function clePublique(pem) {
  const der = Uint8Array.from(atob(pem.replace(/-----[^-]+-----|\s/g, '')), c => c.charCodeAt(0));
  return crypto.subtle.importKey('spki', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
}
async function verifierSceaux(suivi) {
  let apres = 0, valides = 0; const invalides = [], cles = {};
  for (;;) {
    const p = await rpc('caisse_sceaux_page', { p_apres: apres, p_limite: 2000 });
    for (const k of p.cles) if (!cles[k.cle_id]) cles[k.cle_id] = await clePublique(k.pem);
    for (const x of p.sceaux) {
      const msg = new TextEncoder().encode(['CAISSE-SCEAU', 'v1', p.owner, x.chaine, x.numero, x.hash].join('|'));
      let bon = false;
      try { bon = !!cles[x.cle_id] && await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, cles[x.cle_id], derVersBrut(x.signature), msg); } catch {}
      if (bon) valides++; else invalides.push({ chaine: x.chaine, numero: x.numero });
      apres = x.id;
    }
    suivi?.(valides + invalides.length);
    if (p.sceaux.length < 2000) break;
  }
  return { valides, invalides };
}

async function verifier() {
  const m = modale(html`<h2>Vérification d'intégrité</h2><p class="muted" data-suivi>Recalcul de toutes les chaînes…</p><div class="spinner"></div>`, { large: true });
  try {
    const suivi = m.querySelector('[data-suivi]');
    let r;
    try {
      r = await verifierParMorceaux(p => rpc('caisse_dossier_partie', p), {}, t => { if (suivi) suivi.textContent = t; });
      rpc('caisse_dossier_noter_gerant', { p_code: 'verification', p_infos: { tickets: r.tickets, ruptures: r.ruptures } }).catch(() => {});
    } catch (e) { if (!fonctionAbsente(e)) throw e; r = await rpc('caisse_verifier'); }
    if (suivi) suivi.textContent = 'Contrôle des signatures ECDSA avec la clé publique…';
    const e = await verifierSceaux(n => { if (suivi) suivi.textContent = `Contrôle des signatures ECDSA… ${n}`; });
    rpc('caisse_verification_signatures', { p_valides: e.valides, p_invalides: e.invalides }).catch(() => {});
    const ruptures = [...(r.ruptures || []), ...e.invalides.map(x => ({ chaine: x.chaine, numero: x.numero, id: null, message: `${CHAINES_FR[x.chaine] || x.chaine} n°${x.numero} : signature ECDSA invalide (sceau falsifié ou clé inconnue).` }))];
    const integre = r.ok && !e.invalides.length;
    m.innerHTML = html`<div class="verif-resultat ${integre ? 'ok' : 'ko'}">${integre ? '✅ CHAÎNE INTÈGRE' : '⛔ CHAÎNE ROMPUE'}</div>
      <p>${r.tickets} ticket(s), ${r.evenements} événement(s) du journal, ${r.clotures} clôture(s), ${r.archives ?? 0} archive(s) et ${r.exports ?? 0} export(s) contrôlés :
        numérotation continue, chaînage SHA-256, signatures HMAC${r.sceaux ? html` et <b>${e.valides} signature(s) ECDSA</b> vérifiées avec la clé publique` : ''}.</p>
      ${ruptures.length ? html`<h3>Enregistrements qui rompent la chaîne</h3><table class="tableau compact"><thead><tr><th>Chaîne</th><th>N°</th><th>Identifiant</th><th>Problème</th></tr></thead><tbody>
        ${ruptures.map(x => html`<tr><td>${CHAINES_FR[x.chaine] || x.chaine || ''}</td><td>${x.numero ?? ''}</td><td><code>${x.id || '—'}</code></td><td>${x.message}</td></tr>`)}</tbody></table>` : ''}
      ${(r.alertes || []).length ? html`<ul class="liste-simple">${r.alertes.map(a => html`<li class="${a.grave ? 'erreur' : 'muted'}">${a.message}</li>`)}</ul>` : ''}
      <p class="muted small">Vérifié le ${dateHeure(r.verifie_le)} · le résultat est inscrit au journal sécurisé.</p>
      <div class="actions"><button class="btn primary" data-fermer>OK</button></div>`;
    m.querySelector('[data-fermer]').onclick = () => m.fermer();
  } catch (err) { m.fermer(); toast(err.message, 'err'); }
}

// Un ou plusieurs fichiers de la clé USB : leur empreinte SHA-256 est comparée à celles que la caisse a scellées
async function verifierFichiers(liste) {
  const z = document.getElementById('res-fichiers'); if (!z) return;
  z.innerHTML = '<div class="spinner"></div>';
  const lignes = [];
  for (const f of liste) {
    const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await f.arrayBuffer()))].map(b => b.toString(16).padStart(2, '0')).join('');
    let r; try { r = await rpc('caisse_empreinte_chercher', { p_empreinte: h, p_nom: f.name }); } catch (e) { r = { erreur: e.message }; }
    lignes.push({ f, h, r });
  }
  z.innerHTML = html`<table class="tableau compact"><thead><tr><th>Fichier</th><th>Résultat</th></tr></thead><tbody>${lignes.map(({ f, h, r }) => html`<tr>
    <td>${f.name}<br><small class="muted"><code>${h.slice(0, 24)}…</code></small></td>
    <td>${r.erreur ? html`<span class="erreur">${r.erreur}</span>` : r.trouve ? html`<b class="ok">✅ Authentique</b> — ${r.titre} (${dateHeure(r.le)})${r.scelle ? ' · signé ECDSA' : ''}`
      : html`<b class="erreur">⛔ Empreinte inconnue</b> — fichier modifié, ou qui ne vient pas de cette caisse. (Pour un dossier .zip, vérifie le .zip lui-même, pas le fichier de sceau.)`}</td></tr>`)}</tbody></table>`;
}

async function archive() {
  if ((new Date(G.fin) - new Date(G.debut)) / 86400000 > 93) return toast('Trois mois au plus par archive. Les mois et l\'année terminés sont déjà archivés tout seuls : « Archives conservées ».', 'err');
  try {
    const r = await rpc('caisse_archive', { p_debut: G.debut, p_fin: G.fin });
    telecharger(`archive-fiscale-n${r.numero}-${G.debut}-au-${G.fin}.json`, JSON.stringify(r, null, 1), 'application/json');
    toast('Archive créée, conservée dans la caisse et téléchargée : garde ce fichier 6 ans (clé USB, disque, cloud).');
  } catch (e) { toast(e.message, 'err'); }
}

// Archives conservées dans la caisse (mensuelles, annuelles, de période) : téléchargement avec notice et preuves
async function archivesConservees() {
  let liste;
  try { liste = await rpc('caisse_archives_liste'); } catch (e) { return toast(e.message, 'err'); }
  const TYPES = { mois: 'Mensuelle', annee: 'Annuelle (exercice)', periode: 'Période' };
  const m = modale(html`<h2>Archives fiscales conservées</h2>
    <p class="muted small">Chaque archive est figée, horodatée, chaînée et signée. Le fichier contient le texte archivé, son empreinte SHA-256 (vérifiable avec <code>sha256sum</code>) et une notice explicative.</p>
    <table class="tableau compact"><thead><tr><th>N°</th><th>Type</th><th>Période</th><th>Créée le</th><th>Empreinte</th><th></th></tr></thead><tbody>
    ${liste.length ? liste.map(a => html`<tr><td>${a.numero}</td><td>${TYPES[a.type] || a.type}</td><td>${dateCourte(a.debut)} → ${dateCourte(a.fin)}</td><td>${dateHeure(a.cree_le)}</td>
      <td><code>${a.empreinte.slice(0, 12)}…</code></td><td><button class="btn petit" data-dl="${a.id}">Télécharger</button></td></tr>`)
      : brut('<tr><td colspan="6" class="muted">Pas encore d\'archive : la première sera créée à la fin du premier mois de ventes.</td></tr>')}</tbody></table>
    <div class="actions"><button class="btn" data-fermer>Fermer</button></div>`, { large: true });
  m.addEventListener('click', async e => {
    const b = e.target.closest('[data-dl]'); if (!b) return;
    try {
      const f = await rpc('caisse_archive_fichier', { p_archive: b.dataset.dl });
      telecharger(`archive-fiscale-n${f.numero}-${f.debut}-au-${f.fin}.json`, JSON.stringify(f, null, 1), 'application/json');
      // Le texte archivé seul, pour vérifier l'empreinte avec sha256sum
      telecharger(`archive-fiscale-n${f.numero}-contenu.json`, f.contenu, 'application/json');
    } catch (err) { toast(err.message, 'err'); }
  });
}

// Export complet pour l'administration fiscale (format ouvert JSON + notice), avec contrôle d'intégrité
async function exportFiscal() {
  toast('Préparation de l\'export…');
  try {
    let r;
    try {
      const d = await dossierParMorceaux(p => rpc('caisse_dossier_partie', p), G.debut, G.fin, { archives: false, sceaux: false });
      r = d.export;
      await rpc('caisse_dossier_noter_gerant', { p_code: 'export_fiscal', p_infos: { debut: G.debut, fin: G.fin, tickets: r.tickets.length, ruptures: d.verification.ruptures } });
    } catch (e) { if (!fonctionAbsente(e)) throw e; r = await rpc('caisse_export_fiscal', { p_debut: G.debut, p_fin: G.fin }); }
    telecharger(`export-administration-fiscale-${G.debut}-au-${G.fin}.json`, JSON.stringify(r, null, 1), 'application/json');
    toast(r.verification?.ok ? 'Export téléchargé · intégrité vérifiée ✓' : 'Export téléchargé · ATTENTION : la vérification signale des anomalies', r.verification?.ok ? '' : 'err');
  } catch (e) { toast(e.message, 'err'); }
}

// ------------------------------------------------------------------ Attestation individuelle (BOI-LETTRE-000242)
// Se remplit avec les réglages et la version en service (CONFIG.version) : à chaque mise à jour, la version suit.
// Reste un PROJET (filigrane) tant que les tests fiscaux de la version ne sont pas passés et que les points de contrôle
// (BOFiP § 375 : éditeur ≠ utilisateur ; validation juridique et technique) ne sont pas confirmés.
const DEPOT = 'holdingslj69-web/caisse';
const ATT_DEFAUT = {
  editeur_raison: '', editeur_representant: '', editeur_qualite: 'Président', editeur_ville: 'Lyon', editeur_activite: false,
  utilisateur_raison: '', utilisateur_representant: '', utilisateur_ville: 'Lyon',
  date_marche: '', date_acquisition: '', date_utilisation: '', distributeur: '', licence: '',
  perimetre: 'Fonctionnalités de caisse : enregistrement des ventes et des règlements, avoirs, journal des événements, clôtures journalières, mensuelles et annuelles, archivage, export pour l\'administration, vérification d\'intégrité.',
  hors_perimetre: 'Gestion de la carte et des stocks, plan de salle, écran de cuisine, programme de fidélité, planning du personnel et impressions de commande en cuisine (fonctions sans incidence sur les données d\'encaissement).',
  validation_faite: false,
};
async function etatTestsFiscaux() {
  try {
    const r = await fetch(`https://api.github.com/repos/${DEPOT}/actions/workflows/tests-fiscaux.yml/runs?branch=main&per_page=1`);
    const run = (await r.json()).workflow_runs?.[0];
    return run ? { ok: run.conclusion === 'success', date: run.updated_at, lien: run.html_url, sha: run.head_sha.slice(0, 7) } : null;
  } catch { return null; }
}
// ------------------------------------------------------------------ Contrôle fiscal : tout télécharger en un geste pour le contrôleur
async function dossierControle(bouton) {
  const debut = document.getElementById('dc-debut')?.value || null, fin = document.getElementById('dc-fin')?.value || null;
  if (debut && fin && fin < debut) return toast('La date de fin est avant la date de début.', 'err');
  const b = bouton || document.querySelector('[data-a="dossier-controle"]');
  const texte = b?.innerHTML; if (b) { b.disabled = true; b.innerHTML = 'Préparation du dossier…'; }
  try {
    const r = await telechargerDossierControle((d, f) => rpc('caisse_dossier_controle', { p_debut: d, p_fin: f }), { debut, fin, enseigne: G.params?.enseigne,
      morceau: p => rpc('caisse_dossier_partie', p), noter: (code, infos) => rpc('caisse_dossier_noter_gerant', { p_code: code, p_infos: infos }), suivi: t => { if (b) b.textContent = t; },
      sceller: (nom, empreinte, nb, d, f) => rpc('caisse_export_sceller', { p_nom: nom, p_empreinte: empreinte, p_fichiers: nb, p_debut: d, p_fin: f }),
      sceau: id => rpc('caisse_export_sceau', { p_export: id }) });
    toast(`Dossier téléchargé et scellé : ${r.nom} et son fichier de sceau (${r.sceau === 'ecdsa' ? 'signé ECDSA' : 'signature ECDSA en attente'})${r.ok ? '' : ' — attention : la vérification signale une anomalie'}`, r.ok ? '' : 'err');
    await chargerDossier();
    if (G.onglet === 'controle' && !document.getElementById('tabs').hidden) vueControle();
  } catch (e) { toast(e.message, 'err'); }
  finally { if (b && b.isConnected) { b.disabled = false; b.innerHTML = texte; } }
}

function vueControle() {
  const D = G.dossier;
  if (!D) {
    vue.innerHTML = html`<section class="bloc"><h2>Contrôle fiscal</h2><p class="bandeau">Pour activer cet onglet, exécute une fois le script <code>supabase/caisse_v22.sql</code> dans Supabase › SQL Editor, puis recharge la page.</p></section>`;
    return;
  }
  const aujourdhui = isoJour(new Date());
  vue.innerHTML = html`<div class="controle-fiscal">
    <section class="bloc">
      <h2>🛡 Le jour du contrôle</h2>
      <p>Un seul bouton : il télécharge un fichier <b>.zip</b> avec toutes les données de la caisse. Donne-le au contrôleur sur une clé USB ou par e-mail.</p>
      <div class="row">
        <label>Du<input type="date" id="dc-debut" value="${D.premier_jour || aujourdhui}"></label>
        <label>Au<input type="date" id="dc-fin" value="${aujourdhui}" max="${aujourdhui}"></label>
      </div>
      <p class="muted small">Par défaut : depuis la première vente${D.premier_jour ? ` (${dateCourte(D.premier_jour)})` : ''} jusqu'à aujourd'hui. Le contrôleur peut demander une autre période : change les dates.</p>
      <div class="actions gauche"><button class="btn primary grand" data-a="dossier-controle">⬇︎ Tout télécharger pour le contrôleur</button></div>
      <p class="muted small">${D.tickets ?? 0} ticket(s) · ${D.archives ?? 0} archive(s)${D.derniere_archive ? ` (dernière : n°${D.derniere_archive.numero}, du ${dateCourte(D.derniere_archive.debut)} au ${dateCourte(D.derniere_archive.fin)})` : ''}${D.dernier_dossier ? ` · dernier dossier téléchargé le ${dateHeure(D.dernier_dossier)}` : ''}.
        Chaque téléchargement est noté dans le journal sécurisé.</p>
    </section>
    <section class="bloc">
      <h2>🔐 Vérifier que rien n'a été modifié</h2>
      <p>Recalcule toutes les chaînes depuis le premier ticket et contrôle chaque signature. Résultat : <b>CHAÎNE INTÈGRE</b>, ou la liste exacte des enregistrements qui posent problème.</p>
      <div class="actions gauche"><button class="btn primary" data-a="verifier">Vérifier l'intégrité</button></div>
      <h3 style="margin-top:18px">Un fichier de la clé USB</h3>
      <p class="muted small">Choisis un dossier .zip, une archive ou une copie de journée : la caisse dit s'il est authentique (identique à ce qui a été scellé) ou s'il a été modifié.</p>
      <label class="btn">📂 Choisir un ou plusieurs fichiers<input type="file" id="fichiers-usb" multiple hidden></label>
      <div id="res-fichiers"></div>
      <div id="etat-signature" class="muted small"></div>
    </section>
    <section class="bloc">
      <h2>Ce qu'il y a dans le dossier</h2>
      <ul class="liste-controle">
        <li><b>Toutes les ventes</b>, ticket par ticket et ligne par ligne (prix, TVA, moyens de paiement), et les avoirs (annulations).</li>
        <li><b>Les tickets Z</b> : clôtures du jour, du mois et de l'année, avec le total qui ne repart jamais à zéro.</li>
        <li><b>Le journal</b> : annulations, remises, ouvertures du tiroir, changements de prix…</li>
        <li><b>Toutes les archives</b> mensuelles et annuelles, depuis le début.</li>
        <li><b>La vérification d'intégrité</b> : la preuve que rien n'a été modifié.</li>
        <li>Les mêmes données en <b>tableaux CSV</b> (s'ouvrent dans Excel) et le fichier <b>README_STRUCTURE</b> qui décrit chaque colonne et le calcul des empreintes.</li>
        <li>Un fichier <b>LISEZ-MOI</b> qui explique tout au contrôleur.</li>
        <li>À côté du .zip, son <b>fichier de sceau</b> : empreinte du dossier et signature, pour prouver qu'il n'a pas été modifié.</li>
      </ul>
    </section>
    <section class="bloc">
      <h2>Ce que le contrôleur peut aussi demander</h2>
      <ul class="liste-controle">
        <li><b>Le certificat de la caisse</b> (voir ci-dessous). C'est la première chose demandée.</li>
        <li><b>Le fichier des écritures comptables (FEC)</b> : il vient du logiciel de l'expert-comptable, pas de la caisse.</li>
        <li><b>Les archives gardées hors de la caisse</b> (clé USB, disque) : 6 ans.</li>
      </ul>
    </section>
    <section class="bloc alerte-fiscale">
      <h2>⚠️ À régler avant l'ouverture : le certificat</h2>
      <p>Sans certificat ou attestation valable, l'amende est de <b>7 500 € par logiciel de caisse</b>. Comme cette caisse est faite « maison » pour le bistrot,
        seul un <b>certificat d'un organisme agréé</b> est en principe accepté (BOFiP § 375). <b>Cette caisse n'est pas déclarée conforme.</b>
        À décider avec l'expert-comptable : faire certifier cette caisse, ou encaisser avec une caisse du marché déjà certifiée.</p>
    </section>
    <section class="bloc">
      <h2>Qui peut télécharger ce dossier ?</h2>
      <p class="muted small">Le gérant et les administrateurs, toujours. Pour quelqu'un d'autre (si tu n'es pas là le jour du contrôle) : sur la caisse, menu ☰ › <b>Profils et droits</b>, coche <b>« Contrôle fiscal »</b> pour son profil.
        Il pourra alors télécharger le dossier depuis la caisse (menu ☰ › Contrôle fiscal, avec son code), ou ici s'il a un compte manager.</p>
    </section>
  </div>`;
  brancherControle();
}

async function brancherControle() {
  document.getElementById('fichiers-usb')?.addEventListener('change', e => { if (e.target.files.length) verifierFichiers([...e.target.files]); e.target.value = ''; });
  const z = document.getElementById('etat-signature'); if (!z) return;
  try {
    const i = await rpc('caisse_scellement_infos');
    z.innerHTML = i.actif ? html`🔏 Signature ECDSA active (clé <code>${i.cle_id}</code>) · ${i.sceaux} enregistrement(s) signé(s)${i.en_attente ? html` · ${i.en_attente} en cours de signature` : ''}
      · <button type="button" class="lien" data-cle>télécharger la clé publique</button>` : html`<span class="erreur">Service de signature ECDSA pas encore branché.</span>`;
    z.querySelector('[data-cle]')?.addEventListener('click', () => telecharger(`cle-publique-${i.cle_id}.pem`, i.pem, 'application/x-pem-file'));
  } catch { z.textContent = ''; }
}

async function vueAttestation() {
  if (!G.admin) { vue.innerHTML = '<p class="bandeau">Réservé à l\'administrateur.</p>'; return; }
  const p = G.params;
  const A = { ...ATT_DEFAUT, utilisateur_raison: p.raison_sociale || '', ...(p.attestation || {}) };
  const version = CONFIG.version, racine = String(version).split('.')[0];
  vue.innerHTML = '<div class="spinner"></div>';
  const tests = await etatTestsFiscaux();
  const memeEntite = A.editeur_raison && A.utilisateur_raison && A.editeur_raison.trim().toLowerCase() === A.utilisateur_raison.trim().toLowerCase();
  const controles = [
    [tests?.ok, tests ? html`Tests fiscaux automatiques ${tests.ok ? 'réussis' : 'en échec'} sur la dernière version (${dateHeure(tests.date)}, <a href="${tests.lien}" target="_blank" rel="noopener">voir le détail</a>)` : 'Tests fiscaux : résultat indisponible (vérifie sur GitHub › Actions)'],
    [!memeEntite || A.editeur_activite, memeEntite ? 'L\'éditeur et l\'utilisateur sont la même société : l\'attestation n\'est admise que si cette société a réellement une activité d\'édition de logiciels de caisse (BOFiP § 375) — sinon, seul un certificat d\'un organisme accrédité est valable.' : 'Éditeur et utilisateur sont deux sociétés distinctes (BOFiP § 375) — l\'activité d\'édition de l\'éditeur doit être réelle et prouvable.'],
    [A.validation_faite, 'Validation juridique (avocat ou expert-comptable) et technique de cette version confirmée.'],
    [A.editeur_raison && A.editeur_representant && A.utilisateur_raison && A.utilisateur_representant && A.date_marche && A.date_acquisition && A.date_utilisation, 'Toutes les rubriques obligatoires sont remplies.'],
  ];
  const definitive = controles.every(([ok]) => ok);
  const champ = (k, label, type = 'text', extra = '') => html`<label>${label}<input name="${k}" type="${type}" value="${A[k] || ''}" ${brut(extra)}></label>`;
  vue.innerHTML = html`<section class="bloc"><h2>📜 Attestation individuelle de conformité</h2>
    <p class="muted">Modèle officiel BOI-LETTRE-000242 (art. 286-I-3° bis du CGI). Elle se remplit avec tes réglages et suit automatiquement la version en service :
      <strong>Caisse du Bistrot ${version}</strong> (racine de version majeure <strong>${racine}</strong>, versions mineures ${racine}.x).</p>
    <div class="bandeau ${definitive ? 'ok' : 'alerte'}">${definitive ? '✓ Tous les points de contrôle sont confirmés : l\'attestation peut être générée sans la mention PROJET.'
      : 'Tant qu\'un point ci-dessous n\'est pas confirmé, le document porte la mention « PROJET — ne pas remettre à l\'administration ». Établir ou utiliser une fausse attestation est un délit (3 ans d\'emprisonnement, 45 000 € d\'amende, C. pén. art. 441-1).'}</div>
    <ul class="controles">${controles.map(([ok, t]) => html`<li class="${ok ? 'ok' : 'ko'}">${ok ? '✓' : '✗'} ${t}</li>`)}</ul>
  </section>
  <form class="bloc" id="f-att"><h3>Volet 1 — Éditeur du logiciel</h3>
    <p class="muted small">L'éditeur est la personne qui détient le code source et maîtrise ses paramètres (BOFiP § 300).</p>
    <div class="row">${champ('editeur_raison', 'Raison sociale de l\'éditeur')}${champ('editeur_representant', 'Représentant légal (Prénom NOM)')}</div>
    <div class="row">${champ('editeur_qualite', 'Qualité')}${champ('editeur_ville', 'Fait à (ville)')}</div>
    <div class="row">${champ('date_marche', 'Version mise en service le', 'date')}${champ('licence', 'Numéro de licence (s\'il en existe un)')}</div>
    <label>Périmètre couvert<textarea name="perimetre" rows="3">${A.perimetre}</textarea></label>
    <label>Fonctionnalités non couvertes<textarea name="hors_perimetre" rows="3">${A.hors_perimetre}</textarea></label>
    <label class="check"><input type="checkbox" name="editeur_activite" ${brut(A.editeur_activite ? 'checked' : '')}> L'éditeur exerce réellement une activité d'édition de logiciels de caisse, prouvable (code NAF, contrats, facturation)</label>
    <h3>Volet 2 — Entreprise qui utilise la caisse</h3>
    <div class="row">${champ('utilisateur_raison', 'Raison sociale de l\'utilisateur')}${champ('utilisateur_representant', 'Représentant légal (Prénom NOM)')}</div>
    <div class="row">${champ('date_acquisition', 'Logiciel acquis ou téléchargé le', 'date')}${champ('distributeur', 'Auprès de (distributeur — vide = l\'éditeur)')}</div>
    <div class="row">${champ('date_utilisation', 'Utilisé pour les clients particuliers depuis le', 'date')}${champ('utilisateur_ville', 'Fait à (ville)')}</div>
    <label class="check"><input type="checkbox" name="validation_faite" ${brut(A.validation_faite ? 'checked' : '')}> La validation juridique et technique de la version ${version} a été faite</label>
    <div class="actions gauche"><button class="btn" type="submit">Enregistrer</button>
      <button class="btn primary" type="button" data-att="pdf">${definitive ? 'Télécharger l\'attestation (PDF)' : 'Télécharger le PROJET d\'attestation (PDF)'}</button></div>
    <p class="muted small">Le document s'ouvre prêt à imprimer : choisis « Enregistrer en PDF ». Signe les deux volets à la main, et garde-les avec la documentation technique (docs/CONFORMITE-FISCALE.md). Chaque génération est inscrite au journal.</p>
  </form>`;
  const lire = () => {
    const f = vue.querySelector('#f-att'); const v = { ...A };
    for (const el of f.elements) if (el.name) v[el.name] = el.type === 'checkbox' ? el.checked : el.value.trim();
    return v;
  };
  const enregistrer = async () => {
    const v = lire();
    check(await sb.from('caisse_parametres').update({ attestation: v, updated_at: new Date().toISOString() }).eq('owner_id', G.params.owner_id));
    G.params.attestation = v;
  };
  vue.querySelector('#f-att').onsubmit = async e => {
    e.preventDefault();
    try { await enregistrer(); toast('Attestation enregistrée'); vueAttestation(); } catch (err) { toast(err.message, 'err'); }
  };
  vue.querySelector('[data-att="pdf"]').onclick = async () => {
    try { await enregistrer(); } catch (err) { return toast(err.message, 'err'); }
    const v = G.params.attestation;
    const pageHtml = documentAttestation(v, version, racine, !definitive, tests);
    const empreinte = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pageHtml)))).map(b => b.toString(16).padStart(2, '0')).join('');
    try { await rpc('caisse_attestation_generee', { p_version: version, p_empreinte: empreinte, p_projet: !definitive }); } catch (err) { return toast(err.message, 'err'); }
    const w = window.open('', '_blank');
    if (!w) { telecharger(`attestation-caisse-${version}${definitive ? '' : '-PROJET'}.html`, pageHtml, 'text/html'); return; }
    w.document.write(pageHtml); w.document.close(); setTimeout(() => w.print(), 400);
  };
}
function documentAttestation(v, version, racine, projet, tests) {
  const d = x => (x ? new Date(x + 'T12:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : '……………');
  const t = x => esc(x || '……………');
  const auj = new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>Attestation individuelle — Caisse du Bistrot ${esc(version)}${projet ? ' (PROJET)' : ''}</title>
<style>@page{size:A4;margin:18mm}body{font:11pt/1.5 Georgia,serif;color:#111;max-width:760px;margin:0 auto;position:relative}
h1{font-size:14pt;text-align:center;margin:0 0 4px}h2{font-size:12pt;border-bottom:1px solid #111;padding-bottom:3px;margin:22px 0 8px}
.sous{text-align:center;font-size:9.5pt;color:#333;margin-bottom:14px}.sig{margin-top:18px;height:70px;border:1px dashed #999;padding:6px;font-size:9.5pt}
.note{font-size:8.5pt;color:#333}.rem{font-size:8.5pt;border:1px solid #111;padding:6px;margin-top:10px}
.filigrane{position:fixed;top:40%;left:0;right:0;text-align:center;transform:rotate(-30deg);font:bold 54pt sans-serif;color:rgba(200,0,0,.16);pointer-events:none;z-index:9}
.projet{border:2px solid #c00;color:#c00;padding:8px;font:bold 10pt sans-serif;text-align:center;margin-bottom:12px}
.tech{font:8pt monospace;color:#555;margin-top:18px}</style></head><body>
${projet ? '<div class="filigrane">PROJET</div><div class="projet">PROJET — NE PAS REMETTRE À L\'ADMINISTRATION : des points de contrôle ne sont pas confirmés (tests, validation, BOFiP § 375).</div>' : ''}
<h1>Attestation individuelle relative à l'utilisation d'un logiciel ou d'un système de caisse sécurisé</h1>
<div class="sous">Modèle BOI-LETTRE-000242 — Article 286, I, 3° bis du code général des impôts</div>
<p class="note">Les volets 1 et 2 de cette attestation doivent être présentés à l'administration fiscale en cas de contrôle. Elle n'a de valeur que si son volet 2 est dûment complété et signé par l'entreprise utilisatrice du logiciel.</p>
<h2>Volet 1 : partie à remplir par l'éditeur du logiciel de caisse</h2>
<p>Je soussigné, ${t(v.editeur_representant)}, ${t(v.editeur_qualite)}, représentant légal de la société ${t(v.editeur_raison)}, éditeur du logiciel de caisse <strong>« Caisse du Bistrot »</strong> (application web de caisse, base PostgreSQL), atteste que les fonctionnalités de caisse de ce logiciel, mis sur le marché à compter du ${d(v.date_marche)}, dans sa version n° <strong>${esc(version)}</strong>${v.licence ? `, sous le numéro de licence ${t(v.licence)}` : ''}, satisfont aux conditions d'inaltérabilité, de sécurisation, de conservation et d'archivage des données en vue du contrôle de l'administration fiscale, prévues au 3° bis du I de l'article 286 du code général des impôts.</p>
<p>J'atteste que la dernière version majeure de ce logiciel est identifiée avec la racine suivante : <strong>${esc(racine)}</strong> et que les versions mineures développées ultérieurement à cette version majeure sont ou seront identifiées par les subdivisions suivantes de cette racine : <strong>${esc(racine)}.x</strong>. Je m'engage à ce que ces subdivisions ne soient utilisées par ${t(v.editeur_raison)} que pour l'identification des versions mineures ultérieures, à l'exclusion de toute version majeure. Les versions majeures et mineures du logiciel s'entendent au sens du III-A § 340 du BOI-TVA-DECLA-30-10-30.</p>
<p>Le périmètre couvert par cette attestation concerne les fonctionnalités suivantes : ${t(v.perimetre)}</p>
<p>Les fonctionnalités suivantes ne sont pas couvertes par cette attestation : ${t(v.hors_perimetre)}</p>
<p>Fait à ${t(v.editeur_ville)}, le ${auj},</p>
<div class="sig">Signature du représentant légal de l'éditeur du logiciel de caisse :</div>
<div class="rem">Remarque : il est rappelé que l'établissement d'une fausse attestation est un délit pénal passible de trois ans d'emprisonnement et de 45 000 € d'amende (code pénal, art. 441-1). L'usage d'une fausse attestation est passible des mêmes peines.</div>
<h2>Volet 2 : partie à remplir par l'entreprise qui utilise le logiciel de caisse</h2>
<p>Je soussigné, ${t(v.utilisateur_representant)}, représentant légal de la société ${t(v.utilisateur_raison)}, certifie avoir acquis ou téléchargé le ${d(v.date_acquisition)}, auprès de ${t(v.distributeur || v.editeur_raison)}, le logiciel de caisse mentionné au volet 1 de cette attestation.</p>
<p>J'atteste utiliser ce logiciel de caisse pour enregistrer les règlements de mes clients particuliers, conformément à la réglementation fiscale en vigueur, depuis le ${d(v.date_utilisation)}.</p>
<p>Fait à ${t(v.utilisateur_ville)}, le ${auj},</p>
<div class="sig">Signature du représentant légal :</div>
<div class="rem">Remarque : il est rappelé que l'établissement d'une fausse attestation est un délit pénal passible de trois ans d'emprisonnement et de 45 000 € d'amende (C. pén., art. 441-1). L'usage d'une fausse attestation est passible des mêmes peines.</div>
<div class="tech">Document généré par l'espace gérant le ${new Date().toLocaleString('fr-FR')} · version ${esc(version)} · tests fiscaux : ${tests ? (tests.ok ? 'réussis' : 'en échec') + ' (commit ' + esc(tests.sha) + ')' : 'non vérifiés'} · documentation : docs/CONFORMITE-FISCALE.md</div>
</body></html>`;
}

// ------------------------------------------------------------------ Journal des événements
// ------------------------------------------------------------------ Journal : un registre par journée ouverte (Année › Mois › Journée)
// Chaque journée regroupe son ouverture, ses notes, son journal d'événements et sa clôture Z. Recherche d'une note pour un client.
const MOIS_FR = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
const jourLong = j => new Date(j + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const jourCourt = j => new Date(j + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' });
const heureSeule = iso => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

async function vueJournal() {
  vue.innerHTML = '<div class="spinner"></div>';
  let jours;
  try { jours = await rpc('caisse_registre_journees'); }
  catch (e) {
    vue.innerHTML = html`<section class="bloc"><h2>Journal</h2><p class="erreur">${/caisse_registre/.test(e.message) ? 'Mise à jour de la base à faire : exécuter supabase/caisse_v25.sql.' : e.message}</p></section>`;
    return;
  }
  G.reg = G.reg || {};
  G.reg.jours = jours;
  if (!G.reg.jour || !jours.some(x => x.jour === G.reg.jour)) G.reg.jour = jours[0]?.jour || null;
  // Arborescence : années › mois › journées
  // (listes ordonnées : un objet trierait les années « 2025 », « 2026 » dans l'ordre croissant)
  const arbre = [];
  for (const j of jours) {
    const [a, m] = j.jour.split('-');
    let an = arbre.find(x => x[0] === a); if (!an) arbre.push(an = [a, []]);
    let mo = an[1].find(x => x[0] === m); if (!mo) an[1].push(mo = [m, []]);
    mo[1].push(j);
  }
  const sel = G.reg.jour || '';
  vue.innerHTML = `<section class="bloc registre">
    <div class="tete-section"><div><h2>🗒 Journal des journées</h2>
      <p class="muted small">Un journal par journée ouverte : ouverture, notes, événements et clôture Z, rangés par année et par mois. Tout est chaîné et signé : rien ne peut être modifié.</p></div></div>
    <form class="recherche-note" id="f-chercher-note">
      <b>🔎 Retrouver une note</b>
      <label>Date<input type="date" name="jour" max="${isoJour(new Date())}"></label>
      <label>Montant (€)<input name="montant" inputmode="decimal" placeholder="ex. 42,50"></label>
      <label>N°, table, serveur ou plat<input name="texte" maxlength="60" placeholder="ex. table 5, croque…"></label>
      <button class="btn primary">Chercher</button>
    </form>
    <div id="res-notes"></div>
    <div class="registre-grille">
      <nav class="arbre" aria-label="Journées">${arbre.length ? arbre.map(([a, mois], ia) => `
        <details class="annee" ${sel.startsWith(a) || (!sel && ia === 0) ? 'open' : ''}><summary>${a}</summary>
          ${mois.map(([m, js]) => `<details class="mois" ${sel.startsWith(`${a}-${m}`) ? 'open' : ''}>
            <summary>${MOIS_FR[Number(m) - 1]} <small>${js.length} j · ${esc(eur(js.reduce((t, x) => t + Number(x.ca), 0)))}</small></summary>
            ${js.map(x => `<button type="button" class="jour-btn ${x.jour === sel ? 'actif' : ''}" data-jour="${x.jour}">
              <span>${esc(jourCourt(x.jour))}</span><small>${x.notes} note${x.notes > 1 ? 's' : ''}${x.z ? ' · Z' : ''}</small><b>${esc(eur(x.ca))}</b></button>`).join('')}
          </details>`).join('')}
        </details>`).join('') : '<p class="muted">Aucune journée pour l\'instant : la première apparaîtra à l\'ouverture de la caisse.</p>'}
      </nav>
      <div class="jour-detail" id="jour-detail">${sel ? '<div class="spinner"></div>' : ''}</div>
    </div></section>`;
  vue.querySelectorAll('[data-jour]').forEach(b => b.addEventListener('click', () => {
    G.reg.jour = b.dataset.jour;
    vue.querySelectorAll('.jour-btn').forEach(x => x.classList.toggle('actif', x === b));
    afficherJournee(b.dataset.jour);
    if (window.innerWidth < 900) document.getElementById('jour-detail').scrollIntoView({ behavior: 'smooth' });
  }));
  document.getElementById('f-chercher-note').addEventListener('submit', chercherNotes);
  if (sel) afficherJournee(sel);
}

async function afficherJournee(jour) {
  const zone = document.getElementById('jour-detail');
  zone.innerHTML = '<div class="spinner"></div>';
  let d;
  try { d = await rpc('caisse_registre_jour', { p_jour: jour }); } catch (e) { zone.innerHTML = html`<p class="erreur">${e.message}</p>`; return; }
  if (G.reg.jour !== jour) return;
  const ventes = d.notes.filter(n => n.type === 'vente'), ca = d.notes.reduce((t, n) => t + Number(n.total), 0);
  const couverts = ventes.reduce((t, n) => t + (Number(n.couverts) || 0), 0);
  zone.innerHTML = `<div class="jour-tete"><h3>${esc(jourLong(jour))}</h3>
      <div class="puces-stat"><span><b>${esc(eur(ca))}</b> TTC</span><span><b>${ventes.length}</b> note${ventes.length > 1 ? 's' : ''}</span>${couverts ? `<span><b>${couverts}</b> couverts</span>` : ''}
        ${d.z ? `<span class="z">Clôture Z n°${d.z.numero}</span>` : '<span class="ouvert">Pas encore clôturée</span>'}</div>
      <div class="actions gauche"><button type="button" class="btn" data-imp-journee>🖨 Imprimer le journal de la journée</button>
        ${d.z && 'sauvegarde_email' in G.params ? `<button type="button" class="btn" data-sauv-journee>📧 Envoyer la copie par e-mail</button>` : ''}</div></div>
    <section><h4>☀️ Ouverture</h4>${d.ouvertures.length ? `<ul class="liste-simple">${d.ouvertures.map(o => `<li>${o.type === 'journee' ? 'Journée ouverte' : 'Service ouvert'} à <b>${heureSeule(o.le)}</b> par ${esc(o.qui || '—')}
        · fond compté ${esc(eur(o.fond_compte))}${Number(o.ecart) ? ` <span class="${Number(o.ecart) < 0 ? 'erreur' : ''}">(écart ${esc(eur(o.ecart))})</span>` : ''}${o.commentaire ? ` · « ${esc(o.commentaire)} »` : ''}</li>`).join('')}</ul>` : '<p class="muted small">Pas d\'ouverture enregistrée ce jour-là.</p>'}</section>
    <section><h4>🧾 Notes (${d.notes.length})</h4>
      ${d.notes.length > 6 ? '<input class="filtre-notes" placeholder="Filtrer : table, serveur, montant, plat…" aria-label="Filtrer les notes">' : ''}
      ${d.notes.length ? `<table class="tableau compact notes-jour"><thead><tr><th>N°</th><th>Heure</th><th>Table</th><th>Serveur</th><th>Total</th><th></th></tr></thead><tbody>
        ${d.notes.map(n => `<tr class="cliquable ${n.type}" data-note="${n.id}" data-cherche="${esc(`${n.numero} ${n.table} ${n.serveur} ${n.total} ${String(n.total).replace('.', ',')} ${n.articles || ''}`.toLowerCase())}">
          <td>${n.numero}</td><td>${heureSeule(n.le)}</td><td>${esc(n.type === 'avoir' ? `Avoir (n°${n.origine ?? '?'})` : n.table || 'Comptoir')}</td><td>${esc(n.serveur)}</td>
          <td><b>${esc(eur(n.total))}</b></td><td>${n.annule ? '<small class="erreur">annulée</small>' : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="muted small">Aucune note.</p>'}</section>
    <section><h4>🗒 Journal des événements (${d.journal.length})</h4>
      ${d.journal.length ? `<table class="tableau compact"><thead><tr><th>N°</th><th>Heure</th><th>Événement</th><th>Qui</th><th>Appareil</th></tr></thead><tbody>
        ${d.journal.map(e => `<tr class="ev-${esc(e.code)}"><td>${e.numero}</td><td>${heureSeule(e.le)}</td><td>${esc(e.libelle)}</td><td>${esc(e.qui)}</td><td>${esc(e.appareil)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted small">Aucun événement.</p>'}</section>
    <section><h4>🌙 Clôture</h4>${d.z ? `<p>Clôture journalière (Z) n°<b>${d.z.numero}</b> à ${heureSeule(d.z.le)} · <button type="button" class="lien" data-voir-z>voir le rapport Z</button></p>` : '<p class="muted small">La journée n\'a pas encore été clôturée.</p>'}</section>`;
  zone.querySelector('.filtre-notes')?.addEventListener('input', e => {
    const q = e.target.value.trim().toLowerCase();
    zone.querySelectorAll('[data-cherche]').forEach(tr => { tr.hidden = !!q && !tr.dataset.cherche.includes(q); });
  });
  zone.querySelectorAll('[data-note]').forEach(tr => tr.addEventListener('click', () => voirNoteGerant(tr.dataset.note)));
  zone.querySelector('[data-voir-z]')?.addEventListener('click', () => {
    const doc = docRapport(`CLÔTURE JOURNALIÈRE (Z) n°${d.z.numero} - ${dateCourte(jour)}`, { totaux: d.z.totaux, cumul: d.z.cumul }, G.params);
    const m = modale(html`<div class="apercu">${brut(versHtml(doc))}</div><div class="actions"><button class="btn" data-fermer>Fermer</button><button class="btn primary" data-imp>Imprimer</button></div>`, { large: true });
    m.querySelector('[data-imp]').onclick = () => imprimerSurPapier(doc);
  });
  zone.querySelector('[data-sauv-journee]')?.addEventListener('click', async () => {
    if (!G.params.sauvegarde_email) { toast('Choisis d\'abord l\'adresse de sauvegarde : Réglages › Sauvegarde par e-mail.', 'err'); return; }
    if (!await confirmer(`Envoyer la copie complète de la journée du ${jourLong(jour)} à ${G.params.sauvegarde_email} ?`)) return;
    try {
      const r = await rpc('caisse_sauvegarde_demander', { p_jour: jour });
      toast(r.deja ? 'Cette journée attend déjà son envoi.' : 'C\'est noté : la copie part dans l\'heure ✓');
    } catch (e) { toast(e.message, 'err'); }
  });
  zone.querySelector('[data-imp-journee]').addEventListener('click', () => {
    const p = document.getElementById('print');
    p.innerHTML = `<div class="print-journee"><h1>${esc(G.params.enseigne || 'Le Bistrot')} · Journal du ${esc(jourLong(jour))}</h1>
      <p>CA ${esc(eur(ca))} TTC · ${ventes.length} notes${d.z ? ` · clôture Z n°${d.z.numero}` : ' · non clôturée'}</p>
      ${zone.querySelectorAll('section').length ? [...zone.querySelectorAll('section')].map(s => s.outerHTML).join('') : ''}</div>`;
    p.querySelectorAll('.filtre-notes, button').forEach(x => x.remove());
    p.querySelectorAll('[hidden]').forEach(x => x.hidden = false);
    setTimeout(() => window.print(), 50);
  });
}

async function chercherNotes(e) {
  e.preventDefault();
  const f = e.target, z = document.getElementById('res-notes');
  const montant = f.montant.value.trim() ? Number(f.montant.value.replace(',', '.').replace(/[^\d.]/g, '')) : null;
  const jour = f.jour.value || null, texte = f.texte.value.trim();
  if (!jour && !montant && !texte) { z.innerHTML = '<p class="muted small">Indique au moins une date, un montant ou un mot.</p>'; return; }
  z.innerHTML = '<div class="spinner"></div>';
  let r;
  try { r = await rpc('caisse_chercher_notes', { p_du: jour, p_au: jour, p_montant: montant, p_texte: texte }); }
  catch (ex) { z.innerHTML = html`<p class="erreur">${ex.message}</p>`; return; }
  z.innerHTML = `<div class="resultats-notes"><div class="titre-ligne"><b>${r.length ? `${r.length} note${r.length > 1 ? 's' : ''} trouvée${r.length > 1 ? 's' : ''}` : 'Aucune note trouvée'}</b>
      <button type="button" class="btn ghost" data-vider>Fermer</button></div>
    ${r.length ? `<table class="tableau compact"><thead><tr><th>Date</th><th>N°</th><th>Table</th><th>Serveur</th><th>Plats</th><th>Total</th></tr></thead><tbody>
      ${r.map(n => `<tr class="cliquable ${n.type}" data-note="${n.id}"><td>${esc(dateCourte(n.jour))} ${heureSeule(n.le)}</td><td>${n.numero}</td>
        <td>${esc(n.type === 'avoir' ? 'Avoir' : n.table || 'Comptoir')}</td><td>${esc(n.serveur)}</td><td class="petit">${esc(n.articles || '')}</td>
        <td><b>${esc(eur(n.total))}</b>${n.annule ? ' <small class="erreur">annulée</small>' : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="muted small">Essaie avec moins d\'informations (par exemple seulement la date), ou un montant approché : la recherche accepte un écart de 5 %.</p>'}</div>`;
  z.querySelector('[data-vider]').onclick = () => { z.innerHTML = ''; };
  z.querySelectorAll('[data-note]').forEach(tr => tr.addEventListener('click', () => voirNoteGerant(tr.dataset.note)));
}

// Impression : imprimante de la salle si elle répond, sinon impression classique (PDF, AirPrint)
async function imprimerSurPapier(doc) {
  const r = await imprimer('ticket', doc, G.params.imprimantes || {});
  if (r.ok) return toast(r.navigateur ? 'Impression lancée' : 'Imprimé ✓');
  const p = document.getElementById('print');
  p.innerHTML = versHtml(doc);
  toast('Imprimante de la salle injoignable : impression classique (PDF ou AirPrint).');
  setTimeout(() => window.print(), 50);
}

// Une note retrouvée : aperçu, duplicata (inscrit au journal) ou note « repas complet » pour une note de frais
async function voirNoteGerant(id) {
  let t;
  try { t = await rpc('caisse_ticket_gerant', { p_ticket: id, p_duplicata: false }); } catch (e) { return toast(e.message, 'err'); }
  const m = modale(html`<div class="apercu">${brut(versHtml(docTicket(t, G.params)))}</div>
    <p class="muted small">Une note réimprimée porte la mention « DUPLICATA » et est inscrite au journal (obligation fiscale).</p>
    <div class="actions"><button class="btn" data-fermer>Fermer</button>
      ${t.type === 'vente' ? brut('<button class="btn" data-dup-repas>Duplicata « repas complet »</button>') : ''}<button class="btn primary" data-dup>🖨 Imprimer un duplicata</button></div>`, { large: true });
  m.querySelector('[data-dup]').onclick = async () => {
    try { const d = await rpc('caisse_ticket_gerant', { p_ticket: id, p_duplicata: true }); m.fermer(); await imprimerSurPapier(docTicket(d, G.params)); }
    catch (e) { toast(e.message, 'err'); }
  };
  m.querySelector('[data-dup-repas]')?.addEventListener('click', async () => {
    const n = Number(await demander('Note « repas complet » (note de frais) : combien de couverts ?', { valeur: String(Number(t.couverts) || 1), ok: 'Imprimer', obligatoire: true }));
    if (!n || n < 1 || n > 99) return;
    try { const d = await rpc('caisse_ticket_gerant', { p_ticket: id, p_duplicata: true }); m.fermer(); await imprimerSurPapier(docTicket(d, G.params, { repas: n })); }
    catch (e) { toast(e.message, 'err'); }
  });
}

// ------------------------------------------------------------------ Réglages : établissement, imprimantes, appareils
async function vueReglages() {
  const p = G.params, imp = p.imprimantes || {};
  let fid = null, sauv = null;
  try { fid = (await sb.rpc('caisse_fidelite_etat')).data; } catch {}
  try { sauv = 'sauvegarde_email' in p ? await rpc('caisse_sauvegarde_etat') : null; } catch {}
  const dis = G.admin ? '' : 'disabled';
  vue.innerHTML = html`${brut(lectureSeule())}
  <form class="bloc" id="f-etab"><h2>Établissement</h2><p class="muted small">Ces mentions s'impriment en haut de chaque note.</p>
    <div class="row"><label>Enseigne<input name="enseigne" value="${p.enseigne || 'Le Bistrot'}" maxlength="60" ${brut(dis)}></label>
      <label>Raison sociale<input name="raison_sociale" value="${p.raison_sociale || ''}" maxlength="80" placeholder="ex. SAS Les Petits Potins" ${brut(dis)}></label></div>
    <div class="row"><label>Forme et capital<input name="forme_capital" value="${p.forme_capital || ''}" maxlength="80" placeholder="ex. SAS au capital de 10 000 €" ${brut(dis)}></label>
      <label>RCS<input name="rcs" value="${p.rcs || ''}" maxlength="60" placeholder="ex. RCS Lyon 123 456 789" ${brut(dis)}></label></div>
    <div class="row"><label>Adresse<input name="adresse" value="${p.adresse || ''}" maxlength="80" placeholder="10 rue de Sèze" ${brut(dis)}></label>
      <label>Code postal et ville<input name="code_postal_ville" value="${p.code_postal_ville || ''}" maxlength="60" placeholder="69006 Lyon" ${brut(dis)}></label>
      <label>Téléphone<input name="telephone" value="${p.telephone || ''}" maxlength="20" ${brut(dis)}></label></div>
    <label>E-mail de l'établissement <span class="muted small">(reçoit chaque mois le contrôle fiscal et l'archive du mois)</span><input name="email" type="email" value="${p.email || ''}" maxlength="120" placeholder="ex. compta@lebistrot.fr" ${brut(dis)}></label>
    <div class="row"><label>SIRET (14 chiffres)<input name="siret" value="${p.siret || ''}" maxlength="14" inputmode="numeric" pattern="[0-9]{14}" ${brut(dis)}></label>
      <label>Code NAF<input name="naf" value="${p.naf || ''}" maxlength="10" placeholder="56.10A" ${brut(dis)}></label>
      <label>N° TVA intracommunautaire<input name="tva_intra" value="${p.tva_intra || ''}" maxlength="13" placeholder="FR12345678901" ${brut(dis)}></label></div>
    <label>Bas de la note<textarea name="pied_ticket" rows="2" maxlength="200" ${brut(dis)}>${p.pied_ticket ?? 'Prix nets, service compris. Merci et à bientôt !'}</textarea></label>
    <div class="row"><label>Début de l'exercice comptable<select name="mois_debut_exercice" ${brut(dis)}>${['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'].map((nom, i) => html`<option value="${i + 1}" ${brut((p.mois_debut_exercice ?? 1) === i + 1 ? 'selected' : '')}>1er ${nom}</option>`)}</select></label></div>
    <div class="row"><label>Fin de la journée comptable<select name="heure_bascule" ${brut(dis)}>${[0, 1, 2, 3, 4, 5, 6, 7, 8].map(h => html`<option value="${h}" ${brut((p.heure_bascule ?? 5) === h ? 'selected' : '')}>${h} h du matin</option>`)}</select></label>
      <label class="check"><input type="checkbox" name="note_auto" ${brut(p.note_auto !== false ? 'checked' : '')} ${brut(dis)}> Imprimer la note d'office à partir de 25 € TTC</label></div>
    <label class="check"><input type="checkbox" name="numeros_places" ${brut(p.numeros_places ? 'checked' : '')} ${brut(dis)}> Numéros de place (« seat numbers ») : chaque article est attribué à une place (P1, P2…), visible en cuisine et pour encaisser place par place</label>
    ${G.admin ? brut('<div class="actions gauche"><button class="btn primary">Enregistrer</button></div>') : ''}
  </form>

  ${blocTicketClient(p, fid, dis)}

  <form class="bloc" id="f-imp"><h2>Imprimantes et tiroir</h2>
    <p class="muted small">Imprimantes Epson réseau compatibles ePOS (ex. TM-m30III, TM-T20IV-L). Indique leur adresse IP fixe. Le tiroir-caisse se branche sur l'imprimante de la salle. Sans imprimante salle, la note passe par l'impression AirPrint de l'iPad.</p>
    <div class="row"><label>Salle (notes + tiroir)<input name="ticket" value="${imp.ticket || ''}" placeholder="192.168.1.50" ${brut(dis)}></label>
      ${postesImpression().map((p, i) => html`<label>${p.nom}<input name="imp-${p.code}" data-poste="${p.code}" value="${imp[p.code] || ''}" placeholder="192.168.1.${51 + i}" ${brut(dis)}></label>`)}</div>
    <p class="muted small">Un poste sans imprimante reçoit ses bons uniquement sur l'écran cuisine (<code>cuisine.html</code>).</p>
    <div class="row"><label class="check"><input type="checkbox" name="https" ${brut(imp.https !== false ? 'checked' : '')} ${brut(dis)}> Connexion sécurisée (HTTPS) — nécessaire depuis la caisse en ligne</label>
      <label>Largeur du papier<select name="largeur" ${brut(dis)}><option value="48" ${brut(Number(imp.largeur || 48) === 48 ? 'selected' : '')}>80 mm</option><option value="32" ${brut(Number(imp.largeur) === 32 ? 'selected' : '')}>58 mm</option></select></label></div>
    <div class="actions gauche">${G.admin ? brut('<button class="btn primary">Enregistrer</button>') : ''}
      <button type="button" class="btn" data-test="ticket">Test salle</button>${postesImpression().map(p => html`<button type="button" class="btn" data-test="${p.code}">Test ${p.nom.toLowerCase()}</button>`)}</div>
    <p class="muted small">Première fois sur un iPad : ouvre <code>https://adresse-de-l-imprimante</code> dans Safari et accepte le certificat, sinon l'impression sera refusée.</p>
  </form>

  ${blocPostes(dis)}

  ${G.admin && fid?.locale ? html`<section class="bloc"><h2>Les Fidèles du Bistrot</h2>
    <p>État : ${brut('<b class="ok">liée directement ✓</b>')}${fid?.erreurs_7j ? html` · <span class="erreur">${fid.erreurs_7j} échec(s) sur 7 jours</span>` : ''}</p>
    <p class="muted small">Même base que la caisse : aucune clé ni code à saisir, et les points marchent sans passer par internet entre deux applis.</p></section>` : ''}
  ${G.admin && !fid?.locale ? html`<form class="bloc" id="f-fid"><h2>Liaison Les Fidèles du Bistrot</h2>
    <p class="muted small">Relie la caisse à l'appli fidélité : scan de la carte client, points crédités à chaque encaissement (retirés en cas d'avoir), café de l'abonnement et cadeaux offerts sur la note.</p>
    <p>État : ${fid?.actif && fid?.cle_api && fid?.code ? brut('<b class="ok">liée ✓</b>') : brut('<b class="erreur">non liée</b>')}${fid?.erreurs_7j ? html` · <span class="erreur">${fid.erreurs_7j} échec(s) sur 7 jours</span>` : ''}</p>
    <label>Adresse du projet fidélité<input name="url" value="${fid?.url || 'https://aypsqrhjmobxduqogqvh.supabase.co'}" required></label>
    <div class="row"><label>Clé publique (anon / publishable)<input name="cle" autocomplete="off" placeholder="${fid?.cle_api ? 'déjà enregistrée — laisser vide pour la garder' : 'à coller ici'}"></label>
      <label>Code de liaison<input name="code" autocomplete="off" placeholder="${fid?.code ? 'déjà enregistré — laisser vide pour le garder' : 'à coller ici'}"></label></div>
    <details class="muted small"><summary>Où trouver ces deux informations ?</summary>
      <p>1. <b>Clé publique</b> : Supabase › projet <i>fideles-du-seze</i> › Project Settings › API Keys › clé « anon » ou « publishable ». Elle est faite pour être publique.</p>
      <p>2. <b>Code de liaison</b> : Supabase › projet <i>fideles-du-seze</i> › SQL Editor, lance <code>select pont_caisse_nouveau_code();</code> et copie le code affiché (il n'est montré qu'une fois ; en relancer un annule l'ancien).</p></details>
    <div class="actions gauche"><button class="btn primary">Enregistrer</button><button type="button" class="btn" data-a="tester-fid">Tester la liaison</button></div>
  </form>` : ''}

  <section class="bloc"><h2>Appareils de caisse</h2><p class="muted small">Les iPad et téléphones s'autorisent maintenant depuis l'onglet <button class="lien" data-onglet-aller="appareils">📱 Appareils</button>.</p></section>

  ${blocLegal(p, dis)}

  ${brut(blocSauvegarde(p, sauv, dis))}

  <section class="bloc" id="apropos"><h2>À propos</h2>
    <p>${CONFIG.logiciel} <b>v${CONFIG.version}</b> (version majeure ${String(CONFIG.version).split('.')[0]}) · connecté en tant que ${G.niveau === 'proprietaire' ? 'gérant' : G.niveau}.</p>
    <p class="muted small">Le numéro de version et les liens À propos, Mentions légales, CGV et Confidentialité sont en bas de chaque page de chaque appli.</p>
    <div class="actions gauche"><a class="btn" href="${PAGE_LEGALE}?app=gestion&v=${CONFIG.version}#apropos">À propos des applis</a><a class="btn" href="caisse.html">Ouvrir la caisse</a><button class="btn" data-a="deconnexion">Se déconnecter</button></div></section>`;

  document.getElementById('f-etab').onsubmit = async e => {
    e.preventDefault(); const f = e.target;
    const v = Object.fromEntries(['enseigne', 'raison_sociale', 'forme_capital', 'rcs', 'adresse', 'code_postal_ville', 'telephone', 'siret', 'naf', 'pied_ticket', 'email'].filter(k => f[k]).map(k => [k, f[k].value.trim()]));
    v.siret = v.siret.replace(/\s/g, ''); v.tva_intra = f.tva_intra.value.replace(/\s/g, '').toUpperCase();
    v.heure_bascule = Number(f.heure_bascule.value); if (f.mois_debut_exercice) v.mois_debut_exercice = Number(f.mois_debut_exercice.value); v.note_auto = f.note_auto.checked; v.numeros_places = f.numeros_places.checked; v.updated_at = new Date().toISOString();
    await enregistrerParams(v);
  };
  brancherTicketClient();
  brancherSauvegarde();
  const fl = document.getElementById('f-legal');
  if (fl) fl.onsubmit = async e => {
    e.preventDefault();
    const v = Object.fromEntries(['directeur_publication', 'email_contact', 'mediateur', 'hebergement_donnees'].map(k => [k, fl[k].value.trim()]));
    if (v.email_contact && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email_contact)) return toast('E-mail de contact : adresse incomplète.', 'err');
    await enregistrerParams({ legal: { ...(G.params.legal || {}), ...v, maj: isoJour(new Date()) }, updated_at: new Date().toISOString() });
  };
  document.getElementById('f-imp').onsubmit = async e => {
    e.preventDefault(); const f = e.target;
    const postes = Object.fromEntries([...f.querySelectorAll('[data-poste]')].map(i => [i.dataset.poste, i.value.trim()]));
    await enregistrerParams({ imprimantes: { ...(G.params.imprimantes || {}), ...postes, ticket: f.ticket.value.trim(), https: f.https.checked, largeur: Number(f.largeur.value) } });
  };
  brancherPostes();
  const ff = document.getElementById('f-fid');
  if (ff) {
    ff.onsubmit = async e => {
      e.preventDefault();
      const { error } = await sb.rpc('caisse_fidelite_configurer', { p_url: ff.url.value.trim(), p_cle_api: ff.cle.value.trim(), p_code: ff.code.value.trim() });
      if (error) return toast(error.message, 'err');
      toast('Liaison enregistrée ✓'); vueReglages();
    };
    ff.querySelector('[data-a=tester-fid]').onclick = async () => {
      const { data, error } = await sb.rpc('caisse_fidelite_tester');
      if (error) return toast(error.message, 'err');
      toast(data?.ok ? `Liaison OK ✓ (${data.points_par_euro} pt par euro)` : `Échec : ${data?.message || 'inconnu'}`, data?.ok ? '' : 'err');
    };
  }
}

// ------------------------------------------------------------------ Sauvegarde : copie de chaque journée clôturée par e-mail (caisse_v26.sql)
const ETAT_SAUV = { attente: '⏳ en attente', envoye: '✅ envoyée', echec: '⚠️ pas partie' };
function blocSauvegarde(p, s, dis) {
  if (!('sauvegarde_email' in p)) return `<section class="bloc"><h2>💾 Sauvegarde par e-mail</h2><p class="muted small">Mise à jour de la base à faire : exécuter <code>supabase/caisse_v26.sql</code> dans Supabase.</p></section>`;
  const vieux = s?.derniers?.find(x => x.statut === 'attente' && Date.now() - new Date(x.demande_le) > 3 * 3600e3);
  return `<form class="bloc" id="f-sauv"><h2>💾 Sauvegarde par e-mail</h2>
    <p class="muted small">Après chaque clôture Z, la copie complète de la journée (ouverture, notes, journal des événements, clôture, avec empreintes et signatures)
      part à cette adresse : un e-mail par journée, avec la copie exacte (JSON), les notes en tableau (CSV, s'ouvre dans Excel) et un mode d'emploi.
      Envoi automatique dans l'heure qui suit la clôture. C'est une sauvegarde <b>en plus</b> des archives de la caisse, qui restent la référence.</p>
    <div class="row"><label>Adresse qui reçoit les copies<input name="sauvegarde_email" type="email" value="${esc(p.sauvegarde_email || '')}" maxlength="120" placeholder="ex. sauvegarde.bistrot@gmail.com" ${dis}></label></div>
    <label class="check"><input type="checkbox" name="sauvegarde_active" ${p.sauvegarde_active ? 'checked' : ''} ${dis}> Envoyer automatiquement chaque journée clôturée${p.sauvegarde_depuis ? ` <span class="muted small">(depuis le ${esc(dateCourte(p.sauvegarde_depuis))})</span>` : ''}</label>
    ${s ? `<p>État : ${s.dernier ? `dernière copie envoyée : journée du <b>${esc(dateCourte(s.dernier.jour))}</b>, le ${esc(dateHeure(s.dernier.le))}` : 'aucune copie envoyée pour l\'instant'}
      ${s.attente ? ` · ${s.attente} en attente` : ''}${s.echecs ? ` · <span class="erreur">${s.echecs} pas partie(s)</span>` : ''}</p>
      ${!s.code_controle ? '<p class="erreur small">L\'envoi automatique n\'est pas encore branché : suis les 3 étapes ci-dessous (une seule fois).</p>' : ''}
      ${vieux ? '<p class="erreur small">Des copies attendent depuis plus de 3 heures : vérifie les étapes 2 et 3 ci-dessous (adresse Gmail et mot de passe d\'application dans GitHub).</p>' : ''}
      ${s.derniers.length ? `<details><summary>Derniers envois (${s.derniers.length})</summary><table class="tableau compact"><thead><tr><th>Journée</th><th>État</th><th>Demandé par</th><th>Détail</th></tr></thead><tbody>
        ${s.derniers.map(x => `<tr><td>${esc(dateCourte(x.jour))}</td><td>${ETAT_SAUV[x.statut] || esc(x.statut)}</td><td>${esc(x.demande_par)}</td><td class="petit">${esc(x.statut === 'envoye' ? `à ${x.destinataire}, ${dateHeure(x.envoye_le)}` : x.detail || '')}</td></tr>`).join('')}</tbody></table></details>` : ''}` : ''}
    <details class="muted small"><summary>Mise en route (une seule fois, 10 minutes)</summary>
      <p><b>1. La boîte qui reçoit.</b> Crée l'adresse de ton choix (par exemple un compte Gmail réservé aux sauvegardes) et écris-la ci-dessus.</p>
      <p><b>2. La boîte qui envoie.</b> Sur le compte Gmail qui enverra les copies (ça peut être le même) : active la validation en deux étapes,
        puis crée un « mot de passe d'application » (Compte Google › Sécurité › Mots de passe des applications). Garde ces 16 lettres.</p>
      <p><b>3. Les secrets GitHub</b> (dépôt <i>caisse</i> › Settings › Secrets and variables › Actions) : <code>GMAIL_ADRESSE</code> (l'adresse qui envoie),
        <code>GMAIL_MOT_DE_PASSE</code> (les 16 lettres) et <code>CAISSE_CODE_CONTROLE</code> (dans Supabase › SQL Editor : <code>select caisse_controle_nouveau_code();</code>).
        Ce sont les mêmes que pour le contrôle fiscal mensuel : si c'est déjà fait, il n'y a rien à refaire.</p>
      <p>Ces codes se tapent par toi seul, jamais dans l'appli. Les copies contiennent les prénoms des serveurs et le détail des ventes, sans donnée de client : garde la boîte d'arrivée pour toi.</p></details>
    ${G.admin ? '<div class="actions gauche"><button class="btn primary">Enregistrer</button></div>' : ''}
  </form>`;
}

function brancherSauvegarde() {
  const f = document.getElementById('f-sauv'); if (!f || !G.admin) return;
  f.onsubmit = async e => {
    e.preventDefault();
    const email = f.sauvegarde_email.value.trim(), active = f.sauvegarde_active.checked;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return toast('Adresse de sauvegarde incomplète.', 'err');
    if (active && !email) return toast('Écris d\'abord l\'adresse qui reçoit les copies.', 'err');
    const v = { sauvegarde_email: email, sauvegarde_active: active, updated_at: new Date().toISOString() };
    // Mise en route : les journées clôturées à partir d'aujourd'hui (les plus anciennes s'envoient depuis le Journal)
    if (active && !G.params.sauvegarde_active) v.sauvegarde_depuis = isoJour(new Date(Date.now() - 864e5));
    await enregistrerParams(v);
  };
}

// ------------------------------------------------------------------ Postes de production (Cuisine, Bar, Cave…)
const postesImpression = () => (G.postes || [{ code: 'cuisine', nom: 'Cuisine', actif: true }, { code: 'bar', nom: 'Bar', actif: true }]).filter(p => p.actif);

function blocPostes(dis) {
  if (!G.postes) return html`<section class="bloc"><h2>Postes de production</h2><p class="muted small">Exécute <code>supabase/caisse_v11.sql</code> pour créer d'autres postes (Cave, Pizza…) et utiliser l'écran cuisine.</p></section>`;
  const nb = code => G.arts.filter(a => a.destination === code && a.actif !== false).length;
  return html`<section class="bloc" id="b-postes"><h2>Postes de production</h2>
    <p class="muted small">Chaque produit part vers un poste à l'envoi : bon imprimé si le poste a une imprimante, et affiché sur l'écran cuisine
      (<a href="cuisine.html">cuisine.html</a>, sur une tablette autorisée avec un code d'appairage).</p>
    <table class="tableau compact"><thead><tr><th>Poste</th><th>Couleur</th><th>Produits</th><th></th></tr></thead><tbody>
    ${G.postes.map(p => html`<tr class="${p.actif ? '' : 'archive'}"><td><input data-poste-nom="${p.id}" value="${p.nom}" maxlength="20" ${brut(dis)}></td>
      <td><input type="color" data-poste-couleur="${p.id}" value="${p.couleur}" ${brut(dis)}></td><td>${nb(p.code)}</td>
      <td>${G.admin ? (p.actif ? html`<button class="btn petit" data-poste-actif="${p.id}" data-v="0">Retirer</button>` : html`<button class="btn petit" data-poste-actif="${p.id}" data-v="1">Remettre</button>`) : ''}</td></tr>`)}
    </tbody></table>
    ${G.admin ? brut('<div class="actions gauche"><button class="btn" data-a="poste-ajouter">＋ Ajouter un poste</button></div>') : ''}
  </section>`;
}

function brancherPostes() {
  const b = document.getElementById('b-postes'); if (!b || !G.admin) return;
  const maj = async (id, v) => {
    try { check(await sb.from('caisse_postes').update(v).eq('id', id)); await charger(); toast('Enregistré ✓'); vueReglages(); }
    catch (e) { toast(e.message, 'err'); }
  };
  b.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.posteNom) { const nom = t.value.trim(); if (nom) maj(t.dataset.posteNom, { nom }); }
    if (t.dataset.posteCouleur) maj(t.dataset.posteCouleur, { couleur: t.value });
  });
  b.addEventListener('click', async e => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.posteActif) {
      const p = G.postes.find(x => x.id === t.dataset.posteActif);
      const n = G.arts.filter(a => a.destination === p.code && a.actif !== false).length;
      if (t.dataset.v === '0' && n) return toast(`${n} produit(s) partent encore vers « ${p.nom} » : change-les d'abord dans la carte.`, 'err');
      return maj(p.id, { actif: t.dataset.v === '1' });
    }
    if (t.dataset.a === 'poste-ajouter') {
      const nom = await demander('Nom du poste (ex. Cave, Pizza, Pâtisserie)', { ok: 'Ajouter', obligatoire: true });
      if (!nom) return;
      let code = nom.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 20) || 'poste';
      if (['aucune', 'ticket'].includes(code)) code += '_1';
      while (G.postes.some(p => p.code === code)) code = (code.slice(0, 17) + '_' + Math.floor(Math.random() * 99));
      try {
        check(await sb.from('caisse_postes').insert({ code, nom: nom.slice(0, 20), ordre: G.postes.length, couleur: '#7b5cc4' }));
        await charger(); toast(`Poste « ${nom} » ajouté ✓`); vueReglages();
      } catch (e) { toast(e.message, 'err'); }
    }
  });
}

// ------------------------------------------------------------------ Ticket client : ce qui s'imprime sur la note + QR fidélité
const TC_DEFAUT = { message_haut: '', afficher_serveur: true, afficher_table: true, qr_actif: false,
  qr_texte: 'Pas encore fidèle ? Scannez et gagnez les points de ce repas !', qr_jours: 7 };
let qrGestion = null;
const chargerQRGestion = () => (qrGestion ||= new Promise((ok, ko) => {
  const s = document.createElement('script'); s.src = 'js/vendor/qrcode.js';
  s.onload = () => ok(window.qrcode); s.onerror = () => { qrGestion = null; ko(new Error('QR indisponible')); };
  document.head.appendChild(s);
}));

function blocTicketClient(p, fid, dis) {
  if (!('ticket_client' in p)) return html`<section class="bloc"><h2>Ticket client</h2><p class="muted small">Exécute <code>supabase/caisse_v23.sql</code> pour choisir ce qui s'imprime sur la note et ajouter le QR fidélité.</p></section>`;
  const tc = { ...TC_DEFAUT, ...(p.ticket_client || {}) };
  const lie = fid?.actif && fid?.cle_api && fid?.code;
  return html`<form class="bloc" id="f-ticket"><h2>Ticket client</h2>
    <p class="muted small">Ce qui s'imprime sur la note du client. Les mentions obligatoires (établissement, numéro, date, détail, TVA, total, règlements, empreinte) sont toujours imprimées.</p>
    <div class="tc-grille"><div>
      <label>Message en haut <span class="muted small">(facultatif, ex. « Joyeuses fêtes ! »)</span><input name="message_haut" value="${tc.message_haut}" maxlength="120" ${brut(dis)}></label>
      <label class="check"><input type="checkbox" name="afficher_table" ${brut(tc.afficher_table ? 'checked' : '')} ${brut(dis)}> Table et nombre de couverts</label>
      <label class="check"><input type="checkbox" name="afficher_serveur" ${brut(tc.afficher_serveur ? 'checked' : '')} ${brut(dis)}> Prénom du serveur</label>
      <p class="muted small">Le bas de la note se règle plus haut, dans « Établissement ».</p>
      <h3>⭐ QR fidélité « points de ce repas »</h3>
      <p class="muted small">Un client <b>sans carte</b> trouve sur sa note un QR propre à son ticket. Il le scanne avec son téléphone, crée sa carte et les points de ce repas lui sont crédités tout de suite (une seule fois). Si le client a fait scanner sa carte, pas de QR.</p>
      ${lie ? '' : brut('<p class="erreur small">La liaison Les Fidèles du Bistrot (plus bas) doit être active pour imprimer le QR.</p>')}
      <label class="check"><input type="checkbox" name="qr_actif" ${brut(tc.qr_actif ? 'checked' : '')} ${brut(dis)}> Imprimer le QR fidélité sur la note</label>
      <label>Phrase au-dessus du QR<input name="qr_texte" value="${tc.qr_texte}" maxlength="90" ${brut(dis)}></label>
      <label>Le QR reste valable<select name="qr_jours" ${brut(dis)}>${[1, 3, 7, 14, 30].map(n => html`<option value="${n}" ${brut(Number(tc.qr_jours) === n ? 'selected' : '')}>${n} jour${n > 1 ? 's' : ''}</option>`)}</select></label>
      ${G.admin ? brut('<div class="actions gauche"><button class="btn primary">Enregistrer</button></div>') : ''}
    </div><div><p class="muted small">Aperçu</p><div id="tc-apercu"></div></div></div>
  </form>`;
}

function lireTicketClient(f) {
  return { message_haut: f.message_haut.value.trim(), afficher_table: f.afficher_table.checked, afficher_serveur: f.afficher_serveur.checked,
    qr_actif: f.qr_actif.checked, qr_texte: f.qr_texte.value.trim() || TC_DEFAUT.qr_texte, qr_jours: Number(f.qr_jours.value) };
}

async function apercuTicketClient(f) {
  const zone = document.getElementById('tc-apercu');
  if (!zone) return;
  const tc = lireTicketClient(f);
  const exemple = { type: 'vente', numero: 1234, date: new Date().toISOString(), table: '12', couverts: 2, serveur: 'Camille',
    lignes: [{ quantite: 2, libelle: 'Plat du jour', montant: 34, prix: 17 }, { quantite: 1, libelle: 'Pichet de côtes-du-rhône', montant: 14, prix: 14 }],
    total_ttc: 48, total_ht: 42.27, total_tva: 5.73, tva: [{ taux: 10, ht: 30.91, tva: 3.09, ttc: 34 }, { taux: 20, ht: 11.67, tva: 2.33, ttc: 14 }],
    reglements: [{ mode: 'cb', montant: 48 }], empreinte: 'EXEMPLE', appareil: 'iPad' };
  if (tc.qr_actif) {
    let svg = '';
    try { const q = (await chargerQRGestion())(0, 'M'); q.addData(new URL('points.html#exemple', location.href).href); q.make(); svg = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); } catch {}
    exemple.bon = { url: 'exemple', svg, expire_le: new Date(Date.now() + tc.qr_jours * 864e5).toISOString() };
  }
  zone.innerHTML = versHtml(docTicket(exemple, { ...G.params, ticket_client: tc }));
}

function brancherTicketClient() {
  const f = document.getElementById('f-ticket');
  if (!f) return;
  f.addEventListener('input', () => apercuTicketClient(f));
  f.addEventListener('change', () => apercuTicketClient(f));
  apercuTicketClient(f);
  f.onsubmit = async e => { e.preventDefault(); await enregistrerParams({ ticket_client: lireTicketClient(f), updated_at: new Date().toISOString() }); };
}

// Informations légales : complètent l'identité de l'établissement sur la page publique legal.html (caisse_v24.sql)
function blocLegal(p, dis) {
  if (!('legal' in p)) return html`<section class="bloc"><h2>Informations légales</h2><p class="muted small">Mise à jour de la base à faire : exécuter <code>supabase/caisse_v24.sql</code> dans Supabase pour compléter la page des mentions légales.</p></section>`;
  const l = p.legal || {};
  const manque = [!l.directeur_publication && 'directeur de la publication', !l.email_contact && 'e-mail de contact', !l.mediateur && 'médiateur de la consommation'].filter(Boolean);
  return html`<form class="bloc" id="f-legal"><h2>Informations légales</h2>
    <p class="muted small">Affichées sur la page <a href="${PAGE_LEGALE}?app=gestion&v=${CONFIG.version}#mentions" target="_blank" rel="noopener">Informations légales</a> (lien en bas de chaque appli), avec l'identité de l'établissement ci-dessus. Ouverte à tous, sans compte.</p>
    ${manque.length ? html`<p class="bandeau-info">À compléter avant l'ouverture : ${manque.join(', ')}.</p>` : ''}
    <div class="row"><label>Directeur de la publication (Prénom NOM)<input name="directeur_publication" value="${l.directeur_publication || ''}" maxlength="80" placeholder="ex. Prénom NOM" ${brut(dis)}></label>
      <label>E-mail de contact (clients, droits RGPD)<input name="email_contact" type="email" value="${l.email_contact || ''}" maxlength="120" placeholder="ex. contact@lespetitspotins.fr" ${brut(dis)}></label></div>
    <label>Médiateur de la consommation <span class="muted small">(obligatoire : nom, adresse ou site ; à choisir parmi les médiateurs agréés pour la restauration)</span>
      <input name="mediateur" value="${l.mediateur || ''}" maxlength="200" placeholder="ex. Nom du médiateur, adresse, site internet" ${brut(dis)}></label>
    <label>Lieu d'hébergement des données <span class="muted small">(Supabase › Project Settings › General › Region)</span>
      <input name="hebergement_donnees" value="${l.hebergement_donnees || ''}" maxlength="120" placeholder="ex. serveurs situés à Paris (Union européenne)" ${brut(dis)}></label>
    <p class="muted small">Les textes de la page (conditions générales, confidentialité) sont des modèles rédigés pour le Bistrot : fais-les relire par ton avocat ou ton expert-comptable avant l'ouverture.</p>
    ${G.admin ? brut('<div class="actions gauche"><button class="btn primary">Enregistrer</button></div>') : ''}
  </form>`;
}

async function enregistrerParams(v) {
  try {
    const existe = G.params && G.params.owner_id;
    check(existe ? await sb.from('caisse_parametres').update(v).eq('owner_id', G.params.owner_id) : await sb.from('caisse_parametres').insert(v));
    await charger(); toast('Enregistré ✓'); vueReglages();
  } catch (e) {
    toast(/siret/.test(e.message) ? 'SIRET : 14 chiffres.' : /tva_intra/.test(e.message) ? 'N° de TVA : FR + 11 caractères.' : e.message, 'err');
  }
}

async function testImpression(cible) {
  const doc = [{ t: 'texte', s: `TEST ${cible.toUpperCase()}`, align: 'center', gras: true, grand: true }, { t: 'texte', s: dateHeure(new Date()), align: 'center' },
    { t: 'texte', s: 'Si vous lisez ceci, l\'imprimante est prête.', align: 'center' }];
  const r = await imprimer(cible, doc, G.params.imprimantes || {});
  toast(r.ok ? 'Envoyé à l\'imprimante ✓' : r.message, r.ok ? '' : 'err');
}

async function cetAppareil() {
  const nom = await demander('Nom de cet appareil', { valeur: /iPad/.test(navigator.userAgent) ? 'iPad maître' : 'Caisse', ok: 'Autoriser' });
  if (!nom) return;
  try { const jeton = await rpc('caisse_creer_appareil', { p_nom: nom }); localStorage.setItem('caisse-jeton', jeton); localStorage.removeItem('caisse-op'); location.href = 'caisse.html'; }
  catch (e) { toast(e.message, 'err'); }
}

// ------------------------------------------------------------------ Appareils : autoriser un iPad ou un téléphone
async function vueAppareils() {
  if (!G.admin) {
    vue.innerHTML = html`<section class="bloc"><h2>Appareils de caisse</h2><p>Seuls le gérant et les administrateurs peuvent autoriser un appareil. Demande-leur un code d'appairage.</p></section>`;
    return;
  }
  let appareils = [];
  try { appareils = check(await sb.from('caisse_appareils').select('id,nom,active,created_at,derniere_utilisation').order('created_at')); } catch (e) { toast(e.message, 'err'); }
  const url = new URL('caisse.html', location.href).href;
  vue.innerHTML = html`<section class="bloc"><h2>Autoriser un nouvel appareil</h2>
    <ol class="etapes">
      <li>Clique sur <b>Créer un code</b> et donne un nom à l'appareil.</li>
      <li>Sur le téléphone ou l'iPad, ouvre <b>${url}</b>.</li>
      <li>Tape le code affiché (valable 15 minutes, une seule fois).</li>
    </ol>
    <div class="actions gauche"><button class="btn primary grand" data-a="code-appairage">📱 Créer un code</button>
      <button class="btn" data-a="cet-appareil">Utiliser cet ordinateur comme caisse</button></div>
  </section>
  <section class="bloc"><h2>🔒 Mode tablette (kiosque)</h2>
    <p>Pour la <b>tablette fixe</b> du Bistrot : elle n'ouvre plus que la <b>Pointeuse</b>, la <b>Caisse</b> et l'<b>Écran cuisine</b>. Chacun s'y identifie avec son code ; ta session de gérant est fermée sur cet appareil et aucune autre appli ne s'ouvre.</p>
    <p class="muted small">Pour en sortir : bouton « Quitter le mode tablette » en bas de son accueil, avec ton mot de passe. Pense d'abord à autoriser la tablette comme caisse (ci-dessus) si elle doit encaisser.</p>
    <div class="actions gauche"><button class="btn primary" data-a="kiosque">🔒 Faire de cet appareil la tablette du Bistrot</button></div>
  </section>
  <section class="bloc"><h2>Appareils autorisés</h2>
    <p class="muted small">Chaque serveur s'identifie ensuite avec son code personnel (celui de la pointeuse Schedule).</p>
    ${appareils.length ? html`<table class="tableau compact"><thead><tr><th>Appareil</th><th>Autorisé le</th><th>Dernière utilisation</th><th></th></tr></thead><tbody>
    ${appareils.map(a => html`<tr class="${a.active ? '' : 'archive'}"><td>${a.nom}</td><td>${dateHeure(a.created_at)}</td><td>${a.derniere_utilisation ? dateHeure(a.derniere_utilisation) : '—'}</td>
      <td>${a.active ? html`<button class="btn danger petit" data-revoquer="${a.id}">Retirer</button>` : 'retiré'}</td></tr>`)}</tbody></table>` : html`<p class="muted">Aucun appareil pour l'instant.</p>`}
  </section>`;
}

async function codeAppairage() {
  const nom = await demander('Nom de l\'appareil à autoriser', { placeholder: 'ex. Téléphone de Léa, iPhone terrasse', obligatoire: true, ok: 'Créer le code' });
  if (!nom) return;
  try {
    const code = await rpc('caisse_code_appairage', { p_nom: nom });
    const url = new URL('caisse.html', location.href).href;
    modale(html`<h2>Code pour « ${nom} »</h2>
      <p>Sur l'appareil, ouvre <strong>${url}</strong> (puis « Sur l'écran d'accueil » pour l'installer) et tape ce code :</p>
      <p class="code-appairage">${code.slice(0, 4)} ${code.slice(4)}</p>
      <p class="muted small">Valable 15 minutes, une seule fois.</p>
      <div class="actions"><button class="btn primary" data-fermer>OK</button></div>`);
  } catch (e) { toast(e.message, 'err'); }
}

// ------------------------------------------------------------------ Problèmes signalés (page Mode d'emploi)
async function compterProblemes() {
  G.voitProblemes = false; G.problemesOuverts = 0;
  try {
    G.voitProblemes = await rpc('acces_appli', { p_appli: 'problemes' });
  } catch { G.voitProblemes = G.admin || G.niveau === 'manager'; }
  if (!G.voitProblemes) return;
  const { count, error } = await sb.from('aide_signalements').select('id', { count: 'exact', head: true }).eq('statut', 'ouvert');
  if (error) { G.voitProblemes = G.voitProblemes && !/aide_signalements/.test(error.message); return; }
  G.problemesOuverts = count || 0;
}
// Boutons des chiffres clés (Problèmes, Accès) : ouvrent l'onglet correspondant
function afficherSeul(k) { G.onglet = k; afficher(); window.scrollTo(0, 0); }
const retourChiffres = () => '';
const URG = { basse: ['Basse', 'u-basse'], normale: ['Normale', 'u-normale'], haute: ['Haute', 'u-haute'] };

async function vueProblemes() {
  G.filtrePb = G.filtrePb || 'ouvert';
  vue.innerHTML = '<div class="spinner"></div>';
  let liste = [], reglages = null;
  try {
    let q = sb.from('aide_signalements').select('*').order('cree_le', { ascending: false }).limit(100);
    if (G.filtrePb !== 'tous') q = q.eq('statut', G.filtrePb);
    liste = check(await q);
    if (G.admin) reglages = (await sb.from('aide_reglages').select('*').maybeSingle()).data;
  } catch (e) {
    vue.innerHTML = `${retourChiffres()}<section class="bloc"><h2>Problèmes signalés</h2><p class="erreur">${esc(/aide_signalements/.test(e.message) ? 'Mise à jour de la base à faire : exécuter supabase/acces_v1.sql puis aide_v1.sql.' : e.message)}</p></section>`;
    return;
  }
  const ligneErr = d => (d?.erreurs || []).map(x => `${esc(x.quand)} · ${esc(x.page)} · ${esc(x.message)}`).join('<br>');
  vue.innerHTML = `${retourChiffres()}<section class="bloc problemes">
    <div class="tete-section"><div><h2>🛟 Problèmes signalés</h2><p class="muted small">Envoyés depuis le mode d'emploi (bouton « Mode d'emploi » de l'accueil ou du menu des applis), avec la solution proposée par l'assistant et les détails techniques de l'appareil.</p></div>
      <div class="actions gauche">${[['ouvert', 'À régler'], ['regle', 'Réglés'], ['tous', 'Tous']].map(([k, t]) => `<button class="btn ${G.filtrePb === k ? 'primary' : ''}" data-filtre-pb="${k}">${t}</button>`).join('')}</div></div>
    ${liste.length ? liste.map(s => `<article class="pb ${s.statut}" data-pb="${s.id}">
      <header><span class="urg ${URG[s.urgence]?.[1] || ''}">${URG[s.urgence]?.[0] || 'Normale'}</span>
        <b>${esc(s.resume || s.question.slice(0, 100))}</b>
        <small>${dateHeure(s.cree_le)}${s.appli ? ' · ' + esc(s.appli) : ''}${s.auteur ? ' · ' + esc(s.auteur) : ''}</small></header>
      <p><span class="muted small">Demande :</span> ${esc(s.question)}</p>
      ${s.cause ? `<p><span class="muted small">Cause probable :</span> ${esc(s.cause)}</p>` : ''}
      ${s.solution ? `<div class="solution"><span class="muted small">Solution proposée :</span><p>${esc(s.solution).replace(/\n/g, '<br>')}</p></div>` : '<p class="muted small">Pas de solution automatique : à regarder.</p>'}
      <details><summary class="small">Détails techniques</summary><p class="small">${esc([s.details?.version && 'version ' + s.details.version, s.details?.appareil, s.details?.en_ligne === false ? 'hors connexion' : '', s.details?.depuis && 'depuis ' + s.details.depuis].filter(Boolean).join(' · ') || '—')}</p>
        <p class="small mono">${ligneErr(s.details) || 'Aucune erreur technique enregistrée sur l\'appareil.'}</p></details>
      <p class="small muted">${esc(ETAT_EMAIL[s.email] || '')}${s.regle_le ? ' · réglé le ' + dateHeure(s.regle_le) : ''}</p>
      <label class="small">Note (pour l'équipe)<textarea rows="1" maxlength="1000" data-note-pb>${esc(s.note_admin)}</textarea></label>
      <div class="actions gauche">
        ${s.statut === 'ouvert' ? '<button class="btn primary" data-regle-pb>✓ Réglé</button>' : '<button class="btn" data-rouvrir-pb>Rouvrir</button>'}
        ${G.admin && reglages?.email_admin ? '<button class="btn" data-mail-pb>✉️ Renvoyer par e-mail</button>' : ''}
        ${G.admin ? '<button class="btn danger" data-suppr-pb>Supprimer</button>' : ''}
      </div></article>`).join('') : `<p class="muted">${G.filtrePb === 'ouvert' ? '✓ Aucun problème à régler.' : 'Rien ici.'}</p>`}
  </section>
  ${G.admin ? `<section class="bloc"><h2>Prévenir l'administrateur</h2>
    <p class="small">Chaque problème arrive ici et dans la cloche 🔔 de Schedule (notification sur le téléphone des responsables qui l'ont activée). S'il y a une adresse, il part aussi par e-mail.</p>
    <form id="form-pb-reglages" class="form-ligne">
      <label>E-mail de l'administrateur<input type="email" name="email_admin" maxlength="200" value="${esc(reglages?.email_admin || '')}" placeholder="adresse@exemple.fr"></label>
      <label class="case"><input type="checkbox" name="envoi_email" ${reglages?.envoi_email !== false ? 'checked' : ''}> Envoyer aussi un e-mail</label>
      <div class="actions gauche"><button class="btn primary">Enregistrer</button><button type="button" class="btn" data-test-mail>Envoyer un e-mail de test</button></div>
    </form>
    <p class="small muted">E-mail gratuit, sans compte, par le service FormSubmit. La toute première fois, tu reçois un e-mail « Activate Form » : clique dessus une fois, ensuite les problèmes arrivent tout seuls. Si l'e-mail ne part pas, tu as quand même la notification. Seuls le prénom de la personne, sa question et les détails techniques sont envoyés.</p>
  </section>` : ''}`;
  vue.querySelectorAll('[data-filtre-pb]').forEach(b => b.addEventListener('click', () => { G.filtrePb = b.dataset.filtrePb; vueProblemes(); }));
  vue.querySelectorAll('[data-pb]').forEach(el => {
    const s = liste.find(x => x.id === el.dataset.pb);
    const maj = async v => { const r = await sb.from('aide_signalements').update(v).eq('id', s.id); if (r.error) throw new Error(traduire(r.error.message)); };
    el.querySelector('[data-regle-pb]')?.addEventListener('click', async () => { try { await maj({ statut: 'regle' }); toast('Marqué comme réglé'); await compterProblemes(); afficher(); } catch (e) { toast(e.message, 'err'); } });
    el.querySelector('[data-rouvrir-pb]')?.addEventListener('click', async () => { try { await maj({ statut: 'ouvert' }); await compterProblemes(); afficher(); } catch (e) { toast(e.message, 'err'); } });
    el.querySelector('[data-note-pb]').addEventListener('change', async ev => { try { await maj({ note_admin: ev.target.value.trim() }); toast('Note enregistrée'); } catch (e) { toast(e.message, 'err'); } });
    el.querySelector('[data-mail-pb]')?.addEventListener('click', async ev => {
      ev.target.disabled = true; const etat = await envoyerEmail(reglages.email_admin, s);
      await maj({ email: etat }).catch(() => {}); toast(ETAT_EMAIL[etat], etat === 'echec' ? 'err' : ''); ev.target.disabled = false;
    });
    el.querySelector('[data-suppr-pb]')?.addEventListener('click', async () => {
      if (!await confirmer('Supprimer ce problème signalé ?', { ok: 'Supprimer', danger: true })) return;
      const r = await sb.from('aide_signalements').delete().eq('id', s.id); if (r.error) return toast(traduire(r.error.message), 'err');
      await compterProblemes(); afficher();
    });
  });
  const f = document.getElementById('form-pb-reglages');
  f?.addEventListener('submit', async e => {
    e.preventDefault();
    const v = { email_admin: f.email_admin.value.trim(), envoi_email: f.envoi_email.checked };
    const r = await sb.from('aide_reglages').update(v).eq('owner_id', reglages?.owner_id);
    if (r.error || !reglages) return toast(r.error ? traduire(r.error.message) : 'Ouvre une fois la page Mode d\'emploi pour créer les réglages.', 'err');
    reglages = { ...reglages, ...v }; toast('Enregistré');
  });
  f?.querySelector('[data-test-mail]').addEventListener('click', async ev => {
    const email = f.email_admin.value.trim();
    if (!email) return toast('Écris d\'abord l\'adresse e-mail.', 'err');
    ev.target.disabled = true;
    const etat = await envoyerEmail(email, { test: true, appli: 'Mode d\'emploi', resume: 'Les problèmes signalés arriveront ainsi', question: 'E-mail de test depuis l\'espace gérant', auteur: 'Espace gérant' });
    toast(etat === 'activation' ? 'Regarde ta boîte : clique sur « Activate Form » dans l\'e-mail de FormSubmit.' : ETAT_EMAIL[etat], etat === 'echec' ? 'err' : '');
    ev.target.disabled = false;
  });
}

// ------------------------------------------------------------------ Accès de l'équipe aux applis (cases à cocher)
const APPLIS_ACCES = [
  ['caisse', 'Caisse', 'Prise de commande et encaissement (avec son code) — salle par défaut, pas la cuisine'],
  ['gestion', 'Espace gérant', 'Carte, ventes, réglages de la caisse (responsables seulement)'],
  ['brigade', 'Brigade', 'Factures, prix, inventaire'],
  ['carte', 'La Carte', 'Carte des clients, QR code'],
  ['macom', 'Ma Com\'', 'Réseaux sociaux, avis'],
  ['hygiene', 'Hygiène', 'Températures, nettoyage, traçabilité (toute l\'équipe par défaut)'],
  ['aide_ia', 'Assistant', 'Assistant du mode d\'emploi'],
  ['problemes', 'Problèmes', 'Voir et régler les problèmes signalés'],
  ['documents', 'Documents', 'Factures et documents (GED)'],
  ['verbatim', 'Verbatim', 'Comptes rendus de réunion (chacun ne voit que les siens)'],
  ['tableau', 'Tableau de bord', 'Chiffres du jour et de l\'équipe'],
  ['site', 'Mon site', 'Site internet, réservations en ligne, boutique (administrateurs par défaut)'],
];
const NIV = { admin: 'Administrateur', manager: 'Manager', employe: 'Salarié', employee: 'Salarié' };
// Applis affichées : cases à cocher pour épurer l'accueil et le menu du logo (supabase/applis_v1.sql).
// Masquer ne retire aucun accès : les applis restent ouvertes par « Applis masquées » et à leur adresse.
const APPLIS_MASQUABLES = () => [...APPLIS.filter(a => !['accueil', 'gestion'].includes(a.id)),
  { id: 'pointeuse', lettre: 'S', nom: 'Pointeuse', sous: 'Sur la tablette fixe du Bistrot' },
  { id: 'offres', lettre: '%', nom: 'Formules et happy hour', sous: 'Onglet de l\'Espace gérant' }];
async function vueApplis() {
  if (!G.admin) { vue.innerHTML = `${retourChiffres()}<section class="bloc"><h2>Applis affichées</h2><p>Réservé au gérant et aux administrateurs.</p></section>`; return; }
  let masquees = applisMasquees();
  try { masquees = await rpc('applis_masquees'); definirMasquees(masquees); }
  catch (e) { if (/applis_masquees/.test(e.message)) { vue.innerHTML = `${retourChiffres()}<section class="bloc"><h2>🧩 Applis affichées</h2><p class="erreur">Mise à jour de la base à faire : exécuter supabase/applis_v1.sql.</p></section>`; return; } }
  const m = new Set(masquees);
  vue.innerHTML = `${retourChiffres()}<section class="bloc applis-aff">
    <h2>🧩 Applis affichées</h2>
    <p class="small">Décochez les applis que vous n'utilisez pas : elles disparaissent de la page d'accueil et du menu du logo, <b>sur tous les appareils</b>. Elles restent accessibles à tout moment : « Applis masquées » en bas du menu, ou « Afficher les applis masquées » sur l'accueil. Les accès de l'équipe ne changent pas (onglet Accès équipe).</p>
    <div class="liste-applis">${APPLIS_MASQUABLES().map(a => `<label class="ligne-appli"><input type="checkbox" data-appli="${a.id}" ${m.has(a.id) ? '' : 'checked'}><i>${esc(a.lettre)}</i><span><b>${esc(a.nom)}</b><small>${esc(a.sous)}</small></span></label>`).join('')}
      <label class="ligne-appli fixe"><input type="checkbox" checked disabled><i>C</i><span><b>Espace gérant</b><small>Toujours affiché : c'est ici que se fait ce réglage</small></span></label></div>
    <div class="actions"><button class="btn" id="b-tout">Tout afficher</button><span class="espace"></span><span class="small muted" id="etat-applis"></span></div>
  </section>`;
  const enregistrer = async () => {
    const liste = [...vue.querySelectorAll('[data-appli]')].filter(c => !c.checked).map(c => c.dataset.appli);
    try { definirMasquees(await rpc('applis_masquer', { p_masquees: liste })); vue.querySelector('#etat-applis').textContent = liste.length ? `${liste.length} appli${liste.length > 1 ? 's' : ''} masquée${liste.length > 1 ? 's' : ''} ✓` : 'Toutes les applis sont affichées ✓'; }
    catch (e) { toast(e.message, 'err'); }
  };
  vue.querySelectorAll('[data-appli]').forEach(c => c.addEventListener('change', enregistrer));
  vue.querySelector('#b-tout').onclick = () => { vue.querySelectorAll('[data-appli]').forEach(c => { c.checked = true; }); enregistrer(); };
}

async function vueAcces() {
  if (!G.admin) { vue.innerHTML = `${retourChiffres()}<section class="bloc"><h2>Accès de l'équipe</h2><p>Réservé au gérant et aux administrateurs.</p></section>`; return; }
  vue.innerHTML = '<div class="spinner"></div>';
  let d;
  try { d = await rpc('acces_liste'); }
  catch (e) { vue.innerHTML = `${retourChiffres()}<section class="bloc"><h2>Accès de l'équipe</h2><p class="erreur">${esc(/acces_liste/.test(e.message) ? 'Mise à jour de la base à faire : exécuter supabase/acces_v1.sql.' : e.message)}</p></section>`; return; }
  vue.innerHTML = `${retourChiffres()}<section class="bloc acces">
    <h2>🔑 Accès de l'équipe aux applis</h2>
    <p class="small">Coche ou décoche : c'est appliqué tout de suite, sur tous les appareils. Une case marquée <span class="perso-pt">●</span> a été changée à la main ; sinon c'est le réglage normal du niveau (Schedule › Équipe).</p>
    <div class="defile"><table class="tableau acces-table"><thead><tr><th>Salarié</th>${APPLIS_ACCES.map(([, n, t]) => `<th title="${esc(t)}">${esc(n)}</th>`).join('')}</tr></thead><tbody>
      ${d.salaries.map(e => `<tr><td><b>${esc(e.prenom)} ${esc(e.nom.slice(0, 1))}.</b><small>${esc(NIV[e.niveau] || e.niveau)}${e.id === d.moi ? ' · toi' : ''}</small></td>
        ${APPLIS_ACCES.map(([k]) => { const a = e.acces[k] || {}; const bloque = e.id === d.moi || (k === 'gestion' && !['admin', 'manager'].includes(e.niveau));
          return `<td><label class="case-acces ${a.perso ? 'perso' : ''}"><input type="checkbox" data-acces="${k}" data-emp="${e.id}" ${a.ok ? 'checked' : ''} ${bloque ? 'disabled' : ''}
            aria-label="${esc(e.prenom)} : ${esc(APPLIS_ACCES.find(x => x[0] === k)[1])}" title="${bloque ? (e.id === d.moi ? 'Tes propres accès se changent par le gérant' : 'Réservé aux responsables : change le niveau dans Schedule') : ''}"></label></td>`; }).join('')}</tr>`).join('') || `<tr><td colspan="${APPLIS_ACCES.length + 1}" class="muted">Aucun salarié actif dans Schedule.</td></tr>`}
    </tbody></table></div>
    <ul class="small muted legende-acces">
      <li>Réglage normal selon le poste : la cuisine a Hygiène (l'écran cuisine est un appareil appairé), la salle a aussi la Caisse ; les responsables ont la gestion, Brigade, Documents, Verbatim et le tableau de bord.</li>
      <li>Ces cases sont vérifiées par la base elle-même : une appli décochée refuse de s'ouvrir et ses données restent inaccessibles, même par un lien direct.</li>
      <li>Schedule (planning) et la pointeuse restent ouverts à toute l'équipe : chacun n'y voit que ce qui le concerne.</li>
      <li>Toi, le gérant, tu as toujours accès à tout. Un administrateur ne peut pas changer ses propres accès.</li>
      <li>Caisse décochée : son code est refusé sur la caisse. Photos de Ma Com' pour un salarié : Ma Com' › Réglages › « Qui peut déposer des photos ».</li>
      <li>Les Fidèles du Bistrot ont leurs propres comptes (comptoir) : ils se gèrent dans Les Fidèles.</li>
    </ul></section>`;
  vue.querySelectorAll('[data-acces]').forEach(c => c.addEventListener('change', async () => {
    c.disabled = true;
    try {
      const r = await rpc('acces_modifier', { p_employee: c.dataset.emp, p_appli: c.dataset.acces, p_autorise: c.checked });
      c.checked = r.ok; c.closest('.case-acces').classList.add('perso'); toast(c.checked ? 'Accès donné ✓' : 'Accès retiré');
    } catch (e) { c.checked = !c.checked; toast(e.message, 'err'); }
    c.disabled = false;
  }));
}

// ------------------------------------------------------------------ Événements
vue.addEventListener('click', async e => {
  const seul = e.target.closest('[data-seul]'); if (seul) return afficherSeul(seul.dataset.seul);
  if (e.target.closest('[data-a="voir-ventes"]')) { G.onglet = 'ventes'; return afficher(); }
  if (e.target.closest('[data-a="retour-chiffres"]')) { G.onglet = 'chiffres'; return afficher(); }
  const cat = e.target.closest('[data-cat]'); if (cat) { G.catSel = cat.dataset.cat || null; return vueCarte(); }
  const per = e.target.closest('[data-periode]'); if (per) { G.periode = per.dataset.periode; return per.dataset.periode === 'libre' && !G.debut ? vueVentes() : vueVentes(); }
  const tk = e.target.closest('[data-ticket]'); if (tk) return voirTicketGestion(tk.dataset.ticket);
  const cl = e.target.closest('[data-cloture]'); if (cl) return voirCloture(cl.dataset.cloture);
  const test = e.target.closest('[data-test]'); if (test) return testImpression(test.dataset.test);
  const rev = e.target.closest('[data-revoquer]');
  if (rev) {
    if (!(await confirmer('Retirer cet appareil ? Il ne pourra plus encaisser.', { ok: 'Retirer', danger: true }))) return;
    try { check(await sb.from('caisse_appareils').update({ active: false }).eq('id', rev.dataset.revoquer)); vueAppareils(); } catch (ex) { toast(ex.message, 'err'); }
    return;
  }
  const aller = e.target.closest('[data-onglet-aller]'); if (aller) { G.onglet = aller.dataset.ongletAller; afficher(); window.scrollTo(0, 0); return; }
  const b = e.target.closest('[data-a]'); if (!b) return;
  const a = b.dataset.a, tr = b.closest('[data-art]');
  if (a === 'nouvelle-cat') editerCategorie(null);
  if (a === 'modifier-cat') editerCategorie(G.cats.find(c => c.id === G.catSel));
  if (a === 'monter') monterArticle(tr.dataset.art);
  if (a === 'plus-art') optionsArticle(G.arts.find(x => x.id === tr.dataset.art));
  if (a === 'options') gererOptions();
  if (a === 'rafraichir-chiffres') vueChiffres();
  if (a === 'periode-libre') { G.debut = document.getElementById('d1').value; G.fin = document.getElementById('d2').value; vueVentes(); }
  if (a === 'export-csv') exporterCsv();
  if (a === 'imprimer-rapport') {
    const doc = docRapport(`RAPPORT DES VENTES - ${G.debut === G.fin ? dateCourte(G.debut) : dateCourte(G.debut) + ' au ' + dateCourte(G.fin)}`, G.dernierRapport, G.params);
    imprimer('ticket', doc, G.params.imprimantes || {}).then(r => { if (!r.ok) toast(r.message, 'err'); });
  }
  if (a === 'verifier') verifier();
  if (a === 'archive') archive();
  if (a === 'archives') archivesConservees();
  if (a === 'export-fiscal') exportFiscal();
  if (a === 'dossier-controle') dossierControle(b);
  if (a === 'cet-appareil') cetAppareil();
  if (a === 'code-appairage') codeAppairage();
  if (a === 'kiosque') {
    const nom = await demander('Nom de la tablette', { valeur: 'Tablette du Bistrot', obligatoire: true, ok: 'Activer le mode tablette' });
    if (!nom) return;
    if (!await confirmer('Ta session de gérant va être fermée sur cet appareil, qui n\'ouvrira plus que Pointeuse, Caisse et Écran cuisine. Continuer ?')) return;
    try { await sb.auth.signOut(); } catch { /* déjà déconnecté */ }
    activerKiosque(nom);
    location.replace(PAGE_KIOSQUE);
  }
  if (a === 'deconnexion') { await sb.auth.signOut(); location.reload(); }
});

vue.addEventListener('submit', async e => {
  if (e.target.id !== 'f-ajout') return;
  e.preventDefault(); const f = e.target;
  const prix = lirePrix(f.prix.value);
  if (prix == null) return toast('Prix invalide', 'err');
  if (Number(f.tva.value) !== 20 && boissonAlcoolisee(f.nom.value, G.cats.find(c => c.id === G.catSel)?.nom) && !(await confirmer(questionTvaAlcool(f.nom.value.trim(), f.tva.value), { ok: 'Garder quand même', danger: true }))) return;
  try {
    check(await sb.from('caisse_articles').insert({ categorie_id: G.catSel, nom: f.nom.value.trim(), prix, tva: Number(f.tva.value), destination: f.destination.value,
      ordre: G.arts.filter(a => a.categorie_id === G.catSel).length }));
    await charger(); vueCarte(); toast('Article ajouté ✓');
    document.querySelector('#f-ajout [name=nom]')?.focus();
  } catch (ex) { toast(ex.message, 'err'); }
});

enregistrerSW();
sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_OUT') { document.getElementById('ecran-login').hidden = false; document.getElementById('ecran-app').hidden = true; } });
ouvrir();


// ------------------------------------------------------------------ Formules (menus) et happy hour (caisse_v28.sql)
const JOURS = [[1, 'Lun'], [2, 'Mar'], [3, 'Mer'], [4, 'Jeu'], [5, 'Ven'], [6, 'Sam'], [7, 'Dim']];
const NOMS_SUITES = ['Direct', 'Suite 1', 'Suite 2', 'Suite 3', 'Suite 4'];
const joursTexte = j => (j?.length === 7 ? 'tous les jours' : JOURS.filter(([k]) => (j || []).includes(k)).map(([, l]) => l).join(', '));
const heureCourte = t => (t ? String(t).slice(0, 5).replace(':', 'h') : '');
async function vueOffres() {
  let formules = [], etapes = [], hh = [];
  try {
    [formules, etapes, hh] = await Promise.all([
      sb.from('caisse_formules').select('*').order('ordre').order('nom').then(check),
      sb.from('caisse_formule_etapes').select('*').order('ordre').then(check),
      sb.from('caisse_happy_hours').select('*').order('debut').then(check)]);
  } catch (e) {
    vue.innerHTML = html`<section class="bloc"><h2>Formules et happy hour</h2><p class="erreur">${/caisse_formules|caisse_happy/.test(e.message) ? 'Mise à jour de la base à faire : exécuter supabase/caisse_v28.sql.' : e.message}</p></section>`;
    return;
  }
  const nomCat = id => G.cats.find(c => c.id === id)?.nom || '?';
  vue.innerHTML = html`${brut(lectureSeule())}
  <section class="bloc"><div class="titre-ligne"><h2>Formules et menus</h2>${G.admin ? html`<button class="btn primary" data-a="formule-nouvelle">＋ Nouvelle formule</button>` : ''}</div>
    <p class="muted small">Un prix pour plusieurs plats (entrée + plat, plat + dessert…). À la caisse : catégorie « Formules ». Le prix est réparti sur les plats choisis au prorata de leur prix à la carte, chacun avec son taux de TVA (ventilation exacte quand la formule comprend une boisson alcoolisée).</p>
    ${formules.length ? html`<table class="tableau compact"><thead><tr><th>Formule</th><th>Prix</th><th>Étapes</th><th>Quand</th><th></th></tr></thead><tbody>
      ${formules.map(f => html`<tr class="${f.actif ? '' : 'archive'}"><td><b>${f.nom}</b></td><td>${eur(f.prix)}</td>
        <td>${etapes.filter(e => e.formule_id === f.id).map(e => `${e.nom}${e.obligatoire ? '' : ' (facultatif)'} : ${e.categories.map(nomCat).join(', ')}`).join(' · ')}</td>
        <td>${joursTexte(f.jours)}${f.debut && f.fin ? ' · ' + heureCourte(f.debut) + '–' + heureCourte(f.fin) : ''}${f.actif ? '' : ' · désactivée'}</td>
        <td>${G.admin ? html`<button class="btn petit" data-formule="${f.id}">Modifier</button>` : ''}</td></tr>`)}</tbody></table>` : html`<p class="muted">Aucune formule.</p>`}
  </section>
  <section class="bloc"><div class="titre-ligne"><h2>Happy hour</h2>${G.admin ? html`<button class="btn primary" data-a="hh-nouvelle">＋ Nouvelle happy hour</button>` : ''}</div>
    <p class="muted small">Pendant le créneau, la caisse applique toute seule le prix réduit. <b>La loi</b> (code de la santé publique, art. L3323-1 et R3351-2) : quand des boissons alcoolisées sont à prix réduit, des boissons sans alcool doivent l'être aussi, avec la même publicité des prix. L'appli refuse une happy hour qui ne le respecte pas.</p>
    ${hh.length ? html`<table class="tableau compact"><thead><tr><th>Nom</th><th>Quand</th><th>Réduction</th><th>Boissons</th><th></th></tr></thead><tbody>
      ${hh.map(h => html`<tr class="${h.actif ? '' : 'archive'}"><td><b>${h.nom}</b></td><td>${joursTexte(h.jours)} · ${heureCourte(h.debut)}–${heureCourte(h.fin)}</td>
        <td>${h.type === 'pourcent' ? '−' + nb2(h.valeur).replace(',00', '') + ' %' : h.type === 'moins' ? '−' + eur(h.valeur) : 'prix ' + eur(h.valeur)}</td>
        <td>${[...h.alcool_categories, ...h.sans_alcool_categories].map(nomCat).join(', ')}</td>
        <td>${G.admin ? html`<button class="btn petit" data-hh="${h.id}">Modifier</button>` : ''}</td></tr>`)}</tbody></table>` : html`<p class="muted">Aucune happy hour.</p>`}
  </section>`;
  vue.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.a === 'formule-nouvelle') editerFormule(null, []);
    if (b.dataset.formule) editerFormule(formules.find(f => f.id === b.dataset.formule), etapes.filter(x => x.formule_id === b.dataset.formule));
    if (b.dataset.a === 'hh-nouvelle') editerHH(null);
    if (b.dataset.hh) editerHH(hh.find(h => h.id === b.dataset.hh));
  };
}
const casesJours = (nom, choisis) => html`<div class="cases-jours">${JOURS.map(([k, l]) => html`<label class="check"><input type="checkbox" name="${nom}" value="${k}" ${brut((choisis || [1, 2, 3, 4, 5, 6, 7]).includes(k) ? 'checked' : '')}> ${l}</label>`)}</div>`;
const casesCats = (nom, choisis) => html`<div class="cases-cats">${G.cats.map(c => html`<label class="check"><input type="checkbox" name="${nom}" value="${c.id}" ${brut((choisis || []).includes(c.id) ? 'checked' : '')}> ${c.nom}</label>`)}</div>`;
const lireCases = (f, nom) => [...f.querySelectorAll(`[name="${nom}"]:checked`)].map(x => x.value);

function editerFormule(f, etapesF) {
  let etapes = etapesF.length ? etapesF.map(e => ({ ...e })) : [{ nom: 'Entrée', obligatoire: true, suite: 1, categories: [] }, { nom: 'Plat', obligatoire: true, suite: 2, categories: [] }];
  const m = modale('', { large: true });
  const dessiner = () => {
    m.innerHTML = html`<form><h2>${f ? 'Modifier la formule' : 'Nouvelle formule'}</h2>
      <div class="deux"><label>Nom (sur le ticket)<input name="nom" maxlength="24" required value="${f?.nom || ''}" placeholder="Ex. : Formule midi"></label>
        <label>Prix TTC (€)<input name="prix" inputmode="decimal" required value="${f ? nb2(f.prix) : ''}"></label></div>
      <p class="titre-section">Jours</p>${casesJours('jours', f?.jours)}
      <div class="deux"><label>De (vide = toute la journée)<input type="time" name="debut" value="${f?.debut ? String(f.debut).slice(0, 5) : ''}"></label>
        <label>À<input type="time" name="fin" value="${f?.fin ? String(f.fin).slice(0, 5) : ''}"></label></div>
      <p class="titre-section">Étapes</p>
      ${etapes.map((e, i) => html`<fieldset class="etape-formule" data-i="${i}"><div class="deux">
          <label>Étape<input name="e-nom-${i}" maxlength="30" required value="${e.nom}"></label>
          <label>Envoi en cuisine<select name="e-suite-${i}">${NOMS_SUITES.map((n, k) => html`<option value="${k}" ${brut(Number(e.suite) === k ? 'selected' : '')}>${n}</option>`)}</select></label></div>
        <label class="check"><input type="checkbox" name="e-oblig-${i}" ${brut(e.obligatoire ? 'checked' : '')}> Obligatoire</label>
        <p class="small muted">Plats au choix (catégories de la carte) :</p>${casesCats('e-cats-' + i, e.categories)}
        <button type="button" class="lien" data-retirer="${i}">Retirer cette étape</button></fieldset>`)}
      <button type="button" class="btn petit" data-ajouter-etape>＋ Ajouter une étape</button>
      ${f ? html`<label class="check"><input type="checkbox" name="actif" ${brut(f.actif ? 'checked' : '')}> Proposée à la caisse</label>` : ''}
      <div class="actions">${f ? html`<button type="button" class="btn danger" data-supprimer>Supprimer</button>` : ''}<button type="button" class="btn" data-fermer>Annuler</button><button class="btn primary">Enregistrer</button></div></form>`;
  };
  const lireEtapes = fo => etapes.map((e, i) => ({ nom: fo[`e-nom-${i}`].value.trim(), suite: Number(fo[`e-suite-${i}`].value), obligatoire: fo[`e-oblig-${i}`].checked, categories: lireCases(fo, 'e-cats-' + i) }));
  dessiner();
  m.addEventListener('click', async e => {
    const fo = m.querySelector('form');
    if (e.target.closest('[data-ajouter-etape]')) { etapes = lireEtapes(fo); etapes.push({ nom: 'Dessert', obligatoire: true, suite: 3, categories: [] }); return dessiner(); }
    const r = e.target.closest('[data-retirer]');
    if (r) { etapes = lireEtapes(fo); etapes.splice(Number(r.dataset.retirer), 1); return dessiner(); }
    if (e.target.closest('[data-supprimer]') && f) {
      if (!(await confirmer(`Supprimer la formule « ${f.nom} » ? Les tickets déjà faits ne changent pas.`, { ok: 'Supprimer', danger: true }))) return;
      try { check(await sb.from('caisse_formules').update({ actif: false }).eq('id', f.id)); m.fermer(); toast('Formule désactivée'); vueOffres(); } catch (x) { toast(x.message, 'err'); }
    }
  });
  m.addEventListener('submit', async e => {
    e.preventDefault();
    const fo = e.target, prix = Number(fo.prix.value.replace(',', '.'));
    const et = lireEtapes(fo);
    if (!(prix > 0)) return toast('Indique un prix.', 'err');
    if (!et.length || et.some(x => !x.categories.length)) return toast('Chaque étape doit proposer au moins une catégorie de plats.', 'err');
    const v = { nom: fo.nom.value.trim(), prix, jours: lireCases(fo, 'jours').map(Number), debut: fo.debut.value || null, fin: fo.fin.value || null, actif: f ? fo.actif.checked : true };
    if (!v.jours.length) return toast('Choisis au moins un jour.', 'err');
    try {
      const [ff] = check(f ? await sb.from('caisse_formules').update(v).eq('id', f.id).select() : await sb.from('caisse_formules').insert(v).select());
      check(await sb.from('caisse_formule_etapes').delete().eq('formule_id', ff.id));
      check(await sb.from('caisse_formule_etapes').insert(et.map((x, i) => ({ ...x, formule_id: ff.id, ordre: i + 1 }))));
      m.fermer(); toast('Formule enregistrée'); vueOffres();
    } catch (x) { toast(x.message, 'err'); }
  });
}

function editerHH(h) {
  const m = modale(html`<form><h2>${h ? 'Modifier la happy hour' : 'Nouvelle happy hour'}</h2>
    <label>Nom<input name="nom" maxlength="30" required value="${h?.nom || 'Happy hour'}"></label>
    <p class="titre-section">Jours</p>${casesJours('jours', h?.jours)}
    <div class="deux"><label>De<input type="time" name="debut" required value="${h?.debut ? String(h.debut).slice(0, 5) : '18:00'}"></label>
      <label>À<input type="time" name="fin" required value="${h?.fin ? String(h.fin).slice(0, 5) : '20:00'}"></label></div>
    <div class="deux"><label>Réduction<select name="type"><option value="pourcent" ${brut(h?.type === 'pourcent' ? 'selected' : '')}>− x %</option><option value="moins" ${brut(h?.type === 'moins' ? 'selected' : '')}>− x €</option><option value="prix" ${brut(h?.type === 'prix' ? 'selected' : '')}>Prix fixe</option></select></label>
      <label>Valeur<input name="valeur" inputmode="decimal" required value="${h ? nb2(h.valeur) : '20'}"></label></div>
    <p class="titre-section">Boissons alcoolisées en réduction</p>${casesCats('alcool', h?.alcool_categories)}
    <p class="titre-section">Boissons sans alcool en réduction <small class="muted">(obligatoire s'il y a de l'alcool)</small></p>${casesCats('sans', h?.sans_alcool_categories)}
    ${h ? html`<label class="check"><input type="checkbox" name="actif" ${brut(h.actif ? 'checked' : '')}> Active</label>` : ''}
    <p class="small muted">Affiche les prix « happy hour » de la même façon pour les boissons avec et sans alcool.</p>
    <div class="actions">${h ? html`<button type="button" class="btn danger" data-supprimer>Supprimer</button>` : ''}<button type="button" class="btn" data-fermer>Annuler</button><button class="btn primary">Enregistrer</button></div></form>`, { large: true });
  m.querySelector('[data-supprimer]')?.addEventListener('click', async () => {
    try { check(await sb.from('caisse_happy_hours').delete().eq('id', h.id)); m.fermer(); toast('Happy hour supprimée'); vueOffres(); } catch (x) { toast(x.message, 'err'); }
  });
  m.querySelector('form').onsubmit = async e => {
    e.preventDefault(); const fo = e.target;
    const v = { nom: fo.nom.value.trim(), jours: lireCases(fo, 'jours').map(Number), debut: fo.debut.value, fin: fo.fin.value, type: fo.type.value,
      valeur: Number(fo.valeur.value.replace(',', '.')), alcool_categories: lireCases(fo, 'alcool'), sans_alcool_categories: lireCases(fo, 'sans'), actif: h ? fo.actif.checked : true };
    if (v.alcool_categories.length && !v.sans_alcool_categories.length) return toast('La loi impose aussi des boissons sans alcool en réduction pendant la happy hour.', 'err');
    if (!v.alcool_categories.length && !v.sans_alcool_categories.length) return toast('Choisis les boissons concernées.', 'err');
    try { check(h ? await sb.from('caisse_happy_hours').update(v).eq('id', h.id) : await sb.from('caisse_happy_hours').insert(v)); m.fermer(); toast('Happy hour enregistrée'); vueOffres(); }
    catch (x) { toast(/sans_alcool/.test(x.message) ? 'La loi impose aussi des boissons sans alcool en réduction.' : x.message, 'err'); }
  };
}

// ------------------------------------------------------------------ Pourboires : réglages et registre par salarié (caisse_v28.sql)
async function vuePourboires() {
  const p = G.params?.pourboires || { proposer: false, taux: [5, 10, 15], rendre_especes: true };
  const auj = new Date(), debut = isoJour(new Date(auj.getFullYear(), auj.getMonth() - (G.pbMois || 0), 1)), fin = isoJour(new Date(auj.getFullYear(), auj.getMonth() - (G.pbMois || 0) + 1, 0));
  let liste = [];
  try { liste = (await lireTout(() => sb.from('caisse_pourboires').select('*').gte('jour', debut).lte('jour', fin), 'cree_le')).reverse(); }
  catch (e) { vue.innerHTML = html`<section class="bloc"><h2>Pourboires</h2><p class="erreur">${/caisse_pourboires/.test(e.message) ? 'Mise à jour de la base à faire : exécuter supabase/caisse_v28.sql.' : e.message}</p></section>`; return; }
  const parSalarie = {};
  liste.forEach(x => { const k = x.beneficiaire_nom || 'Équipe'; (parSalarie[k] ||= { n: 0, total: 0 }); parSalarie[k].n++; parSalarie[k].total = arrondi(parSalarie[k].total + Number(x.montant)); });
  const mois = new Date(debut + 'T12:00:00').toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
  vue.innerHTML = html`${brut(lectureSeule())}
  <section class="bloc"><h2>Pourboires : réglages</h2>
    <form id="form-pb">
      <label class="check"><input type="checkbox" name="proposer" ${brut(p.proposer ? 'checked' : '')} ${brut(G.admin ? '' : 'disabled')}> Proposer un pourboire quand le client paie par carte</label>
      <div class="deux"><label>Suggestions (%)<input name="taux" value="${(p.taux || []).join(', ')}" placeholder="5, 10, 15" ${brut(G.admin ? '' : 'disabled')}></label></div>
      <label class="check"><input type="checkbox" name="rendre" ${brut(p.rendre_especes !== false ? 'checked' : '')} ${brut(G.admin ? '' : 'disabled')}> Rendre le pourboire en espèces au serveur depuis le tiroir</label>
      <p class="small muted">Même sans proposition, si un client paie plus que la note par carte, la caisse demande si c'est un pourboire. Le pourboire n'entre ni dans le chiffre d'affaires ni dans la TVA ; il est noté ici, au nom du serveur de la table, et la fermeture de caisse en tient compte (carte et tiroir).</p>
      ${G.admin ? html`<div class="actions gauche"><button class="btn primary">Enregistrer</button></div>` : ''}
    </form></section>
  <section class="bloc"><div class="titre-ligne"><h2>Pourboires de ${mois}</h2>
      <span><button class="btn petit" data-mois="1">‹ Mois précédent</button> ${G.pbMois ? html`<button class="btn petit" data-mois="-1">Mois suivant ›</button>` : ''}
      <button class="btn petit" data-a="pb-export">Exporter (CSV)</button></span></div>
    ${Object.keys(parSalarie).length ? html`<table class="tableau compact"><thead><tr><th>Salarié</th><th>Pourboires</th><th>Total</th></tr></thead><tbody>
      ${Object.entries(parSalarie).sort((a, b) => b[1].total - a[1].total).map(([n, v]) => html`<tr><td>${n}</td><td>${v.n}</td><td><b>${eur(v.total)}</b></td></tr>`)}</tbody></table>
      <p class="small muted">À transmettre au cabinet de paie avec les variables du mois (le régime social et fiscal des pourboires est à vérifier avec lui).</p>`
      : html`<p class="muted">Aucun pourboire ce mois-ci.</p>`}
  </section>`;
  vue.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.mois) { G.pbMois = Math.max(0, (G.pbMois || 0) + Number(b.dataset.mois)); vuePourboires(); }
    if (b.dataset.a === 'pb-export') telecharger(`pourboires-${debut.slice(0, 7)}.csv`, '\ufeffDate;Salarié;Montant;Rendu en espèces;Saisi par\n'
      + liste.map(x => [dateHeure(x.cree_le), x.beneficiaire_nom, nb2(x.montant), x.rendu_especes ? 'oui' : 'non', x.operateur_nom].join(';')).join('\n'), 'text/csv');
  };
  document.getElementById('form-pb').onsubmit = async e => {
    e.preventDefault(); const fo = e.target;
    const taux = fo.taux.value.split(/[ ,;]+/).map(Number).filter(x => x > 0 && x <= 50).slice(0, 4);
    const v = { proposer: fo.proposer.checked, taux: taux.length ? taux : [5, 10, 15], rendre_especes: fo.rendre.checked };
    try { check(await sb.from('caisse_parametres').update({ pourboires: v }).eq('owner_id', G.params.owner_id)); G.params.pourboires = v; toast('Réglages des pourboires enregistrés'); }
    catch (x) { toast(x.message, 'err'); }
  };
}
