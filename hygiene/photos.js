// Photos des produits reçus : prise obligatoire à la réception, puis galerie à filtrer et à trier (traçabilité).
import { sb, traduire, esc, toast, modale } from '../js/outils.js';
import { adresses, remplirPhotos } from './fichiers.js';
export const FAMILLES = { poisson: ['Poisson, fruits de mer', '2 °C'], hachee: ['Viande hachée', '2 °C'], abats: ['Abats', '3 °C'], plat: ['Plat préparé', '3 °C'], viande: ['Viande, volaille', '4 °C'], cremerie: ['Crème, lait, très fragile', '4 °C'], autre_frais: ['Autre produit frais', '8 °C'], congele: ['Surgelé', '−18 °C'] };
const PARIS = { timeZone: 'Europe/Paris' }, dateFr = d => d ? new Date(String(d).length === 10 ? d + 'T12:00:00' : d).toLocaleDateString('fr-FR', { ...PARIS, day: '2-digit', month: '2-digit', year: 'numeric' }) : '—', heure = d => new Date(d).toLocaleTimeString('fr-FR', { ...PARIS, hour: '2-digit', minute: '2-digit' }), num = n => String(Number(n)).replace('.', ',');
const auj = () => new Intl.DateTimeFormat('fr-CA', PARIS).format(new Date());

// ---- Prise de photo (jusqu'à 6), gardée tant que la réception n'est pas enregistrée
let prises = [];
export const photosPrises = () => prises.map(p => p.f);
export const oublierPhotos = () => { prises.forEach(p => URL.revokeObjectURL(p.u)); prises = []; };
export function zonePhotos(z) {
  const dessin = () => { z.innerHTML = `<div class="ph-prises">${prises.map((p, i) => `<span class="ph-mini"><img src="${p.u}" alt="Photo ${i + 1}"><button type="button" data-ote="${i}" aria-label="Retirer la photo ${i + 1}">✕</button></span>`).join('')}${prises.length < 6 ? `<label class="ph-prendre${prises.length ? ' petite' : ''}"><b>${prises.length ? '＋ Autre photo' : 'Prendre la photo'}</b>${prises.length ? '' : '<small>Obligatoire : le produit, avec l\'étiquette bien lisible (lot et date)</small>'}<input type="file" accept="image/*" capture="environment" hidden></label>` : ''}</div>`;
    z.querySelector('input')?.addEventListener('change', e => { const f = e.target.files[0]; if (!f) return; if (!f.type.startsWith('image/')) return toast('Choisis une photo.', 'err'); prises.push({ f, u: URL.createObjectURL(f) }); z.classList.remove('manque'); dessin(); }); z.querySelectorAll('[data-ote]').forEach(b => b.onclick = () => { URL.revokeObjectURL(prises[b.dataset.ote].u); prises.splice(Number(b.dataset.ote), 1); dessin(); }); };
  dessin();
}

// ---- Galerie
const F0 = { q: '', periode: '30', du: '', au: '', famille: '', fournisseur: '', etat: '', tri: 'recent' }; let F = { ...F0 }, PAR = 48;
export function vuePhotos(el, { D, actions }) {
  if (!D.v5) { el.innerHTML = '<h2>Photos</h2><p class="muted">Cette partie arrive : la mise à jour de la base (hygiene_v5.sql) n\'est pas encore installée.</p>'; return; }
  const fournisseurs = [...new Set(D.lots.map(l => l.fournisseur).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr')); let lus = [], tour = 0;
  const opt = (l, v) => l.map(([k, n]) => `<option value="${esc(k)}" ${v === k ? 'selected' : ''}>${esc(n)}</option>`).join('');
  el.innerHTML = `<div class="titre-ligne"><h2>Photos des produits reçus</h2><button class="btn primary" data-aller="reception">＋ Réception</button></div>
    <form class="ph-filtres"><input type="search" name="q" placeholder="Produit, n° de lot, fournisseur" aria-label="Chercher" value="${esc(F.q)}">
      <label>Reçu<select name="periode">${opt([['1', 'Aujourd\'hui'], ['7', '7 derniers jours'], ['30', '30 derniers jours'], ['90', '3 derniers mois'], ['', 'Depuis le début'], ['dates', 'Entre deux dates…']], F.periode)}</select></label>
      <label data-dates>Du<input type="date" name="du" value="${F.du}" max="${auj()}"></label><label data-dates>Au<input type="date" name="au" value="${F.au}" max="${auj()}"></label>
      <label>Type<select name="famille">${opt([['', 'Tous'], ...Object.entries(FAMILLES).map(([k, v]) => [k, v[0]]), ['-', 'Épicerie, boisson, autre']], F.famille)}</select></label>
      <label>Fournisseur<select name="fournisseur">${opt([['', 'Tous'], ...fournisseurs.map(f => [f, f])], F.fournisseur)}</select></label>
      <label>État<select name="etat">${opt([['', 'Tous'], ['ok', 'Conformes'], ['ko', 'Non conformes'], ['bientot', 'Date dans les 3 jours'], ['passe', 'Date dépassée']], F.etat)}</select></label>
      <label>Trier par<select name="tri">${opt([['recent', 'Plus récent'], ['ancien', 'Plus ancien'], ['dlc', 'Date limite la plus proche'], ['produit', 'Produit, de A à Z'], ['fournisseur', 'Fournisseur, de A à Z']], F.tri)}</select></label></form>
    <p class="ph-compte"><span data-compte role="status"></span> <button type="button" class="lien" data-raz>Tout effacer</button></p><div class="ph-grille" data-grille></div><div class="actions centre-a"><button class="btn" data-plus hidden>Voir la suite</button></div>`;
  const f = el.querySelector('form'), g = el.querySelector('[data-grille]'), compte = el.querySelector('[data-compte]'), plus = el.querySelector('[data-plus]');
  const requete = de => {
    let r = sb.from('hyg_lots').select('*', { count: 'exact' }).neq('photos', '{}'); const jour = n => new Date(new Date(auj() + 'T00:00:00').getTime() - n * 864e5).toISOString();
    if (F.periode === 'dates') { if (F.du) r = r.gte('recu_le', new Date(F.du + 'T00:00:00').toISOString()); if (F.au) r = r.lte('recu_le', new Date(F.au + 'T23:59:59').toISOString()); } else if (F.periode) r = r.gte('recu_le', jour(Number(F.periode) - 1));
    const q = F.q.replace(/[,()*%_"\\]/g, ' ').trim(); if (q) r = r.or(['produit', 'numero_lot', 'fournisseur'].map(c => `${c}.ilike."%${q}%"`).join(','));
    if (F.famille) r = r.eq('famille', F.famille === '-' ? '' : F.famille); if (F.fournisseur) r = r.eq('fournisseur', F.fournisseur); if (F.etat === 'ok') r = r.eq('conforme', true); if (F.etat === 'ko') r = r.eq('conforme', false);
    const d3 = new Date(auj() + 'T12:00:00'); d3.setDate(d3.getDate() + 3); if (F.etat === 'bientot') r = r.gte('dlc', auj()).lte('dlc', new Intl.DateTimeFormat('fr-CA', PARIS).format(d3)); if (F.etat === 'passe') r = r.lt('dlc', auj());
    if (F.tri === 'dlc') r = r.order('dlc', { ascending: true, nullsFirst: false }); if (F.tri === 'produit') r = r.order('produit'); if (F.tri === 'fournisseur') r = r.order('fournisseur').order('produit'); return r.order('recu_le', { ascending: F.tri === 'ancien' }).order('id').range(de, de + PAR - 1);
  };
  const tuile = l => { const passe = l.dlc && l.dlc < auj(); return `<button type="button" class="ph-tuile${l.conforme ? '' : ' ko'}" data-lot="${l.id}"><span class="ph-img"><img data-chemin="${esc(l.photos[0])}" alt="${esc(l.produit)}" loading="lazy">${l.photos.length > 1 ? `<i>${l.photos.length} photos</i>` : ''}${l.conforme ? '' : '<i class="nc">Non conforme</i>'}</span><b>${esc(l.produit)}</b><small>${dateFr(l.recu_le)}${l.fournisseur ? ' · ' + esc(l.fournisseur) : ''}</small><small class="${passe ? 'ko' : ''}">${l.dlc ? (passe ? 'Dépassé le ' : 'Jusqu\'au ') + dateFr(l.dlc) : 'Sans date'}${l.numero_lot ? ' · lot ' + esc(l.numero_lot) : ''}</small></button>`; };
  async function charger(suite = false) {
    const t = ++tour; el.querySelectorAll('[data-dates]').forEach(x => { x.hidden = F.periode !== 'dates'; }); el.querySelector('[data-raz]').hidden = JSON.stringify(F) === JSON.stringify(F0); if (!suite) { lus = []; g.classList.add('attend'); } plus.disabled = true;
    const { data, count, error } = await requete(lus.length); if (t !== tour || !g.isConnected) return; g.classList.remove('attend'); plus.disabled = false; if (error) { compte.textContent = 'Les photos n\'ont pas pu être chargées. ' + traduire(error.message); return; }
    lus = [...lus, ...data]; compte.textContent = `${count} produit${count > 1 ? 's' : ''}`; if (!suite) g.innerHTML = ''; g.insertAdjacentHTML('beforeend', data.map(tuile).join('')); if (!lus.length) g.innerHTML = '<p class="vide">Aucune photo avec ces filtres.</p>'; plus.hidden = lus.length >= count; remplirPhotos(g).catch(() => {});
  }
  f.onsubmit = e => e.preventDefault(); f.addEventListener('input', e => { F[e.target.name] = e.target.value; clearTimeout(f._t); f._t = setTimeout(charger, e.target.name === 'q' ? 350 : 0); });
  el.querySelector('[data-raz]').onclick = () => { F = { ...F0 }; for (const [k, v] of Object.entries(F)) f[k].value = v; charger(); }; plus.onclick = () => charger(true);
  g.onclick = e => { const b = e.target.closest('[data-lot]'); if (b) voirLot(lus.find(l => l.id === b.dataset.lot), actions); }; charger();
}
export async function voirLot(l, actions) {
  let i = 0; const ligne = (n, v) => v ? `<div><dt>${n}</dt><dd>${v}</dd></div>` : '', m = modale(`<h2>${esc(l.produit)}</h2><div class="ph-grand"><img alt="${esc(l.produit)}"></div><div class="ph-prises" data-minis></div>
    <dl class="ph-infos">${ligne('Reçu', `${dateFr(l.recu_le)} à ${heure(l.recu_le)}${l.par_nom ? ', par ' + esc(l.par_nom) : ''}`)}${ligne('Fournisseur', esc(l.fournisseur))}${ligne('N° de lot', esc(l.numero_lot))}${ligne('Date limite', l.dlc ? dateFr(l.dlc) : '')}${ligne('Type', FAMILLES[l.famille]?.[0])}${ligne('Température', l.temperature != null ? num(l.temperature) + ' °C' : '')}${ligne('État', l.conforme ? 'Conforme' : '<b class="ko">Non conforme</b>')}${ligne('Remarque', esc(l.remarque))}</dl>
    <div class="actions"><button class="btn" data-fermer>Fermer</button><a class="btn" data-ouvrir target="_blank" rel="noopener">Photo en grand</a><button class="btn danger" data-r>Rappel de lot</button><button class="btn primary" data-e>Étiquette</button></div>`, { large: true });
  m.querySelector('[data-r]').onclick = () => { m.fermer(); actions.rappel(l); }; m.querySelector('[data-e]').onclick = () => { m.fermer(); actions.etiquette(l); };
  const u = await adresses(l.photos).catch(() => () => ''), im = m.querySelector('.ph-grand img'), minis = m.querySelector('[data-minis]'), voir = k => { i = k; const x = u(l.photos[i]); if (x) { im.src = x; m.querySelector('[data-ouvrir]').href = x; } else m.querySelector('.ph-grand').classList.add('absente'); minis.querySelectorAll('button').forEach((b, j) => b.classList.toggle('actif', j === i)); };
  if (l.photos.length > 1) { minis.innerHTML = l.photos.map((p, k) => `<button type="button" class="ph-mini" data-k="${k}" aria-label="Photo ${k + 1}"><img src="${u(p)}" alt=""></button>`).join(''); minis.onclick = e => { const b = e.target.closest('[data-k]'); if (b) voir(Number(b.dataset.k)); }; } voir(0);
}
