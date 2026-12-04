// Espace gérant de la caisse : carte, tables, ventes et clôtures, journal, réglages et appareils.
// Même compte que Schedule (e-mail du gérant, ou identifiant d'un administrateur / manager).
import { CONFIG } from './config.js';
import { sb, rpc, traduire, eur, nb2, arrondi, dateHeure, dateCourte, isoJour, esc, html, brut, toast, modale, confirmer, demander,
  telecharger, MODES, TVA, DESTINATIONS, enregistrerSW } from './outils.js';
import { imprimer, docTicket, docRapport, versHtml } from './impression.js';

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
  afficher();
}

async function charger() {
  const [cats, arts, tables, params] = await Promise.all([
    sb.from('caisse_categories').select('*').order('ordre').order('nom').then(check),
    sb.from('caisse_articles').select('*').order('ordre').order('nom').then(check),
    sb.from('caisse_tables').select('*').order('salle').order('ordre').order('nom').then(check),
    sb.from('caisse_parametres').select('*').maybeSingle().then(check),
  ]);
  Object.assign(G, { cats, arts, tables, params: params || {} });
  if (!G.catSel || !cats.some(c => c.id === G.catSel)) G.catSel = cats[0]?.id || null;
  document.getElementById('etab').textContent = G.params.enseigne || 'Le Bistrot';
}

// ------------------------------------------------------------------ Navigation
const ONGLETS = [['carte', 'Carte', '🍽'], ['tables', 'Tables', '🪑'], ['ventes', 'Ventes', '📊'], ['journal', 'Journal', '🗒'], ['reglages', 'Réglages', '⚙️']];
function afficher() {
  document.getElementById('tabs').innerHTML = ONGLETS.map(([k, l, i]) => `<button class="${k === G.onglet ? 'actif' : ''}" data-onglet="${k}"><span>${i}</span>${l}</button>`).join('');
  ({ carte: vueCarte, tables: vueTables, ventes: vueVentes, journal: vueJournal, reglages: vueReglages })[G.onglet]();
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
        <i></i><span>${c.nom}</span><small>${G.arts.filter(a => a.categorie_id === c.id && a.actif).length}</small></button>`)}
      ${orphelins ? html`<button class="cat-g ${!G.catSel ? 'actif' : ''}" data-cat=""><i></i><span>Sans catégorie</span></button>` : ''}
      ${G.admin ? brut('<button class="btn ghost" data-a="nouvelle-cat">＋ Catégorie</button>') : ''}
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
        <select name="destination" title="Imprimé en">${Object.entries(DESTINATIONS).map(([k, v]) => html`<option value="${k}" ${brut(k === derniereDest() ? 'selected' : '')}>${v}</option>`)}</select>
        <button class="btn primary">Ajouter</button>
      </form>` : ''}
      <table class="tableau articles">
        <thead><tr><th>Article</th><th>Prix TTC</th><th>TVA</th><th>Envoi</th><th>En vente</th><th></th></tr></thead>
        <tbody>${arts.map(a => html`<tr class="${a.actif ? '' : 'archive'}" data-art="${a.id}">
          <td><input data-champ="nom" value="${a.nom}" maxlength="40" ${brut(G.admin ? '' : 'disabled')}></td>
          <td><input data-champ="prix" value="${nb2(a.prix)}" inputmode="decimal" class="prix" ${brut(G.admin ? '' : 'disabled')}></td>
          <td><select data-champ="tva" ${brut(G.admin ? '' : 'disabled')}>${TVA.map(t => html`<option value="${t}" ${brut(Number(a.tva) === t ? 'selected' : '')}>${String(t).replace('.', ',')} %</option>`)}</select></td>
          <td><select data-champ="destination" ${brut(G.admin ? '' : 'disabled')}>${Object.entries(DESTINATIONS).map(([k, v]) => html`<option value="${k}" ${brut(a.destination === k ? 'selected' : '')}>${v}</option>`)}</select></td>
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
  const trt = e.target.closest('[data-tab]');
  if (trt && e.target.dataset.champ) majTable(trt.dataset.tab, e.target.dataset.champ, e.target.type === 'checkbox' ? e.target.checked : e.target.value);
});

async function editerCategorie(c) {
  const m = modale(html`<form><h2>${c ? 'Modifier la catégorie' : 'Nouvelle catégorie'}</h2>
    <label>Nom<input name="nom" value="${c?.nom || ''}" maxlength="30" required placeholder="ex. Entrées, Vins, Softs"></label>
    <label>Couleur<input name="couleur" type="color" value="${c?.couleur || '#2f6f4f'}"></label>
    ${c ? html`<label class="check"><input type="checkbox" name="actif" ${brut(c.actif ? 'checked' : '')}> Visible sur la caisse</label>` : ''}
    <div class="actions"><button type="button" class="btn" data-fermer>Annuler</button><button class="btn primary">Enregistrer</button></div></form>`);
  m.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const f = e.target;
    const v = { nom: f.nom.value.trim(), couleur: f.couleur.value };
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
    <label>Référence Brigade (facultatif)<input name="ref" value="${a.ref_externe || ''}" maxlength="60"></label>
    <div class="actions"><button type="button" class="btn" data-dupliquer>Dupliquer</button><button type="button" class="btn" data-fermer>Annuler</button><button class="btn primary">Enregistrer</button></div></form>`);
  m.querySelector('form').onsubmit = async e => {
    e.preventDefault(); const f = e.target;
    try {
      check(await sb.from('caisse_articles').update({ categorie_id: f.cat.value || null, couleur: f.sansCouleur.checked ? null : f.couleur.value, ref_externe: f.ref.value.trim() || null }).eq('id', a.id));
      m.fermer(); await charger(); vueCarte();
    } catch (ex) { toast(ex.message, 'err'); }
  };
  m.querySelector('[data-dupliquer]').onclick = async () => {
    try {
      check(await sb.from('caisse_articles').insert({ categorie_id: a.categorie_id, nom: (a.nom + ' (copie)').slice(0, 40), prix: a.prix, tva: a.tva, destination: a.destination, couleur: a.couleur, ordre: a.ordre + 1 }));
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

// ------------------------------------------------------------------ Tables
function vueTables() {
  vue.innerHTML = html`${brut(lectureSeule())}<section class="bloc">
    <div class="tete-section"><h2>Tables</h2>${G.admin ? brut('<button class="btn primary" data-a="creer-tables">＋ Créer des tables</button>') : ''}</div>
    <table class="tableau"><thead><tr><th>Salle</th><th>Table</th><th>Places</th><th>Active</th></tr></thead>
    <tbody>${G.tables.map(t => html`<tr data-tab="${t.id}" class="${t.actif ? '' : 'archive'}">
      <td><input data-champ="salle" value="${t.salle}" maxlength="20" ${brut(G.admin ? '' : 'disabled')}></td>
      <td><input data-champ="nom" value="${t.nom}" maxlength="12" ${brut(G.admin ? '' : 'disabled')}></td>
      <td><input data-champ="places" type="number" min="1" max="40" value="${t.places}" ${brut(G.admin ? '' : 'disabled')}></td>
      <td><label class="interrupteur"><input type="checkbox" data-champ="actif" ${brut(t.actif ? 'checked' : '')} ${brut(G.admin ? '' : 'disabled')}><span></span></label></td></tr>`)}</tbody></table>
    ${G.tables.length ? '' : brut('<p class="muted">Aucune table. Crée par exemple les tables 1 à 15 de la salle et T1 à T6 de la terrasse.</p>')}
  </section>`;
}

async function majTable(id, champ, valeur) {
  const v = champ === 'places' ? Math.max(1, Math.min(40, Number(valeur) || 2)) : champ === 'actif' ? valeur : String(valeur).trim();
  if (v === '') return vueTables();
  try { check(await sb.from('caisse_tables').update({ [champ]: v }).eq('id', id)); await charger(); toast('Enregistré ✓'); }
  catch (e) { toast(e.message, 'err'); }
  vueTables();
}

function creerTables() {
  const m = modale(html`<form><h2>Créer des tables</h2>
    <label>Salle<input name="salle" value="Salle" maxlength="20" required placeholder="Salle, Terrasse, Bar…"></label>
    <div class="row"><label>Préfixe<input name="prefixe" maxlength="4" placeholder="ex. T"></label>
      <label>De<input name="de" type="number" value="1" min="1" required></label><label>À<input name="a" type="number" value="10" min="1" required></label>
      <label>Places<input name="places" type="number" value="2" min="1" max="40" required></label></div>
    <div class="actions"><button type="button" class="btn" data-fermer>Annuler</button><button class="btn primary">Créer</button></div></form>`);
  m.querySelector('form').onsubmit = async e => {
    e.preventDefault(); const f = e.target;
    const de = Number(f.de.value), a = Number(f.a.value);
    if (a < de || a - de > 80) return toast('Plage invalide (80 tables maximum d\'un coup).', 'err');
    const existants = new Set(G.tables.filter(t => t.salle === f.salle.value.trim()).map(t => t.nom));
    const lignes = [];
    for (let i = de; i <= a; i++) { const nom = `${f.prefixe.value.trim()}${i}`; if (!existants.has(nom)) lignes.push({ salle: f.salle.value.trim(), nom, places: Number(f.places.value), ordre: i }); }
    try { if (lignes.length) check(await sb.from('caisse_tables').insert(lignes)); m.fermer(); await charger(); vueTables(); toast(`${lignes.length} table(s) créée(s)`); }
    catch (ex) { toast(ex.message, 'err'); }
  };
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
  </section>`;
  G.tickets = tickets; G.clotures = clotures;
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
    modale(html`<h2>${r.ok ? '✅ Intégrité vérifiée' : '⚠️ Anomalies détectées'}</h2>
      <p>${r.tickets} ticket(s), ${r.clotures} clôture(s) et ${r.evenements} événement(s) du journal contrôlés : chaînage, signatures et numérotation continue.</p>
      ${r.erreurs.length ? html`<ul class="erreurs">${r.erreurs.map(x => html`<li>${x}</li>`)}</ul>` : ''}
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
  let appareils = [];
  try { appareils = G.admin ? check(await sb.from('caisse_appareils').select('id,nom,active,created_at,derniere_utilisation').order('created_at')) : []; } catch {}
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
    ${G.admin ? brut('<div class="actions gauche"><button class="btn primary">Enregistrer</button></div>') : ''}
  </form>

  <form class="bloc" id="f-imp"><h2>Imprimantes et tiroir</h2>
    <p class="muted small">Imprimantes Epson réseau compatibles ePOS (ex. TM-m30III, TM-T20IV-L). Indique leur adresse IP fixe. Le tiroir-caisse se branche sur l'imprimante de la salle. Sans imprimante salle, la note passe par l'impression AirPrint de l'iPad.</p>
    <div class="row"><label>Salle (notes + tiroir)<input name="ticket" value="${imp.ticket || ''}" placeholder="192.168.1.50" ${brut(dis)}></label>
      <label>Cuisine<input name="cuisine" value="${imp.cuisine || ''}" placeholder="192.168.1.51" ${brut(dis)}></label>
      <label>Bar<input name="bar" value="${imp.bar || ''}" placeholder="192.168.1.52" ${brut(dis)}></label></div>
    <div class="row"><label class="check"><input type="checkbox" name="https" ${brut(imp.https !== false ? 'checked' : '')} ${brut(dis)}> Connexion sécurisée (HTTPS) — nécessaire depuis la caisse en ligne</label>
      <label>Largeur du papier<select name="largeur" ${brut(dis)}><option value="48" ${brut(Number(imp.largeur || 48) === 48 ? 'selected' : '')}>80 mm</option><option value="32" ${brut(Number(imp.largeur) === 32 ? 'selected' : '')}>58 mm</option></select></label></div>
    <div class="actions gauche">${G.admin ? brut('<button class="btn primary">Enregistrer</button>') : ''}
      <button type="button" class="btn" data-test="ticket">Test salle</button><button type="button" class="btn" data-test="cuisine">Test cuisine</button><button type="button" class="btn" data-test="bar">Test bar</button></div>
    <p class="muted small">Première fois sur un iPad : ouvre <code>https://adresse-de-l-imprimante</code> dans Safari et accepte le certificat, sinon l'impression sera refusée.</p>
  </form>

  ${G.admin ? html`<section class="bloc"><div class="tete-section"><h2>Appareils de caisse</h2></div>
    <p class="muted small">Chaque iPad ou téléphone doit être autorisé une fois. Ensuite, chaque serveur s'identifie avec son code personnel (celui de la pointeuse Schedule).</p>
    <table class="tableau compact"><thead><tr><th>Appareil</th><th>Autorisé le</th><th>Dernière utilisation</th><th></th></tr></thead><tbody>
    ${appareils.map(a => html`<tr class="${a.active ? '' : 'archive'}"><td>${a.nom}</td><td>${dateHeure(a.created_at)}</td><td>${a.derniere_utilisation ? dateHeure(a.derniere_utilisation) : '—'}</td>
      <td>${a.active ? html`<button class="btn danger petit" data-revoquer="${a.id}">Retirer</button>` : 'retiré'}</td></tr>`)}</tbody></table>
    <div class="actions gauche"><button class="btn primary" data-a="cet-appareil">Utiliser cet appareil comme caisse</button><button class="btn" data-a="code-appairage">Autoriser un autre appareil (code)</button></div>
  </section>` : ''}

  <section class="bloc"><h2>À propos</h2><p class="muted small">${CONFIG.logiciel} v${CONFIG.version}. Connecté en tant que ${G.niveau === 'proprietaire' ? 'gérant' : G.niveau}.</p>
    <div class="actions gauche"><a class="btn" href="caisse.html">Ouvrir la caisse</a><button class="btn" data-a="deconnexion">Se déconnecter</button></div></section>`;

  document.getElementById('f-etab').onsubmit = async e => {
    e.preventDefault(); const f = e.target;
    const v = Object.fromEntries(['enseigne', 'raison_sociale', 'forme_capital', 'rcs', 'adresse', 'code_postal_ville', 'telephone', 'siret', 'naf', 'pied_ticket'].map(k => [k, f[k].value.trim()]));
    v.siret = v.siret.replace(/\s/g, ''); v.tva_intra = f.tva_intra.value.replace(/\s/g, '').toUpperCase();
    v.heure_bascule = Number(f.heure_bascule.value); v.note_auto = f.note_auto.checked; v.updated_at = new Date().toISOString();
    await enregistrerParams(v);
  };
  document.getElementById('f-imp').onsubmit = async e => {
    e.preventDefault(); const f = e.target;
    await enregistrerParams({ imprimantes: { ticket: f.ticket.value.trim(), cuisine: f.cuisine.value.trim(), bar: f.bar.value.trim(), https: f.https.checked, largeur: Number(f.largeur.value) } });
  };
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
    try { check(await sb.from('caisse_appareils').update({ active: false }).eq('id', rev.dataset.revoquer)); vueReglages(); } catch (ex) { toast(ex.message, 'err'); }
    return;
  }
  const b = e.target.closest('[data-a]'); if (!b) return;
  const a = b.dataset.a, tr = b.closest('[data-art]');
  if (a === 'nouvelle-cat') editerCategorie(null);
  if (a === 'modifier-cat') editerCategorie(G.cats.find(c => c.id === G.catSel));
  if (a === 'monter') monterArticle(tr.dataset.art);
  if (a === 'plus-art') optionsArticle(G.arts.find(x => x.id === tr.dataset.art));
  if (a === 'creer-tables') creerTables();
  if (a === 'periode-libre') { G.debut = document.getElementById('d1').value; G.fin = document.getElementById('d2').value; vueVentes(); }
  if (a === 'export-csv') exporterCsv();
  if (a === 'imprimer-rapport') {
    const doc = docRapport(`RAPPORT DES VENTES - ${G.debut === G.fin ? dateCourte(G.debut) : dateCourte(G.debut) + ' au ' + dateCourte(G.fin)}`, G.dernierRapport, G.params);
    imprimer('ticket', doc, G.params.imprimantes || {}).then(r => { if (!r.ok) toast(r.message, 'err'); });
  }
  if (a === 'verifier') verifier();
  if (a === 'archive') archive();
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
