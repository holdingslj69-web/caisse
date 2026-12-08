// Brigade : connexion avec le compte de la caisse (et de Schedule), puis services de l'appli branchés sur Supabase.
// Les données de Brigade sont des documents (table brigade_docs, voir supabase/brigade_v1.sql), propres à l'établissement.
import { CONFIG } from '../js/config.js';
import { sb, rpc, traduire } from '../js/outils.js';
import { brancherMenuApplis } from '../js/applis.js';
brancherMenuApplis('#bg-logo', 'brigade');

const $ = s => document.querySelector(s);
const voile = $('#bg-login');

// ------------------------------------------------------------------ Connexion (même logique que l'espace gérant)
async function connexion(identifiant, motdepasse) {
  const id = identifiant.trim();
  if (id.includes('@')) {
    const { error } = await sb.auth.signInWithPassword({ email: id, password: motdepasse });
    if (error) throw new Error(traduire(error.message));
    return;
  }
  const r = await fetch(`${CONFIG.supabaseUrl}/functions/v1/compte-salarie`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey },
    body: JSON.stringify({ action: 'connexion', login: id.toLowerCase(), password: motdepasse }),
  }).catch(() => { throw new Error('Pas de connexion internet.'); });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erreur || 'Identifiant ou mot de passe incorrect.');
  const { error } = await sb.auth.setSession(j.session);
  if (error) throw new Error(traduire(error.message));
}

$('#bg-form').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, err = $('#bg-erreur');
  err.textContent = ''; f.querySelector('button').disabled = true;
  try { await connexion(f.identifiant.value, f.password.value); await demarrer(); }
  catch (ex) { err.textContent = ex.message; }
  finally { f.querySelector('button').disabled = false; }
});
$('#bg-sortir').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });

async function demarrer() {
  const s = (await sb.auth.getSession()).data.session;
  if (!s) { voile.hidden = false; return; }
  let moi;
  try { moi = await rpc('brigade_moi'); }
  catch (e) {
    voile.hidden = false;
    $('#bg-erreur').textContent = /brigade_moi/.test(e.message)
      ? 'Brigade n\'est pas encore installée dans la base : exécuter supabase/brigade_v1.sql dans Supabase.'
      : 'Brigade est réservée au gérant et aux responsables.';
    $('#bg-sortir').hidden = false;
    return;
  }
  voile.hidden = true;
  $('#bg-qui').textContent = moi.nom;
  const sv = services(moi);
  window.__brigadeBrancher(sv);
  relierCaisse(moi, sv.db);
}

// ------------------------------------------------------------------ Lien avec la caisse du Bistrot
// 1. Les ventes de la caisse remplissent Brigade (CA HT par taux, couverts, ventes par produit), sans import de fichier.
// 2. Une livraison pointée dans Brigade entre en stock dans la caisse (voir supabase/brigade_v2.sql).
function avis(texte, type = 'ok') {
  let el = document.getElementById('bg-avis');
  if (!el) { el = Object.assign(document.createElement('div'), { id: 'bg-avis', role: 'status' }); document.body.appendChild(el); }
  el.className = 'bg-avis ' + type; el.innerHTML = texte; el.hidden = false;
  clearTimeout(el._t); el._t = setTimeout(() => { el.hidden = true; }, 9000);
  el.onclick = () => { el.hidden = true; };
}
const echap = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const isoJ = d => d.toISOString().slice(0, 10);

function relierCaisse(moi, db) {
  const PP = 'data/users/' + moi.etablissement + '/inventaire';
  let derniere = 0;
  async function syncVentes() {
    if (Date.now() - derniere < 5 * 60000) return;
    derniere = Date.now();
    const fin = new Date(), debut = new Date(fin.getFullYear() - 1, fin.getMonth(), 1);
    let r;
    try { r = await rpc('brigade_ventes_caisse', { p_debut: isoJ(debut), p_fin: isoJ(fin) }); }
    catch (e) { console.warn('Ventes de la caisse :', e.message); return; }
    const deja = Object.fromEntries((await db.collection(PP + '/ventes').get()).docs.map(d => [d.id, d.data()]));
    const dejaP = Object.fromEntries((await db.collection(PP + '/ventesProd').get()).docs.map(d => [d.id, d.data()]));
    let n = 0;
    for (const j of r.jours || []) {
      const doc = { per: 'jour', d: j.d, ht55: +j.ht55 || 0, ht10: +j.ht10 || 0, ht20: +j.ht20 || 0, couverts: +j.couverts || 0, src: 'Caisse du Bistrot' };
      const v = deja['j' + j.d];
      if (v && v.src === doc.src && v.ht55 === doc.ht55 && v.ht10 === doc.ht10 && v.ht20 === doc.ht20 && v.couverts === doc.couverts) continue;
      await db.doc(PP + '/ventes/j' + j.d).set({ ...doc, at: Date.now() }); n++;
    }
    for (const m of r.produits || []) {
      const items = (m.items || []).slice(0, 400).map(i => ({ p: i.p, c: i.c || '', q: +i.q || 0, ht: +i.ht || 0 }));
      const v = dejaP['m' + m.m];
      if (v && v.src === 'Caisse du Bistrot' && JSON.stringify(v.items) === JSON.stringify(items)) continue;
      await db.doc(PP + '/ventesProd/m' + m.m).set({ m: m.m, items, src: 'Caisse du Bistrot', at: Date.now() }); n++;
    }
    if (n) console.info(`Brigade : ${n} journée(s) ou mois mis à jour depuis la caisse`);
  }

  async function entreeStock(f) {
    if (!f?.id) return;
    const lignes = [...(f.livraison?.lignes || []).map(l => ({ p: l.p, qte: Number(l.recu) || 0, u: l.u })),
      ...(f.livraison?.extra || []).map(l => ({ p: l.p, qte: Number(l.qte) || 0, u: l.u }))].filter(l => l.qte > 0);
    if (!lignes.length) return;
    const libelle = `Livraison ${f.fn || ''}${f.num ? ' n° ' + f.num : ''}`.trim();
    try {
      const r = await rpc('brigade_entree_stock', { p_facture: f.id, p_libelle: libelle, p_lignes: lignes });
      if (r.deja) return avis('Cette livraison était déjà entrée dans le stock de la caisse.', 'info');
      const e = r.entrees || [], ig = r.ignores || [];
      avis(`<b>Stock de la caisse</b> : ${e.length ? e.map(x => `${echap(x.stock)} +${Number(x.qte).toLocaleString('fr-FR')} ${echap(x.unite)}`).join(', ') : 'aucun produit relié'}.`
        + (ig.length ? `<br><small>Pas entré : ${ig.map(x => `${echap(x.p)} (${echap(x.raison)})`).join(', ')}. Pour les relier : dans la caisse, Stock › produit › « Nom sur les factures Brigade ».</small>` : ''),
        e.length ? 'ok' : 'info');
    } catch (err) { avis('Stock de la caisse non mis à jour : ' + echap(err.message), 'bad'); }
  }

  window.brigadeCaisse = { entreeStock, syncVentes };
  syncVentes();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncVentes(); });
}

// ------------------------------------------------------------------ Services demandés par l'appli
function services(moi) {
  const etab = moi.etablissement;
  const db = base(etab);
  const user = {
    id: async () => etab,                       // un seul espace par établissement, partagé par le gérant et les responsables
    isOwner: async () => moi.niveau === 'proprietaire',
    me: async () => ({ name: moi.nom }),
    profiles: async ids => Object.fromEntries(ids.map(id => [id, { name: id === etab ? moi.nom : '' }])),
  };
  const downloads = {
    async save({ filename, data, mimeType }) {
      const blob = data instanceof Blob ? data : new Blob([data], { type: mimeType || 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement('a'), { href: url, download: filename });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    },
  };
  // Lecture de factures et assistant (« sample ») et dictée : pas encore branchés hors de Claude ; l'appli passe en saisie manuelle.
  const table = { user, db, downloads, sample: null, dictation: null };
  return { db, use: nom => (nom in table ? table[nom] : null) };
}

// ------------------------------------------------------------------ Base de documents (collections / documents) sur Supabase
function base(etab) {
  const ecoutes = new Set();
  const copie = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const segments = p => String(p).split('/').filter(Boolean);
  const nouvelId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const verifier = ({ data, error }) => { if (error) throw new Error(traduire(error.message)); return data; };

  const instantane = (id, ligne) => ({
    id, exists: !!ligne, metadata: { fromCache: false },
    data: () => (ligne ? copie(ligne.data) : undefined),
  });
  const instantaneListe = lignes => {
    const docs = lignes.map(l => instantane(l.id, l));
    return { docs, size: docs.length, empty: !docs.length, metadata: { fromCache: false }, forEach: f => docs.forEach(f) };
  };

  async function lireDoc(col, id) {
    return verifier(await sb.from('brigade_docs').select('id,data,maj_le').eq('owner_id', etab).eq('col', col).eq('id', id).maybeSingle());
  }
  async function lireCol(col) {
    return verifier(await sb.from('brigade_docs').select('id,data,maj_le').eq('owner_id', etab).eq('col', col).order('id'));
  }

  // Écoutes : relues après chaque écriture de cet appareil, et toutes les 20 s (page visible) pour les autres appareils
  async function rafraichir(e) {
    try {
      if (e.id != null) {
        const l = await lireDoc(e.col, e.id);
        const sig = l ? l.maj_le : '';
        if (e.sig !== sig) { e.sig = sig; e.cb(instantane(e.id, l)); }
      } else {
        const l = await lireCol(e.col);
        const sig = l.map(x => x.id + '@' + x.maj_le).join('|');
        if (e.sig !== sig) { e.sig = sig; e.cb(instantaneListe(l)); }
      }
    } catch (err) { if (e.sig === undefined) e.err?.(err); else console.warn(err); }
  }
  function ecouter(col, id, cb, err) {
    const e = { col, id, cb, err, sig: undefined };
    ecoutes.add(e); rafraichir(e);
    return () => ecoutes.delete(e);
  }
  const touche = col => ecoutes.forEach(e => { if (e.col === col) rafraichir(e); });
  setInterval(() => { if (!document.hidden) ecoutes.forEach(rafraichir); }, 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) ecoutes.forEach(rafraichir); });

  function doc(col, id) {
    return {
      id,
      path: col + '/' + id,
      collection: sous => collection(col + '/' + id + '/' + sous),
      async get() { return instantane(id, await lireDoc(col, id)); },
      async set(data) {
        verifier(await sb.from('brigade_docs').upsert({ owner_id: etab, col, id, data: copie(data) ?? {}, maj_le: new Date().toISOString() },
          { onConflict: 'owner_id,col,id' }));
        touche(col);
      },
      async update(patch) {
        await rpc('brigade_doc_maj', { p_col: col, p_id: id, p_patch: copie(patch) });
        touche(col);
      },
      async delete() {
        verifier(await sb.from('brigade_docs').delete().eq('owner_id', etab).eq('col', col).eq('id', id));
        touche(col);
      },
      onSnapshot: (cb, err) => ecouter(col, id, cb, err),
    };
  }
  function collection(chemin) {
    const col = segments(chemin).join('/');
    return {
      id: segments(chemin).pop(),
      path: col,
      doc: id => doc(col, id == null ? nouvelId() : String(id)),
      async add(data) { const d = doc(col, nouvelId()); await d.set(data); return d; },
      async get() { return instantaneListe(await lireCol(col)); },
      onSnapshot: (cb, err) => ecouter(col, null, cb, err),
    };
  }
  return {
    collection,
    doc(chemin) { const s = segments(chemin); return doc(s.slice(0, -1).join('/'), s[s.length - 1]); },
  };
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('../sw.js', { scope: '../' }).catch(() => {});
demarrer().catch(e => { voile.hidden = false; $('#bg-erreur').textContent = traduire(e.message); });
