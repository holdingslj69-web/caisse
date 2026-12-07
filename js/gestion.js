// Espace gérant de la caisse : carte, tables, ventes et clôtures, journal, réglages et appareils.
// Même compte que Schedule (e-mail du gérant, ou identifiant d'un administrateur / manager).
import { CONFIG } from './config.js';
import { sb, rpc, traduire, eur, nb2, arrondi, dateHeure, dateCourte, isoJour, esc, html, brut, toast, modale, confirmer, demander,
  telecharger, MODES, TVA, DESTINATIONS, enregistrerSW } from './outils.js';
import { imprimer, docTicket, docRapport, versHtml } from './impression.js';
import { editeurPlan } from './plan-editeur.js';
import { ancrerEnAttente, fichierOts } from './ancrage.js';

const vue = document.getElementById('vue');
const G = { onglet: 'carte', cats: [], arts: [], tables: [], params: null, catSel: null, periode: 'jour', debut: null, fin: null };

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
  G.admin = niveau !== 'manager';
  G.niveau = niveau;
  await charger();
  if (estTactile()) return vueChiffres();
  afficher();
}

// Le back-office complet est réservé à l'ordinateur ; sur iPad et téléphone, seulement les chiffres clés
function estTactile() {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod|Android|Mobile/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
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
const ONGLETS = [['carte', 'Carte', '🍽'], ['plan', 'Plan de salle', '🪑'], ['ventes', 'Ventes', '📊'], ['journal', 'Journal', '🗒'], ['appareils', 'Appareils', '📱'], ['reglages', 'Réglages', '⚙️']];
function afficher() {
  document.getElementById('tabs').innerHTML = ONGLETS.map(([k, l, i]) => `<button class="${k === G.onglet ? 'actif' : ''}" data-onglet="${k}"><span>${i}</span>${l}</button>`).join('');
  // l'éditeur de plan pose ses propres gestionnaires : on les retire en changeant d'onglet
  vue.onclick = vue.onchange = vue.onpointerdown = vue.onpointermove = vue.onpointerup = null;
  ({ carte: vueCarte, plan: () => editeurPlan(vue, G, { recharger: charger }), ventes: vueVentes, journal: vueJournal, appareils: vueAppareils, reglages: vueReglages })[G.onglet]();
}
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
      <p class="muted small">Chaque création ou changement de prix est tracé dans le journal de la caisse. Un article retiré de la vente reste dans l'historique des tickets.</p>
    </section>
  </div>`;
}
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
  document.getElementById('tabs').hidden = true;
  let c;
  try { c = await rpc('caisse_chiffres_cles'); } catch (e) { vue.innerHTML = html`<p class="erreur">${e.message}</p>`; return; }
  const a = c.aujourdhui, s = c.semaine_derniere;
  const evol = (x, y) => { if (!Number(y)) return ''; const p = Math.round(((x - y) / Math.abs(y)) * 100); return html`<em class="${p >= 0 ? 'hausse' : 'baisse'}">${p >= 0 ? '▲' : '▼'} ${Math.abs(p)} %</em>`; };
  const tm = x => (x.nb_ventes ? x.total_ttc / x.nb_ventes : 0);
  const maxH = Math.max(1, ...c.par_heure.map(h => Number(h.ttc)));
  vue.innerHTML = html`<div class="chiffres-cles">
    <div class="tete-section"><div><h2>Chiffres clés</h2><p class="muted small">${dateCourte(c.jour)} · comparé au même jour la semaine dernière</p></div>
      <div class="actions gauche"><button class="btn" data-a="rafraichir-chiffres">Actualiser</button>
        ${G.admin ? brut('<button class="btn" data-a="code-appairage">📱 Autoriser un autre appareil (code)</button><button class="btn" data-a="cet-appareil">Utiliser cet appareil comme caisse</button>') : ''}<a class="btn primary" href="caisse.html">Ouvrir la caisse</a></div></div>
    <div class="chiffres grands">
      <div><small>CA TTC du jour</small><strong>${eur(a.total_ttc)}</strong>${evol(a.total_ttc, s.total_ttc)}</div>
      <div><small>En cours (non encaissé)</small><strong>${eur(c.en_cours.montant)}</strong><span class="muted small">${c.en_cours.tables} commande(s) · ${c.en_cours.couverts} cvt</span></div>
      <div><small>Couverts</small><strong>${a.couverts}</strong>${evol(a.couverts, s.couverts)}</div>
      <div><small>Ticket moyen</small><strong>${eur(tm(a))}</strong>${evol(tm(a), tm(s))}</div>
      <div><small>CA HT du jour</small><strong>${eur(a.total_ht)}</strong></div>
      <div><small>Mois en cours TTC</small><strong>${eur(c.mois.total_ttc)}</strong>${evol(c.mois.total_ttc, c.mois_dernier.total_ttc)}</div>
    </div>
    <div class="deux-col">
      <section class="bloc"><h3>Ventes par heure</h3>
        <div class="barres">${c.par_heure.map(h => html`<div class="barre"><i style="height:${Math.round((h.ttc / maxH) * 100)}%"></i><small>${h.heure}h</small></div>`)}</div>
        ${c.par_heure.length ? '' : brut('<p class="muted">Pas encore de vente aujourd\'hui.</p>')}</section>
      <section class="bloc"><h3>Règlements</h3><table class="tableau compact"><tbody>${Object.entries(a.reglements).map(([m, v]) => html`<tr><td>${MODES[m] || m}</td><td>${eur(v)}</td></tr>`)}</tbody></table></section>
    </div>
    <div class="deux-col">
      <section class="bloc"><h3>Top ventes du jour</h3><table class="tableau compact"><tbody>${c.top.map(t => html`<tr><td>${t.libelle}</td><td>${t.quantite}</td><td>${eur(t.ttc)}</td></tr>`)}</tbody></table></section>
      <section class="bloc"><h3>Par serveur</h3><table class="tableau compact"><tbody>${c.par_serveur.map(x => html`<tr><td>${x.serveur}</td><td>${x.nb} ticket${x.nb > 1 ? 's' : ''}</td><td>${eur(x.ttc)}</td></tr>`)}</tbody></table></section>
    </div>
    <p class="muted small">La gestion complète (carte, plan de salle, ventes détaillées, réglages) se fait depuis un ordinateur. <button class="lien" data-a="deconnexion">Se déconnecter</button></p>
  </div>`;
  clearTimeout(minuteurChiffres);
  minuteurChiffres = setTimeout(() => { if (document.visibilityState === 'visible') vueChiffres(); }, 60000);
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
  const annules = new Set(tickets.filter(x => x.ticket_origine).map(x => x.ticket_origine));
  const ventesValides = tickets.filter(x => x.type === 'vente' && !annules.has(x.id)).length;
  const panierMoyen = ventesValides ? t.total_ttc / ventesValides : 0;
  vue.innerHTML = html`<section class="bloc">
    <div class="periodes">${[['jour', 'Aujourd\'hui'], ['hier', 'Hier'], ['semaine', 'Cette semaine'], ['mois', 'Ce mois'], ['mois-1', 'Mois dernier'], ['libre', 'Dates…']].map(([k, l]) =>
      html`<button class="puce ${G.periode === k ? 'actif' : ''}" data-periode="${k}">${l}</button>`)}
      ${G.periode === 'libre' ? html`<input type="date" id="d1" value="${debut}"><input type="date" id="d2" value="${fin}"><button class="btn" data-a="periode-libre">OK</button>` : ''}</div>
    <p class="muted">${debut === fin ? dateCourte(debut) : `Du ${dateCourte(debut)} au ${dateCourte(fin)}`} · journée comptable de ${G.params.heure_bascule ?? 5} h à ${G.params.heure_bascule ?? 5} h</p>
    <div class="chiffres">
      <div><small>Chiffre d'affaires TTC</small><strong>${eur(t.total_ttc)}</strong></div>
      <div><small>HT</small><strong>${eur(t.total_ht)}</strong></div>
      <div><small>Tickets</small><strong>${ventesValides}</strong></div>
      <div><small>Couverts</small><strong>${t.couverts}</strong></div>
      <div><small>Ticket moyen</small><strong>${eur(panierMoyen)}</strong></div>
      <div><small>Avoirs</small><strong>${eur(t.avoirs_ttc)}</strong></div>
    </div>
    <div class="deux-col">
      <div><h3>TVA</h3><table class="tableau compact"><thead><tr><th>Taux</th><th>HT</th><th>TVA</th><th>TTC</th></tr></thead><tbody>
        ${t.tva.map(v => html`<tr><td>${nb2(v.taux).replace(',00', '')} %</td><td>${nb2(v.ht)}</td><td>${nb2(v.tva)}</td><td>${nb2(v.ttc)}</td></tr>`)}
        <tr class="total"><td>Total</td><td>${nb2(t.total_ht)}</td><td>${nb2(t.total_tva)}</td><td>${nb2(t.total_ttc)}</td></tr></tbody></table></div>
      <div><h3>Règlements</h3><table class="tableau compact"><tbody>${Object.entries(t.reglements).map(([m, v]) => html`<tr><td>${MODES[m] || m}</td><td>${eur(v)}</td></tr>`)}</tbody></table></div>
    </div>
    <div class="deux-col">
      <div><h3>Meilleures ventes</h3><table class="tableau compact"><tbody>${r.par_article.slice(0, 15).map(a => html`<tr><td>${a.libelle}</td><td>${a.quantite}</td><td>${eur(a.ttc)}</td></tr>`)}</tbody></table></div>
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
      <td>${[...new Set(x.reglements.map(p => MODES[p.mode] || p.mode))].join(', ')}</td><td>${eur(x.total_ttc)}</td></tr>`)}</tbody></table>
  </section>

  <section class="bloc"><div class="tete-section"><h3>Clôtures (Z)</h3><span class="muted small">Faites automatiquement à la fin de chaque journée, mois et année.</span></div>
    <table class="tableau compact cliquable"><thead><tr><th>N°</th><th>Type</th><th>Période</th><th>TTC</th><th>Grand total perpétuel</th></tr></thead><tbody>
    ${clotures.map(z => html`<tr data-cloture="${z.id}"><td>${z.numero}</td><td>${{ jour: 'Journée', mois: 'Mois', annee: 'Année' }[z.type]}</td>
      <td>${z.debut === z.fin ? dateCourte(z.debut) : `${dateCourte(z.debut)} → ${dateCourte(z.fin)}`}</td><td>${eur(z.totaux.total_ttc)}</td><td>${eur(z.cumul)}</td></tr>`)}</tbody></table>
    ${clotures.length ? '' : brut('<p class="muted">Pas encore de clôture : la première sera faite automatiquement après la première journée de ventes.</p>')}
  </section>

  <section class="bloc"><h3>Conformité</h3>
    <p class="muted small">Grand total perpétuel : <strong>${eur(r.cumul || 0)}</strong>. Les tickets, clôtures et le journal sont chaînés et signés ; ils ne peuvent être ni modifiés ni supprimés.</p>
    <div class="actions gauche"><button class="btn" data-a="verifier">Vérifier l'intégrité</button>
      ${G.admin ? brut('<button class="btn" data-a="archive">Télécharger l\'archive fiscale de la période</button>') : ''}</div>
  </section>

  <section class="bloc" id="ancrage"><h3>Horodatage externe des clôtures</h3><p class="muted small">Chargement…</p></section>`;
  G.tickets = tickets; G.clotures = clotures;
  vueAncrage(true);
}

// ------------------------------------------------------------------ Horodatage externe des sceaux (v16)
// Après chaque clôture journalière, un sceau fige l'état des tickets, du journal et des clôtures ;
// son empreinte est horodatée par OpenTimestamps (ancrage Bitcoin, gratuit). Preuve vérifiable sur opentimestamps.org.
const ancrerGerant = () => ancrerEnAttente(() => rpc('caisse_sceaux_a_ancrer_gerant'),
  (id, cal, preuve) => rpc('caisse_sceau_preuve_gerant', { p_sceau: id, p_calendrier: cal, p_preuve: preuve }));

async function vueAncrage(ancrerAvant = false) {
  const zone = document.getElementById('ancrage'); if (!zone) return;
  if (ancrerAvant) { try { await ancrerGerant(); } catch {} }
  let sceaux;
  try { sceaux = await rpc('caisse_sceaux_liste', { p_limite: 30 }); }
  catch {
    zone.innerHTML = html`<h3>Horodatage externe des clôtures</h3>
      <p class="muted small">Pas encore installé : exécuter <code>supabase/caisse_v16.sql</code> dans Supabase › SQL Editor.</p>`;
    return;
  }
  G.sceaux = sceaux;
  const attente = sceaux.filter(x => !x.preuves.length).length;
  zone.innerHTML = html`<div class="tete-section"><h3>Horodatage externe des clôtures</h3>
      <span class="muted small">Chaque clôture journalière est scellée puis horodatée par des serveurs publics (OpenTimestamps, ancrage Bitcoin). Personne, pas même le propriétaire de la base, ne peut ensuite réécrire un ticket scellé sans que la vérification le signale.</span></div>
    ${attente ? html`<p class="erreur">${attente} sceau(x) en attente d'horodatage (réessayé automatiquement par la caisse).</p>` : ''}
    <table class="tableau compact"><thead><tr><th>Sceau</th><th>Créé le</th><th>Couvre</th><th>Horodatage</th><th>Preuve</th></tr></thead><tbody>
    ${sceaux.map(x => html`<tr><td>n°${x.numero}</td><td>${dateHeure(x.cree_le)}</td>
      <td>jusqu'au ticket n°${x.ticket_num} · journée du ${dateCourte(x.jour)}</td>
      <td>${x.preuves.length ? `✓ ${x.preuves.length} serveur(s)` : 'en attente'}</td>
      <td>${x.preuves.length ? brut(`<button class="btn" data-a="sceau-preuve" data-id="${esc(x.id)}">Télécharger (.txt + .ots)</button>`) : '—'}</td></tr>`)}</tbody></table>
    ${sceaux.length ? '' : brut('<p class="muted">Pas encore de sceau : le premier sera créé après la première clôture journalière.</p>')}
    <div class="actions gauche"><button class="btn" data-a="ancrer">Horodater maintenant</button></div>
    <p class="muted small">Pour vérifier un sceau sans passer par la caisse : déposer les deux fichiers téléchargés sur <a href="https://opentimestamps.org" target="_blank" rel="noopener">opentimestamps.org</a> (Verify). La confirmation Bitcoin arrive quelques heures après l'horodatage.</p>`;
}

function telechargerSceau(id) {
  const x = G.sceaux?.find(s => s.id === id); if (!x) return;
  const nom = `sceau-${String(x.numero).padStart(5, '0')}-${x.jour}`;
  telecharger(`${nom}.txt`, x.texte, 'text/plain');
  setTimeout(() => telecharger(`${nom}.txt.ots`, fichierOts(x.empreinte, x.preuves.map(p => p.preuve)), 'application/octet-stream'), 400);
}

async function voirTicketGestion(id) {
  const t0 = check(await sb.from('caisse_tickets').select('*').eq('id', id).single());
  const origine = t0.ticket_origine ? G.tickets?.find(x => x.id === t0.ticket_origine)?.numero : null;
  const annule = G.tickets?.some(x => x.ticket_origine === id);
  const t = { ...t0, date: t0.cree_le, serveur: t0.employe_nom, table: t0.table_nom, tva: t0.detail_tva, appareil: t0.appareil_nom, empreinte: t0.signature.slice(0, 8), origine };
  const m = modale(html`<div class="apercu">${brut(versHtml(docTicket(t, G.params)))}</div>
    <p class="muted small">Empreinte : ${t0.hash.slice(0, 16)}… · chaînée au ticket précédent</p>
    <div class="actions">${G.admin && t0.type === 'vente' && !annule ? brut('<button class="btn danger" data-avoir>Annuler par un avoir</button>') : ''}<button class="btn" data-fermer>Fermer</button></div>`, { large: true });
  m.querySelector('[data-avoir]')?.addEventListener('click', async () => {
    const motif = await demander(`Motif de l'annulation du ticket n°${t0.numero} ?`, { obligatoire: true });
    if (!motif) return;
    const mode = t0.reglements[0]?.mode || 'especes';
    if (!(await confirmer(`Créer un avoir de ${eur(-t0.total_ttc)} (remboursement : ${MODES[mode]}) ?`, { ok: 'Créer l\'avoir', danger: true }))) return;
    try { const a = await rpc('caisse_avoir_gerant', { p_ticket: id, p_motif: motif, p_mode: mode }); m.fermer(); toast(`Avoir n°${a.numero} créé`); vueVentes(); }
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

async function exporterCsv() {
  const [debut, fin] = [G.debut, G.fin];
  try {
    const tickets = check(await sb.from('caisse_tickets').select('*').gte('jour', debut).lte('jour', fin).order('numero'));
    const taux = [...new Set(tickets.flatMap(t => t.detail_tva.map(d => Number(d.taux))))].sort((a, b) => a - b);
    const modes = Object.keys(MODES);
    const n = v => nb2(v);
    const entete = ['Numéro', 'Type', 'Journée', 'Date et heure', 'Table', 'Serveur', 'Total TTC', 'Total HT', 'Total TVA',
      ...taux.flatMap(x => [`HT ${x} %`, `TVA ${x} %`]), ...modes.map(m => MODES[m]), 'Rendu', 'Ticket annulé', 'Empreinte'];
    const lignes = tickets.map(t => {
      const tv = Object.fromEntries(t.detail_tva.map(d => [Number(d.taux), d]));
      const rg = {}; t.reglements.forEach(r => { rg[r.mode] = (rg[r.mode] || 0) + Number(r.montant); });
      return [t.numero, t.type, t.jour, dateHeure(t.cree_le), t.table_nom, t.employe_nom, n(t.total_ttc), n(t.total_ht), n(t.total_tva),
        ...taux.flatMap(x => [n(tv[x]?.ht || 0), n(tv[x]?.tva || 0)]), ...modes.map(m => n(rg[m] || 0)), n(t.rendu),
        t.ticket_origine ? tickets.find(o => o.id === t.ticket_origine)?.numero ?? '' : '', t.hash.slice(0, 16)];
    });
    const csv = '﻿' + [entete, ...lignes].map(l => l.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
    telecharger(`ventes-${debut}-au-${fin}.csv`, csv, 'text/csv;charset=utf-8');
  } catch (e) { toast(e.message, 'err'); }
}

async function verifier() {
  toast('Vérification en cours…');
  try {
    const r = await rpc('caisse_verifier');
    let s = null;
    try { s = await rpc('caisse_sceaux_verifier'); } catch { /* v16 pas encore installée */ }
    const erreurs = [...r.erreurs, ...(s?.erreurs || [])];
    const ok = r.ok && (!s || s.ok);
    modale(html`<h2>${ok ? '✅ Intégrité vérifiée' : '⚠️ Anomalies détectées'}</h2>
      <p>${r.tickets} ticket(s), ${r.clotures} clôture(s) et ${r.evenements} événement(s) du journal contrôlés : chaînage, signatures et numérotation continue.</p>
      ${s ? html`<p>${s.sceaux} sceau(x) contrôlé(s) contre les tickets, le journal et les clôtures, dont ${s.ancres} horodaté(s) à l'extérieur.</p>` : ''}
      ${erreurs.length ? html`<ul class="erreurs">${erreurs.map(x => html`<li>${x}</li>`)}</ul>` : ''}
      <div class="actions"><button class="btn primary" data-fermer>OK</button></div>`);
  } catch (e) { toast(e.message, 'err'); }
}

async function archive() {
  try {
    const r = await rpc('caisse_archive', { p_debut: G.debut, p_fin: G.fin });
    telecharger(`archive-fiscale-${G.debut}-au-${G.fin}.json`, JSON.stringify(r, null, 1), 'application/json');
    toast('Archive téléchargée : garde-la 6 ans (disque, cloud).');
  } catch (e) { toast(e.message, 'err'); }
}

// ------------------------------------------------------------------ Journal des événements
async function vueJournal() {
  vue.innerHTML = '<div class="spinner"></div>';
  let j;
  try { j = check(await sb.from('caisse_journal').select('numero,cree_le,code,libelle,employe_nom,appareil_nom').order('numero', { ascending: false }).limit(300)); }
  catch (e) { vue.innerHTML = html`<p class="erreur">${e.message}</p>`; return; }
  vue.innerHTML = html`<section class="bloc"><h2>Journal des événements</h2>
    <p class="muted small">Connexions, annulations, remises et offerts, duplicatas, ouvertures du tiroir, changements de prix, clôtures… Chaque ligne est chaînée et signée.</p>
    <table class="tableau compact"><thead><tr><th>N°</th><th>Date</th><th>Événement</th><th>Qui</th><th>Appareil</th></tr></thead><tbody>
    ${j.map(x => html`<tr class="ev-${x.code}"><td>${x.numero}</td><td>${dateHeure(x.cree_le)}</td><td>${x.libelle}</td><td>${x.employe_nom}</td><td>${x.appareil_nom}</td></tr>`)}</tbody></table></section>`;
}

// ------------------------------------------------------------------ Réglages : établissement, imprimantes, appareils
async function vueReglages() {
  const p = G.params, imp = p.imprimantes || {};
  let fid = null;
  try { fid = (await sb.rpc('caisse_fidelite_etat')).data; } catch {}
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
    <div class="row"><label>SIRET (14 chiffres)<input name="siret" value="${p.siret || ''}" maxlength="14" inputmode="numeric" pattern="[0-9]{14}" ${brut(dis)}></label>
      <label>Code NAF<input name="naf" value="${p.naf || ''}" maxlength="10" placeholder="56.10A" ${brut(dis)}></label>
      <label>N° TVA intracommunautaire<input name="tva_intra" value="${p.tva_intra || ''}" maxlength="13" placeholder="FR12345678901" ${brut(dis)}></label></div>
    <label>Bas de la note<textarea name="pied_ticket" rows="2" maxlength="200" ${brut(dis)}>${p.pied_ticket ?? 'Prix nets, service compris. Merci et à bientôt !'}</textarea></label>
    <div class="row"><label>Fin de la journée comptable<select name="heure_bascule" ${brut(dis)}>${[0, 1, 2, 3, 4, 5, 6, 7, 8].map(h => html`<option value="${h}" ${brut((p.heure_bascule ?? 5) === h ? 'selected' : '')}>${h} h du matin</option>`)}</select></label>
      <label class="check"><input type="checkbox" name="note_auto" ${brut(p.note_auto !== false ? 'checked' : '')} ${brut(dis)}> Imprimer la note d'office à partir de 25 € TTC</label></div>
    <label class="check"><input type="checkbox" name="numeros_places" ${brut(p.numeros_places ? 'checked' : '')} ${brut(dis)}> Numéros de place (« seat numbers ») : chaque article est attribué à une place (P1, P2…), visible en cuisine et pour encaisser place par place</label>
    ${G.admin ? brut('<div class="actions gauche"><button class="btn primary">Enregistrer</button></div>') : ''}
  </form>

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

  ${G.admin ? html`<form class="bloc" id="f-fid"><h2>Liaison Les Fidèles du Bistrot</h2>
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

  <section class="bloc"><h2>À propos</h2><p class="muted small">${CONFIG.logiciel} v${CONFIG.version}. Connecté en tant que ${G.niveau === 'proprietaire' ? 'gérant' : G.niveau}.</p>
    <div class="actions gauche"><a class="btn" href="caisse.html">Ouvrir la caisse</a><button class="btn" data-a="deconnexion">Se déconnecter</button></div></section>`;

  document.getElementById('f-etab').onsubmit = async e => {
    e.preventDefault(); const f = e.target;
    const v = Object.fromEntries(['enseigne', 'raison_sociale', 'forme_capital', 'rcs', 'adresse', 'code_postal_ville', 'telephone', 'siret', 'naf', 'pied_ticket'].map(k => [k, f[k].value.trim()]));
    v.siret = v.siret.replace(/\s/g, ''); v.tva_intra = f.tva_intra.value.replace(/\s/g, '').toUpperCase();
    v.heure_bascule = Number(f.heure_bascule.value); v.note_auto = f.note_auto.checked; v.numeros_places = f.numeros_places.checked; v.updated_at = new Date().toISOString();
    await enregistrerParams(v);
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

// ------------------------------------------------------------------ Événements
vue.addEventListener('click', async e => {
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
  if (a === 'ancrer') { b.disabled = true; toast('Horodatage en cours…'); vueAncrage(true).then(() => toast('Horodatage terminé')); }
  if (a === 'sceau-preuve') telechargerSceau(b.dataset.id);
  if (a === 'cet-appareil') cetAppareil();
  if (a === 'code-appairage') codeAppairage();
  if (a === 'deconnexion') { await sb.auth.signOut(); location.reload(); }
});

vue.addEventListener('submit', async e => {
  if (e.target.id !== 'f-ajout') return;
  e.preventDefault(); const f = e.target;
  const prix = lirePrix(f.prix.value);
  if (prix == null) return toast('Prix invalide', 'err');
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
