/* Suite · noyau : utilitaires, icônes, panneau, toast, onglets. */
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const eur = (n, d = 0) => (+n || 0).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', minimumFractionDigits: d, maximumFractionDigits: d });
  const eur2 = n => eur(n, 2);
  const num = (n, d = 1) => (+n || 0).toLocaleString('fr-FR', { maximumFractionDigits: d });
  const pct = n => (isFinite(n) ? (Math.round(n * 1000) / 10).toLocaleString('fr-FR') + ' %' : '—');
  const pad = n => String(n).padStart(2, '0');
  const ds = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const pd = s => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
  const addD = (s, n) => { const d = pd(s); d.setDate(d.getDate() + n); return ds(d); };
  const monday = s => { const d = pd(s); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return ds(d); };
  const today = () => ds(new Date());
  const JOURS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
  const JL = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
  const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const MC = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  const dd = s => { const d = pd(s); return d.getDate() + ' ' + MC[d.getMonth()]; };
  const dLong = s => { const d = pd(s); return JL[(d.getDay() + 6) % 7] + ' ' + d.getDate() + ' ' + MOIS[d.getMonth()]; };
  const hm = iso => { const d = new Date(iso); return pad(d.getHours()) + 'h' + pad(d.getMinutes()); };
  const tm = s => { const [h, m] = String(s || '0:0').split(':').map(Number); return h * 60 + (m || 0); };
  const dur = (a, b, p) => { if (!a || !b) return 0; let x = tm(b) - tm(a); if (x < 0) x += 1440; return Math.max(0, x - (+p || 0)) / 60; };
  const hf = h => { const m = Math.round((+h || 0) * 60), s = m < 0 ? '−' : ''; const a = Math.abs(m); return s + Math.floor(a / 60) + 'h' + pad(a % 60); };
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
  const COLS = ['#2f5d46', '#2d5f8f', '#b5651d', '#3f7d5a', '#6b4c9a', '#1f7a7a', '#a33b6b', '#5b6470', '#c0392b', '#8a6d1d'];

  // Icônes SVG au trait (stroke 2), jamais d'emoji.
  const P = {
    photo: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
    ia: '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
    ok: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>', plus: '<path d="M12 5v14M5 12h14"/>',
    alerte: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.01"/>', print: '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M7 14h10v7H7z"/>',
    dl: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>', send: '<path d="M4 12l16-8-6 16-2-6z"/>', auto: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 5v6h-6"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>', mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', back: '<path d="M15 5l-7 7 7 7"/>', next: '<path d="M9 5l7 7-7 7"/>',
    therm: '<path d="M10 4a2 2 0 0 1 4 0v10a4 4 0 1 1-4 0z"/><path d="M12 9v7"/>', link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
    star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>', trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
    eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>', qr: '<rect x="4" y="4" width="6" height="6"/><rect x="14" y="4" width="6" height="6"/><rect x="4" y="14" width="6" height="6"/><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2"/>',
  };
  const icon = n => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${P[n] || ''}</svg>`;

  let tt;
  const toast = t => { const el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => el.classList.remove('on'), 2600); };

  // Panneau : par le bas sur téléphone, centré sur ordinateur.
  let retourFocus = null;
  function ouvrir(html, opts = {}) {
    retourFocus = document.activeElement;
    const sh = $('#sheet');
    sh.className = 'sheet' + (opts.wide ? ' wide' : '');
    sh.innerHTML = html;
    $('#ov').hidden = false;
    const f = sh.querySelector('[autofocus]') || sh.querySelector('input,select,textarea,button');
    if (f) f.focus();
    $$('[data-fermer]', sh).forEach(b => b.onclick = fermer);
    return sh;
  }
  function fermer() { $('#ov').hidden = true; $('#sheet').innerHTML = ''; if (retourFocus && retourFocus.focus) retourFocus.focus(); }
  function confirmer(titre, texte, libelle = 'Confirmer', danger = false) {
    return new Promise(res => {
      const sh = ouvrir(`<h2 id="sheet-t">${esc(titre)}</h2><p>${texte}</p>
        <div class="acts"><button class="btn" data-non>Annuler</button><div class="g"><button class="btn ${danger ? 'warn' : 'main'}" data-oui>${esc(libelle)}</button></div></div>`);
      sh.querySelector('[data-non]').onclick = () => { fermer(); res(false); };
      sh.querySelector('[data-oui]').onclick = () => { fermer(); res(true); };
    });
  }

  // Blocs d'interface communs
  const figs = arr => `<div class="figs">${arr.filter(Boolean).map(([l, v, e, c]) => `<div><small>${esc(l)}</small><b class="${c || ''}">${v}</b>${e ? `<em>${e}</em>` : ''}</div>`).join('')}</div>`;
  const seg = (nom, opts, cur) => `<div class="seg" role="group" data-seg="${nom}">${opts.map(([k, l]) => `<button type="button" data-v="${esc(k)}" aria-pressed="${k === cur}">${esc(l)}</button>`).join('')}</div>`;
  const iaBloc = (titre, corps, actions = '') => `<div class="ia"><div class="k">${icon('ia')}${esc(titre)}</div>${corps}${actions ? `<div class="acts" style="margin-top:10px">${actions}</div>` : ''}</div>`;
  const alerte = (titre, items) => items.length ? `<div class="alerts"><b>${esc(titre)}</b><ul>${items.map(i => `<li>${i}</li>`).join('')}</ul></div>` : '';
  const vide = t => `<li class="empty">${esc(t)}</li>`;
  const champ = (lab, name, val = '', o = {}) => `<label for="f-${name}">${esc(lab)}</label>` + (o.select
    ? `<select id="f-${name}" name="${name}"${o.ia ? ' data-ia' : ''}>${o.select.map(x => { const [v, l] = Array.isArray(x) ? x : [x, x]; return `<option value="${esc(v)}"${String(v) === String(val) ? ' selected' : ''}>${esc(l)}</option>`; }).join('')}</select>`
    : o.area ? `<textarea id="f-${name}" name="${name}"${o.ia ? ' data-ia' : ''}>${esc(val)}</textarea>`
      : `<input id="f-${name}" name="${name}" type="${o.type || 'text'}" value="${esc(val)}"${o.step ? ` step="${o.step}"` : ''}${o.ia ? ' data-ia' : ''}${o.req ? ' required' : ''}${o.ph ? ` placeholder="${esc(o.ph)}"` : ''}${o.inputmode ? ` inputmode="${o.inputmode}"` : ''}>`);
  const lireForm = el => { const o = {}; $$('input[name],select[name],textarea[name]', el).forEach(i => { o[i.name] = i.type === 'checkbox' ? i.checked : i.type === 'number' ? (i.value === '' ? null : +i.value) : i.value; }); return o; };
  // Un champ rempli par l'IA perd son bleu dès que l'humain le touche.
  document.addEventListener('input', e => { if (e.target.hasAttribute && e.target.hasAttribute('data-ia')) e.target.removeAttribute('data-ia'); });
  const telecharger = (nom, contenu, type = 'text/plain') => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([contenu], { type })); a.download = nom; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); };

  // ---------------------------------------------------------------- modules et onglets
  const ORDRE = ['accueil', 'caisse', 'planning', 'factures', 'stock', 'commandes', 'cave', 'hygiene', 'reservations', 'carte', 'devis', 'fideles', 'macom', 'avis', 'compta', 'reglages'];
  const LIB = { accueil: 'Accueil', caisse: 'Caisse', planning: 'Planning', factures: 'Factures', stock: 'Stock', commandes: 'Commandes', cave: 'Cave', hygiene: 'Hygiène', reservations: 'Réservations', carte: 'La Carte', devis: 'Devis', fideles: 'Les Fidèles', macom: "Ma Com'", avis: 'Avis', compta: 'Compta', reglages: 'Réglages' };
  const TOUJOURS = ['accueil', 'reglages'];
  const mods = {};
  let courant = 'accueil';
  const etatMod = {}; // état d'écran par module (sous-onglet, semaine…)

  function module(def) { mods[def.id] = def; etatMod[def.id] = Object.assign({}, def.etat || {}); }
  const actif = id => TOUJOURS.includes(id) || Suite.db.moduleActif(id);
  function onglets() {
    const nav = $('#onglets');
    nav.innerHTML = ORDRE.filter(actif).map(id => `<button role="tab" id="t-${id}" aria-selected="${id === courant}" data-mod="${id}">${esc(LIB[id])}</button>`).join('');
    nav.onclick = e => { const b = e.target.closest('[data-mod]'); if (b) aller(b.dataset.mod); };
    const sel = nav.querySelector('[aria-selected=true]'); if (sel && sel.scrollIntoView) sel.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function aller(id, opts = {}) {
    if (!mods[id] || !actif(id)) id = 'accueil';
    courant = id;
    if (opts.vue) etatMod[id].vue = opts.vue;
    if (location.hash !== '#/' + id) history.replaceState(null, '', '#/' + id);
    onglets();
    rendre();
    if (!opts.garderScroll) window.scrollTo(0, 0);
  }
  function rendre() {
    const m = mods[courant], el = $('#contenu');
    $('#titre').textContent = LIB[courant];
    $('#sous-titre').textContent = (typeof m.sous === 'function' ? m.sous() : m.sous) || '';
    document.title = LIB[courant] + ' · ' + Suite.db.etab().nom;
    const ex = Suite.db.aDesExemples() ? `<div class="exemple"><span>Copie de travail du Bistrot · les lignes marquées « exemple » sont des données d'exemple.</span><span>${Suite.db.pilote === 'local' ? 'Enregistré dans ce navigateur' : 'Projet Supabase de test'}</span></div>` : '';
    el.innerHTML = ex + '<div id="vue"></div>';
    try { m.rendre($('#vue'), etatMod[courant]); }
    catch (err) { console.error(err); $('#vue').innerHTML = `<div class="alerts"><b>Erreur d'affichage</b><p>${esc(err.message)}</p></div>`; }
    // segments génériques : data-seg="vue" pilote etat.vue
    $$('[data-seg]', el).forEach(g => g.onclick = g.onclick || (e => { const b = e.target.closest('[data-v]'); if (!b) return; etatMod[courant][g.dataset.seg] = b.dataset.v; rendre(); }));
  }
  const rafraichir = () => { onglets(); rendre(); };

  function remplirEtabs() {
    const s = $('#etab'), db = Suite.db;
    s.innerHTML = db.etabs().map(e => `<option value="${e.id}"${e.id === db.etabId ? ' selected' : ''}>${esc(e.nom)}</option>`).join('');
    s.onchange = () => { db.choisirEtab(s.value); aller(courant); toast('Établissement : ' + db.etab().nom); };
  }

  async function demarrer() {
    // Aucun formulaire ne doit recharger la page (Entrée dans un champ) : tout est géré en JS.
    document.addEventListener('submit', e => e.preventDefault());
    $('#btn-photo').innerHTML = icon('photo') + '<span>Ajouter par photo</span>';
    $('#btn-photo').onclick = () => Suite.ia.choisirPhoto();
    $('#ov').addEventListener('click', e => { if (e.target.id === 'ov') fermer(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#ov').hidden) fermer(); });
    $('#contenu').innerHTML = '<p class="ex">Chargement…</p>';
    await Suite.db.init();
    remplirEtabs();
    aller((location.hash || '').replace('#/', '') || 'accueil');
    window.addEventListener('hashchange', () => { const id = location.hash.replace('#/', ''); if (id !== courant) aller(id); });
    if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  window.Suite = {
    $, $$, esc, eur, eur2, num, pct, pad, ds, pd, addD, monday, today, JOURS, JL, MOIS, MC, dd, dLong, hm, tm, dur, hf, uid, COLS,
    icon, toast, ouvrir, fermer, confirmer, figs, seg, iaBloc, alerte, vide, champ, lireForm, telecharger,
    ORDRE, LIB, module, aller, rendre, rafraichir, remplirEtabs, demarrer, etatMod, mods,
    get courant() { return courant; },
  };
})();
