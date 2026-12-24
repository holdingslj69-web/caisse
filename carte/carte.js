// La Carte — la carte du restaurant pour les clients : page ouverte par QR code et version papier à imprimer.
// Même compte et même base que la caisse, Schedule et Ma Com' (supabase/carte_v1.sql).
// Marche sans la caisse maison (tout se saisit à la main) ; si la caisse est là, la carte se crée toute seule
// à partir de ses catégories et articles, et les prix suivent ceux de la caisse.
import { CONFIG } from '../js/config.js';
import { sb, rpc, traduire } from '../js/outils.js';
import { brancherMenuApplis } from '../js/applis.js';
import { ALLERGENES, CATEGORIES_VIN, COULEURS_VIN, STYLES, POLICES, LIGNES_TYPO, picto, echap, prixTexte, sembleViande, denominationVin, periodeTexte } from './commun.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
let moi = null, R = null, rubriques = [], plats = [], caisse = {}, speciales = [], vue = 'carte';

// ====================================================================== Petits outils
function toast(msg, err = false) {
  const t = $('#toast'); t.textContent = msg; t.className = (err ? 'err ' : '') + 'visible';
  clearTimeout(t._t); t._t = setTimeout(() => t.className = '', 3500);
}
function modale(contenu, classe = '') {
  const fond = document.createElement('div');
  fond.className = 'modale-fond';
  fond.innerHTML = `<div class="modale ${classe}" role="dialog" aria-modal="true">${contenu}</div>`;
  document.body.appendChild(fond);
  const fermer = () => fond.remove();
  fond.addEventListener('click', e => { if (e.target === fond) fermer(); });
  fond.querySelectorAll('[data-fermer]').forEach(b => b.addEventListener('click', fermer));
  return { el: fond.firstElementChild, fermer };
}
function confirmer(texte, oui = 'Oui', danger = false) {
  return new Promise(res => {
    const m = modale(`<p>${texte}</p><div class="actions"><button class="btn" data-non>Annuler</button><button class="btn ${danger ? 'danger' : 'primary'}" data-oui>${oui}</button></div>`);
    m.el.querySelector('[data-non]').onclick = () => { m.fermer(); res(false); };
    m.el.querySelector('[data-oui]').onclick = () => { m.fermer(); res(true); };
  });
}
async function ecrire(promesse) {
  const { data, error } = await promesse;
  if (error) throw new Error(/duplicate key.*lien/i.test(error.message) ? 'Cette adresse est déjà prise : choisis-en une autre.' : traduire(error.message));
  return data;
}
const lienPublic = () => new URL(`voir.html?c=${encodeURIComponent(R.lien)}`, location.href).href;
const lie = p => !!p.caisse_article_id && R.suivre_caisse && !!caisse[p.caisse_article_id];
const prixDe = p => lie(p) ? caisse[p.caisse_article_id].prix : p.prix;
const retireEnCaisse = p => lie(p) && !caisse[p.caisse_article_id].actif;
const genreDe = p => rubriques.find(r => r.id === p.rubrique_id)?.genre || 'cuisine';
const prixFormat = f => R.suivre_caisse && f.caisse_article_id && caisse[f.caisse_article_id] ? caisse[f.caisse_article_id].prix : f.prix;
const GENRES = { cuisine: 'Cuisine (entrées, plats, desserts…)', vins: 'Vins', boissons: 'Autres boissons (bières, softs, cafés, apéritifs…)' };
function qrSvg(texte, taille = 4) {
  if (!window.qrcode) return '';
  const q = window.qrcode(0, 'M'); q.addData(texte); q.make();
  return q.createSvgTag({ cellSize: taille, margin: 2, scalable: true });
}

// ====================================================================== Connexion (même logique que Ma Com' et l'espace gérant)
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
$('#form-login').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, err = $('#login-erreur');
  err.textContent = ''; f.querySelector('button').disabled = true;
  try { await connexion(f.identifiant.value, f.password.value); await demarrer(); }
  catch (ex) { err.textContent = ex.message; }
  finally { f.querySelector('button').disabled = false; }
});
$('#btn-sortir').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });

function ecran(id) { ['#ecran-login', '#ecran-chargement', '#ecran-app'].forEach(s => $(s).hidden = s !== id); }

async function demarrer() {
  const s = (await sb.auth.getSession()).data.session;
  if (!s) return ecran('#ecran-login');
  try { moi = await rpc('carte_moi'); }
  catch (e) {
    ecran('#ecran-login');
    $('#login-erreur').textContent = /carte_moi/.test(e.message)
      ? 'La Carte n\'est pas encore installée dans la base : exécuter supabase/carte_v1.sql dans Supabase.'
      : e.message || 'La Carte est réservée au gérant et aux responsables.';
    $('#btn-sortir').hidden = false;
    return;
  }
  ecran('#ecran-app');
  brancherMenuApplis('#logo-applis', 'carte');
  // Création automatique : ce qui est nouveau dans la caisse arrive tout seul sur la carte (jamais bloquant)
  if (moi.caisse) {
    try {
      const r = await rpc('carte_reprendre_caisse');
      if (r?.plats || r?.rubriques) toast(`${r.plats} nouveauté${r.plats > 1 ? 's' : ''} de la caisse ajoutée${r.plats > 1 ? 's' : ''} à la carte`);
    } catch { /* la caisse ne répond pas : on continue avec la carte telle qu'elle est */ }
  }
  await charger();
  allerA(location.hash.slice(1) || 'carte');
}

async function charger() {
  const [g, r, p, sp] = await Promise.all([
    sb.from('carte_reglages').select('*').maybeSingle(),
    sb.from('carte_rubriques').select('*').order('ordre').order('nom'),
    sb.from('carte_plats').select('*').order('ordre').order('nom'),
    sb.from('carte_speciales').select('*').order('du', { ascending: false, nullsFirst: true }).order('cree_le', { ascending: false }),
  ]);
  speciales = sp.data || [];   // absent si carte_v2.sql n'est pas encore installé : La Carte marche quand même
  if (g.error || r.error || p.error) { toast(traduire((g.error || r.error || p.error).message), true); }
  R = g.data || R; rubriques = r.data || []; plats = p.data || [];
  caisse = {};
  if (moi.caisse) { try { caisse = await rpc('carte_etat_caisse') || {}; } catch { caisse = {}; } }
}

// ====================================================================== Navigation
function allerA(v) {
  if (!['carte', 'speciales', 'partager', 'reglages'].includes(v)) v = 'carte';
  vue = v;
  $$('[data-vue]').forEach(b => b.classList.toggle('actif', b.dataset.vue === v));
  $$('.vue').forEach(el => el.hidden = el.id !== 'vue-' + v);
  history.replaceState(null, '', '#' + v);
  rendre();
  scrollTo(0, 0);
}
$$('[data-vue]').forEach(b => b.addEventListener('click', () => allerA(b.dataset.vue)));
function rendre() { ({ carte: vueCarte, speciales: vueSpeciales, partager: vuePartager, reglages: vueReglages })[vue](); }

// ====================================================================== Points à vérifier (obligations d'affichage)
function alertes() {
  const a = [];
  for (const p of plats) {
    const ru = rubriques.find(r => r.id === p.rubrique_id);
    if (!p.visible || !ru?.visible || retireEnCaisse(p)) continue;
    if (prixDe(p) === null || prixDe(p) === undefined) a.push({ p, t: 'prix manquant' });
    const g = ru.genre || 'cuisine';
    if (g === 'cuisine' && !p.allergenes.length && !p.allergenes_verifies) a.push({ p, t: 'allergènes à renseigner' });   // les boissons : rien à cocher (vins : sulfites affichés d'office)
    if (g === 'cuisine' && sembleViande(`${p.nom} ${p.description}`) && !p.origine && !R.mention_viandes) a.push({ p, t: 'origine de la viande à indiquer' });
    if (g !== 'cuisine' && (!p.detail || (p.formats || []).some(f => !f.detail))) a.push({ p, t: 'contenance à indiquer (ex. : 12 cl, 75 cl)' });
    if (g === 'vins') {
      const v = p.vin || {};
      if (!v.categorie) a.push({ p, t: 'catégorie du vin à choisir (AOC, IGP, Vin de France…)' });
      else if (!denominationVin(v)) a.push({ p, t: v.categorie === 'autre' ? 'pays ou appellation à indiquer' : 'nom de l\'appellation à indiquer' });
    }
  }
  return a;
}

// Conseils de présentation (non bloquants) : règles du menu engineering appliquées à la carte réelle
function conseilsPresentation() {
  const c = [], mp = R.mise_en_page || {};
  let encadres = 0, nPlats = 0;
  for (const r of rubriques.filter(x => x.visible)) {
    const liste = plats.filter(p => p.rubrique_id === r.id && p.visible && !retireEnCaisse(p));
    nPlats += liste.length;
    const av = liste.filter(p => p.en_avant); encadres += av.length;
    if ((r.genre || 'cuisine') === 'cuisine' && liste.length > 7) c.push(`« ${echap(r.nom)} » : ${liste.length} plats. Au-delà de 7 par rubrique, le client hésite et prend souvent le moins cher : garde tes meilleurs.`);
    if (av.length > 1) c.push(`« ${echap(r.nom)} » : ${av.length} plats encadrés. Un seul encadré par rubrique attire vraiment l'œil.`);
    av.forEach(p => { const i = liste.indexOf(p); if (i > 1) c.push(`« ${echap(p.nom)} » est encadré mais en ${i + 1}e position : mets-le en haut de « ${echap(r.nom)} », là où le regard arrive en premier.`); });
  }
  if (!encadres && nPlats >= 6) c.push('Aucun plat mis en avant : touche l\'étoile ☆ à côté de ton plat le plus rentable ou ta spécialité (1 par rubrique).');
  if (mp.points) c.push('Les pointillés entre le plat et le prix mènent l\'œil vers le prix : mieux vaut les enlever (Assistant mise en page).');
  if (mp.euro) c.push('Le signe « € » après chaque prix rappelle la dépense : la mention du bas de carte suffit (Assistant mise en page).');
  return c;
}

// ====================================================================== Vue « Ma carte »
function vueCarte() {
  const el = $('#vue-carte');
  const al = alertes();
  const parPlat = new Map();
  al.forEach(x => parPlat.set(x.p.id, [...(parPlat.get(x.p.id) || []), x.t]));
  el.innerHTML = `
    <div class="titre-ligne"><h2>Ma carte</h2>
      <div class="actions-tete">
        <button class="btn ia" data-a="assistant">✦ Assistant mise en page</button>
        <button class="btn ia" data-a="inspiration">🎨 Inspiration</button>
        <button class="btn" data-a="apercu">👁 Aperçu client</button>
        ${moi.caisse ? '<button class="btn" data-a="reprendre">↻ Reprendre la caisse</button>' : ''}
      </div></div>
    ${moi.caisse ? `<p class="aide">La carte se crée toute seule avec les catégories et les articles de la caisse.
      ${R.suivre_caisse ? 'Les <b>prix suivent la caisse</b>, et un article retiré de la vente disparaît de la carte des clients.' : ''}
      Ajoute ici ce que la caisse ne sait pas : description, allergènes, origine, « fait maison ».</p>`
      : '<p class="aide">Ajoute tes rubriques (Entrées, Plats, Desserts, Vins…) puis tes plats. La page client et la version papier se mettent à jour toutes seules.</p>'}
    ${al.length ? `<details class="carte alertes"><summary><b>${al.length} point${al.length > 1 ? 's' : ''} à vérifier</b> avant de montrer la carte</summary>
      <ul>${al.map(x => `<li><button class="lien" data-plat="${x.p.id}">${echap(x.p.nom)}</button> : ${x.t}</li>`).join('')}</ul>
      <p class="small muted">La loi demande d'afficher les prix TTC, les allergènes de chaque plat et l'origine des viandes (bœuf, porc, volaille, agneau).</p></details>`
      : (plats.length ? '<p class="ok-carte">✓ Prix, allergènes et origines renseignés.</p>' : '')}
    ${(() => { const c = conseilsPresentation(); return c.length ? `<details class="carte conseils-pres"><summary><b>💡 ${c.length} conseil${c.length > 1 ? 's' : ''} de présentation</b> pour mieux vendre</summary>
      <ul>${c.map(x => `<li>${x}</li>`).join('')}</ul><p class="small muted">Ce ne sont pas des obligations : tu restes libre.</p></details>` : ''; })()}
    ${plats.length ? '<p class="small muted aide-etoile">☆ Touche l\'étoile pour mettre un plat en avant : il est encadré sur la carte (un seul par rubrique).</p>' : ''}
    ${rubriques.map((r, i) => {
      const liste = plats.filter(p => p.rubrique_id === r.id);
      return `<section class="rubrique-g ${r.visible ? '' : 'masquee'}" data-rub="${r.id}">
        <div class="tete-rub">
          <h3>${echap(r.nom)}${r.visible ? '' : ' <span class="etiquette">masquée</span>'}</h3>
          <div class="outils-rub">
            <button class="icone" data-a="rub-haut" ${i === 0 ? 'disabled' : ''} aria-label="Monter la rubrique">↑</button>
            <button class="icone" data-a="rub-bas" ${i === rubriques.length - 1 ? 'disabled' : ''} aria-label="Descendre la rubrique">↓</button>
            <button class="icone" data-a="rub-modifier" aria-label="Modifier la rubrique">✎</button>
          </div>
        </div>
        <div class="liste-plats">
          ${liste.map(p => {
            const pb = parPlat.get(p.id) || [];
            return `<div class="ligne-g"><button class="plat-g ${p.visible && !retireEnCaisse(p) ? '' : 'masque'}" data-plat="${p.id}">
              <span class="nom">${echap(p.nom)}
                ${p.fait_maison ? '<span class="pastille fm" title="Fait maison">⌂</span>' : ''}${p.vegetarien ? '<span class="pastille veg" title="Végétarien">V</span>' : ''}
                ${denominationVin(p.vin) && genreDe(p) === 'vins' ? `<small>${echap(denominationVin(p.vin))}${p.vin.domaine ? ' · ' + echap(p.vin.domaine) : ''}${p.vin.millesime ? ' · ' + echap(p.vin.millesime) : ''}</small>` : ''}
                ${p.description ? `<small>${echap(p.description)}</small>` : ''}
                <small class="etat">${[
                  !p.visible ? 'masqué' : '', retireEnCaisse(p) ? 'retiré de la vente en caisse' : '',
                  lie(p) ? 'prix de la caisse' : '', ...pb.map(t => `⚠ ${t}`)].filter(Boolean).join(' · ')}</small></span>
              <span class="prix">${(p.formats || []).length
                ? [{ detail: p.detail, prix: prixDe(p) }, ...p.formats.map(f => ({ detail: f.detail, prix: prixFormat(f) }))].map(f => `<small>${echap(f.detail)}</small> ${echap(prixTexte(f.prix)) || '—'}`).join('<br>')
                : (echap(prixTexte(prixDe(p))) || '—')}</span>
            </button><button class="etoile ${p.en_avant ? 'oui' : ''}" data-a="avant" data-id="${p.id}" aria-pressed="${!!p.en_avant}" title="${p.en_avant ? 'Ne plus mettre en avant' : 'Mettre en avant'}" aria-label="Mettre en avant ${echap(p.nom)}">${p.en_avant ? '★' : '☆'}</button></div>`;
          }).join('') || '<p class="vide">Aucun plat dans cette rubrique.</p>'}
          <button class="btn ajout" data-a="plat-ajouter">＋ Ajouter dans « ${echap(r.nom)} »</button>
        </div>
      </section>`;
    }).join('')}
    <button class="btn primary grand" data-a="rub-ajouter">＋ Nouvelle rubrique</button>`;
}

$('#vue-carte').addEventListener('click', async e => {
  const b = e.target.closest('[data-a], [data-plat]');
  if (!b) return;
  if (b.dataset.plat) return editerPlat(plats.find(p => p.id === b.dataset.plat));
  const rid = b.closest('[data-rub]')?.dataset.rub;
  const r = rubriques.find(x => x.id === rid);
  try {
    switch (b.dataset.a) {
      case 'apercu': return window.open('voir.html?apercu=1', '_blank');
      case 'assistant': return assistantCarte();
      case 'inspiration': return inspiration();
      case 'reprendre': {
        b.disabled = true;
        const x = await rpc('carte_reprendre_caisse');
        toast(x.plats || x.rubriques ? `${x.plats} plat(s) et ${x.rubriques} rubrique(s) ajoutés depuis la caisse` : 'La carte est déjà à jour avec la caisse');
        await charger(); return rendre();
      }
      case 'rub-ajouter': return editerRubrique(null);
      case 'rub-modifier': return editerRubrique(r);
      case 'rub-haut': case 'rub-bas': {
        const i = rubriques.indexOf(r), j = b.dataset.a === 'rub-haut' ? i - 1 : i + 1;
        await echanger('carte_rubriques', rubriques, i, j); return rendre();
      }
      case 'avant': {   // étoile : encadré sur la carte, un seul par rubrique
        const p = plats.find(x => x.id === b.dataset.id), oui = !p.en_avant, autres = oui ? plats.filter(x => x.id !== p.id && x.rubrique_id === p.rubrique_id && x.en_avant) : [];
        b.disabled = true;
        try {
          await ecrire(sb.from('carte_plats').update({ en_avant: oui }).eq('id', p.id)); p.en_avant = oui;
          for (const x of autres) { await ecrire(sb.from('carte_plats').update({ en_avant: false }).eq('id', x.id)); x.en_avant = false; }
        } finally { b.disabled = false; }
        rendre();
        return toast(oui ? `★ « ${p.nom} » est mis en avant${autres.length ? ' à la place de « ' + autres[0].nom + ' »' : ''}` : `« ${p.nom} » n'est plus mis en avant`);
      }
      case 'plat-ajouter': return editerPlat({ rubrique_id: rid });
    }
  } catch (ex) { toast(ex.message, true); }
});

// Échange de place de deux éléments (rubriques ou plats d'une même rubrique), en renumérotant la liste
async function echanger(table, liste, i, j) {
  if (j < 0 || j >= liste.length) return;
  [liste[i], liste[j]] = [liste[j], liste[i]];
  const maj = liste.map((x, k) => ({ x, k: k + 1 })).filter(({ x, k }) => x.ordre !== k);
  await Promise.all(maj.map(({ x, k }) => ecrire(sb.from(table).update({ ordre: k }).eq('id', x.id))));
  maj.forEach(({ x, k }) => x.ordre = k);
  if (table === 'carte_rubriques') rubriques.sort((a, b) => a.ordre - b.ordre);
  else plats.sort((a, b) => a.ordre - b.ordre);
}

function editerRubrique(r) {
  const n = plats.filter(p => p.rubrique_id === r?.id).length;
  const m = modale(`
    <h3>${r ? 'Modifier la rubrique' : 'Nouvelle rubrique'}</h3>
    <form>
      <label>Nom<input name="nom" maxlength="40" required value="${echap(r?.nom || '')}" placeholder="Entrées, Plats, Desserts, Vins…"></label>
      <label>Genre<select name="genre">${Object.entries(GENRES).map(([k, v]) => `<option value="${k}" ${(r?.genre || 'cuisine') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <p class="small muted">Vins : appellation, domaine, millésime et contenances. Boissons : contenance obligatoire.</p>
      ${r ? `<label class="case"><input type="checkbox" name="visible" ${r.visible ? 'checked' : ''}> Visible sur la carte des clients</label>` : ''}
      <div class="actions">
        ${r && !r.caisse_categorie_id ? `<button type="button" class="btn danger" data-suppr>Supprimer${n ? ` (et ses ${n} plats)` : ''}</button>` : ''}
        <button type="button" class="btn" data-fermer>Annuler</button><button class="btn primary">Enregistrer</button>
      </div>
      ${r?.caisse_categorie_id ? '<p class="small muted">Rubrique venue de la caisse : pour l\'enlever de la carte, décoche « Visible ».</p>' : ''}
    </form>`);
  const f = m.el.querySelector('form');
  f.nom.focus();
  f.addEventListener('submit', async e => {
    e.preventDefault();
    try {
      if (r) await ecrire(sb.from('carte_rubriques').update({ nom: f.nom.value.trim(), visible: f.visible.checked, genre: f.genre.value }).eq('id', r.id));
      else await ecrire(sb.from('carte_rubriques').insert({ nom: f.nom.value.trim(), genre: f.genre.value, ordre: Math.max(0, ...rubriques.map(x => x.ordre)) + 1 }));
      m.fermer(); await charger(); rendre();
    } catch (ex) { toast(ex.message, true); }
  });
  m.el.querySelector('[data-suppr]')?.addEventListener('click', async () => {
    if (!await confirmer(`Supprimer la rubrique « ${echap(r.nom)} »${n ? ` et ses ${n} plats` : ''} ?`, 'Supprimer', true)) return;
    try { await ecrire(sb.from('carte_rubriques').delete().eq('id', r.id)); m.fermer(); await charger(); rendre(); }
    catch (ex) { toast(ex.message, true); }
  });
}

function editerPlat(p) {
  const nouveau = !p.id;
  const viaCaisse = !nouveau && lie(p);
  const v = p.vin || {};
  const optionsCaisse = sel => Object.entries(caisse).sort((a, b) => a[1].nom.localeCompare(b[1].nom, 'fr'))
    .map(([id, a]) => `<option value="${id}" ${id === sel ? 'selected' : ''}>${echap(a.nom)} — ${prixTexte(a.prix)}${a.actif ? '' : ' (retiré de la vente)'}</option>`).join('');
  const ligneFormat = (f = {}) => `
    <div class="format">
      <input data-f="detail" maxlength="40" value="${echap(f.detail || '')}" placeholder="75 cl" aria-label="Contenance">
      ${moi.caisse ? `<select data-f="article" aria-label="Article de la caisse"><option value="">Prix saisi ici</option>${optionsCaisse(f.caisse_article_id)}</select>` : ''}
      <input data-f="prix" inputmode="decimal" value="${f.caisse_article_id ? '' : (f.prix ?? '')}" placeholder="Prix €" aria-label="Prix TTC" ${f.caisse_article_id ? 'hidden' : ''}>
      <button type="button" class="icone" data-retirer-format aria-label="Retirer cette contenance">✕</button>
    </div>`;
  const m = modale(`
    <h3>${nouveau ? 'Nouveau' : 'Modifier'}</h3>
    <form class="form-plat" data-genre="${genreDe(p)}">
      <label>Nom sur la carte<input name="nom" maxlength="60" required value="${echap(p.nom || '')}"></label>
      <label>Rubrique<select name="rubrique_id">${rubriques.map(r => `<option value="${r.id}" ${r.id === p.rubrique_id ? 'selected' : ''}>${echap(r.nom)}</option>`).join('')}</select></label>

      <fieldset class="bloc-vin seul-vins"><legend>Le vin</legend>
        <p class="small muted">Obligatoire sur la carte : la catégorie et l'appellation, la contenance et le prix. Le reste est facultatif mais doit être exact.</p>
        <label>Catégorie <small class="muted">(obligatoire)</small><select name="vin_categorie"><option value="">— choisir —</option>${Object.entries(CATEGORIES_VIN).map(([k, t]) => `<option value="${k}" ${v.categorie === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        <label class="lbl-appellation">Appellation / indication géographique<input name="vin_appellation" maxlength="80" value="${echap(v.appellation || '')}" placeholder="Morgon, Côtes du Rhône, Pays d'Oc, Champagne…"></label>
        <p class="small apercu-denomination"></p>
        <div class="deux">
          <label>Domaine ou producteur<input name="vin_domaine" maxlength="80" value="${echap(v.domaine || '')}" placeholder="Domaine…, Château…"></label>
          <label>Cuvée<input name="vin_cuvee" maxlength="80" value="${echap(v.cuvee || '')}"></label>
          <label>Millésime<input name="vin_millesime" maxlength="4" inputmode="numeric" pattern="(19|20)[0-9]{2}" value="${echap(v.millesime || '')}" placeholder="2022 (vide = non millésimé)"></label>
          <label>Couleur<select name="vin_couleur"><option value="">—</option>${Object.entries(COULEURS_VIN).map(([k, t]) => `<option value="${k}" ${v.couleur === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
          <label>Cépage(s)<input name="vin_cepages" maxlength="120" value="${echap(v.cepages || '')}" placeholder="Gamay"></label>
          <label>Degré d'alcool (% vol.)<input name="vin_degre" maxlength="5" inputmode="decimal" value="${echap(v.degre || '')}" placeholder="13"></label>
          <label>Région<input name="vin_region" maxlength="60" value="${echap(v.region || '')}" placeholder="Beaujolais"></label>
        </div>
        <label class="case"><input type="checkbox" name="vin_bio" ${v.bio ? 'checked' : ''}> <span>Agriculture biologique <small class="muted">(seulement si le vin est certifié : logo AB ou européen sur l'étiquette)</small></span></label>
      </fieldset>

      <label>Description <small class="muted">(facultatif)</small><textarea name="description" rows="2" maxlength="200" placeholder="Ex. : bœuf charolais, cheddar affiné, frites maison">${echap(p.description || '')}</textarea></label>
      <p class="small muted seul-vins">Loi Évin : décris le vin de façon objective (origine, cépage, goût, élevage, accords), sans l'associer à la fête, à la réussite ou à la séduction.</p>

      <div class="deux">
        ${viaCaisse
          ? `<label>Prix TTC (€) <small class="muted">change aussi dans la caisse</small><input name="prix" inputmode="decimal" required value="${String(prixDe(p) ?? '').replace('.', ',')}"></label>`
          : `<label>Prix TTC (€)<input name="prix" inputmode="decimal" value="${p.prix ?? ''}" placeholder="Vide = selon arrivage"></label>`}
        <label><span class="lbl-detail">Précision <small class="muted">(facultatif)</small></span><input name="detail" maxlength="40" value="${echap(p.detail || '')}" placeholder="12 cl, pour 2…"></label>
      </div>
      <div class="seul-boire">
        <p class="small muted">Autres contenances du même vin ou de la même boisson (verre, pot lyonnais 46 cl, carafe, bouteille 75 cl, magnum…)${moi.caisse ? ' : choisis l\'article de la caisse pour que le prix suive tout seul' : ''}.</p>
        <div class="formats-liste">${(p.formats || []).map(ligneFormat).join('')}</div>
        <button type="button" class="btn" data-ajout-format>＋ Autre contenance</button>
      </div>

      <p class="small seul-vins sulfites-office">🍷 « Contient des sulfites » est écrit d'office sous chaque vin : rien à cocher.</p>
      <details class="seul-boissons boire-contient"><summary>Indiquer ce que contient cette boisson <small class="muted">(facultatif)</small></summary>
        <p class="small muted">Les allergènes ne concernent que la nourriture. Exceptions à connaître : la bière contient du <b>gluten</b> (orge, blé), un sirop d'orgeat des <b>fruits à coque</b>, un cocktail au lait du <b>lait</b>. Coché ici, c'est écrit en toutes lettres sous la boisson.</p>
        <div class="grille-allerg">${['gluten', 'lait', 'fruits_a_coque', 'oeufs', 'sulfites', 'celeri'].map(k =>
          `<label class="puce-case"><input type="checkbox" name="boire_allerg" value="${k}" ${p.allergenes?.includes(k) ? 'checked' : ''}><span>${picto(k, ALLERGENES[k])}${ALLERGENES[k]}</span></label>`).join('')}</div>
      </details>
      <fieldset class="allergenes seul-cuisine"><legend>Allergènes présents</legend>
        <div class="grille-allerg">${Object.entries(ALLERGENES).map(([k, t]) =>
          `<label class="puce-case"><input type="checkbox" name="allerg" value="${k}" ${p.allergenes?.includes(k) ? 'checked' : ''}><span>${picto(k, t)}${t}</span></label>`).join('')}</div>
        <label class="case"><input type="checkbox" name="aucun" ${p.allergenes_verifies ? 'checked' : ''}> Vérifié : aucun des 14 allergènes</label>
      </fieldset>
      <div class="seul-cuisine">
        <label>Origine de la viande <small class="muted">(bœuf, porc, volaille, agneau)</small><input name="origine" maxlength="80" value="${echap(p.origine || '')}" placeholder="Ex. : bœuf né, élevé et abattu en France"></label>
        <label class="case"><input type="checkbox" name="fait_maison" ${p.fait_maison ? 'checked' : ''}> <span>Fait maison <small class="muted">(cuisiné sur place à partir de produits bruts)</small></span></label>
        <label class="case"><input type="checkbox" name="vegetarien" ${p.vegetarien ? 'checked' : ''}> Végétarien</label>
      </div>
      <label class="case en-avant-case"><input type="checkbox" name="en_avant" ${p.en_avant ? 'checked' : ''}> <span>★ Mettre en avant <small class="muted">(encadré sur la carte : pour le plat que tu veux vendre, ta meilleure marge ou ta spécialité ; 1 par rubrique, en haut de la rubrique)</small></span></label>
      <label>Pour l'équipe <small class="muted">(seulement dans la fiche de la caisse, jamais sur la carte des clients)</small><textarea name="note_equipe" rows="2" maxlength="600" placeholder="Accords, température de service, cuisson, ce qu'il faut dire au client…">${echap(p.note_equipe || '')}</textarea></label>
      ${nouveau ? '' : `<label class="case"><input type="checkbox" name="visible" ${p.visible ? 'checked' : ''}> Visible sur la carte des clients</label>`}
      ${nouveau ? '' : `<div class="ordre-plat"><span>Place dans la rubrique</span><button type="button" class="btn" data-ordre="-1">↑ Monter</button><button type="button" class="btn" data-ordre="1">↓ Descendre</button></div>`}
      ${p.caisse_article_id ? '<p class="small muted">Venu de la caisse : le prix est le même aux deux endroits. Pour l\'enlever de la carte, décoche « Visible ».</p>' : ''}
      <div class="actions">
        ${!nouveau && !p.caisse_article_id ? '<button type="button" class="btn danger" data-suppr>Supprimer</button>' : ''}
        <button type="button" class="btn" data-fermer>Annuler</button><button class="btn primary">Enregistrer</button>
      </div>
    </form>`, 'large');
  const f = m.el.querySelector('form');
  if (nouveau) f.nom.focus();
  // Le formulaire s'adapte au genre de la rubrique (cuisine, vins, boissons)
  const adapter = () => {
    const g = rubriques.find(r => r.id === f.rubrique_id.value)?.genre || 'cuisine';
    f.dataset.genre = g;
    f.querySelector('.lbl-detail').innerHTML = g === 'cuisine' ? 'Précision <small class="muted">(facultatif)</small>' : 'Contenance <small class="muted">(obligatoire)</small>';
    f.detail.placeholder = g === 'cuisine' ? 'pour 2, la pièce…' : '12 cl, 46 cl, 75 cl…';
    const cat = f.vin_categorie.value;
    f.querySelector('.lbl-appellation').firstChild.textContent = cat === 'autre' ? 'Pays ou appellation ' : cat === 'igp' ? 'Nom de l\'IGP ' : 'Appellation ';
    f.vin_appellation.disabled = cat === 'vdf' || cat === 'ue';
    const d = denominationVin({ categorie: cat, appellation: f.vin_appellation.value });
    f.querySelector('.apercu-denomination').innerHTML = d ? `Sur la carte : <b>${echap(d)}</b>` : '';
  };
  adapter();
  f.addEventListener('input', e => { if (e.target.name?.startsWith('vin_')) adapter(); });
  f.addEventListener('change', e => {
    if (e.target.name === 'rubrique_id' || e.target.name === 'vin_categorie') adapter();
    if (e.target.name === 'aucun' && e.target.checked) f.querySelectorAll('[name=allerg]').forEach(c => c.checked = false);
    if (e.target.name === 'allerg' && e.target.checked) f.aucun.checked = false;
    if (e.target.dataset.f === 'article') e.target.closest('.format').querySelector('[data-f=prix]').hidden = !!e.target.value;
  });
  f.addEventListener('click', e => {
    if (e.target.closest('[data-ajout-format]')) {
      if (f.querySelectorAll('.format').length >= 6) return toast('6 contenances au plus', true);
      f.querySelector('.formats-liste').insertAdjacentHTML('beforeend', ligneFormat());
      f.querySelector('.format:last-child [data-f=detail]').focus();
    }
    if (e.target.closest('[data-retirer-format]')) e.target.closest('.format').remove();
  });
  const lirePrix = t => { t = String(t || '').trim().replace(/\s|€/g, '').replace(',', '.'); if (!t) return null; if (!/^\d+(\.\d{1,2})?$/.test(t)) throw new Error('Prix : écris un nombre, par exemple 12,50'); return Number(t); };
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const g = f.dataset.genre; let prixCaisse = null;
    // Allergènes : nourriture seulement ; vins : sulfites d'office (rien d'enregistré) ; boissons : ce qui est indiqué, facultatif
    const allergenes = g === 'cuisine' ? [...f.querySelectorAll('[name=allerg]:checked')].map(c => c.value)
      : g === 'boissons' ? [...f.querySelectorAll('[name=boire_allerg]:checked')].map(c => c.value) : [];
    const val = {
      nom: f.nom.value.trim(), description: f.description.value.trim(), detail: f.detail.value.trim(),
      rubrique_id: f.rubrique_id.value, allergenes, allergenes_verifies: g === 'cuisine' && !allergenes.length && f.aucun.checked,
      origine: g === 'cuisine' ? f.origine.value.trim() : '', fait_maison: g === 'cuisine' && f.fait_maison.checked, vegetarien: g === 'cuisine' && f.vegetarien.checked,
      note_equipe: f.note_equipe.value.trim(), vin: {}, formats: [], en_avant: f.en_avant.checked,
    };
    try {
      const px = lirePrix(f.prix.value);
      if (!viaCaisse) val.prix = px; else if (px === null) throw new Error('Indique un prix : la caisse en a besoin.'); else prixCaisse = px;
      if (g === 'vins') {
        // Mentions obligatoires d'un vin sur une carte : dénomination (catégorie + appellation), contenance, prix
        const cat = f.vin_categorie.value, app = f.vin_appellation.value.trim();
        const manque = [];
        if (!cat) manque.push('la catégorie (AOC, IGP, Vin de France…)');
        else if (['aop', 'igp', 'autre'].includes(cat) && !app) manque.push(cat === 'autre' ? 'le pays ou l\'appellation' : cat === 'igp' ? 'le nom de l\'IGP' : 'le nom de l\'appellation');
        if (!f.detail.value.trim()) manque.push('la contenance (12 cl, 75 cl…)');
        if (!viaCaisse && val.prix === null) manque.push('le prix');
        f.querySelectorAll('.format').forEach(el => { if (!el.querySelector('[data-f=detail]').value.trim()) manque.push('la contenance de chaque autre format'); });
        if (manque.length) throw new Error(`Pour un vin, la loi impose sur la carte : ${[...new Set(manque)].join(', ')}.`);
        const deg = f.vin_degre.value.trim().replace(',', '.');
        if (deg && !/^\d{1,2}(\.\d{1,2})?$/.test(deg)) throw new Error('Degré : écris un nombre, par exemple 12,5');
        if (f.vin_millesime.value && !/^(19|20)\d{2}$/.test(f.vin_millesime.value)) throw new Error('Millésime : une année, par exemple 2022');
        val.vin = Object.fromEntries(Object.entries({ categorie: f.vin_categorie.value, appellation: f.vin_appellation.disabled ? '' : f.vin_appellation.value.trim(),
          domaine: f.vin_domaine.value.trim(), cuvee: f.vin_cuvee.value.trim(), millesime: f.vin_millesime.value.trim(), couleur: f.vin_couleur.value,
          cepages: f.vin_cepages.value.trim(), degre: deg, region: f.vin_region.value.trim(), bio: f.vin_bio.checked || '' }).filter(([, x]) => x));
      }
      if (g !== 'cuisine') {
        val.formats = [...f.querySelectorAll('.format')].map(el => {
          const art = el.querySelector('[data-f=article]')?.value || '';
          const x = { detail: el.querySelector('[data-f=detail]').value.trim() };
          if (art) x.caisse_article_id = art; else x.prix = lirePrix(el.querySelector('[data-f=prix]').value);
          return x;
        }).filter(x => x.detail || x.caisse_article_id || x.prix !== null);
      }
    } catch (ex) { toast(ex.message, true); return; }
    if (!nouveau) val.visible = f.visible.checked;
    // Un seul encadré par rubrique : proposer de retirer l'encadré des autres
    const autresAvant = val.en_avant ? plats.filter(x => x.id !== p.id && x.rubrique_id === val.rubrique_id && x.en_avant) : [];
    const retirerAvant = autresAvant.length && await confirmer(`${autresAvant.map(x => `« ${echap(x.nom)} »`).join(', ')} ${autresAvant.length > 1 ? 'sont déjà encadrés' : 'est déjà encadré'} dans cette rubrique. Un seul encadré attire mieux l'œil : retirer l'encadré de l'autre ?`, 'Oui, un seul encadré');
    // Un article de la caisse choisi comme contenance et déjà présent seul sur la carte : on le regroupe ici
    const doublons = plats.filter(x => x.id !== p.id && val.formats.some(fo => fo.caisse_article_id && fo.caisse_article_id === x.caisse_article_id));
    if (doublons.length && !await confirmer(`${doublons.map(x => `« ${echap(x.nom)} »`).join(', ')} ${doublons.length > 1 ? 'sont déjà des lignes' : 'est déjà une ligne'} de la carte. Les regrouper ici ? (${doublons.length > 1 ? 'elles seront retirées' : 'elle sera retirée'} de la liste)`, 'Regrouper')) return;
    try {
      if (nouveau) {
        val.ordre = Math.max(0, ...plats.filter(x => x.rubrique_id === val.rubrique_id).map(x => x.ordre)) + 1;
        await ecrire(sb.from('carte_plats').insert(val));
      } else {
        if (viaCaisse && prixCaisse !== Number(prixDe(p))) await rpc('carte_prix_changer', { p_plat: p.id, p_detail: '', p_prix: prixCaisse });   // avant le reste : un refus n'enregistre rien
        await ecrire(sb.from('carte_plats').update(val).eq('id', p.id));
      }
      for (const x of doublons) await ecrire(sb.from('carte_plats').delete().eq('id', x.id));
      if (retirerAvant) for (const x of autresAvant) await ecrire(sb.from('carte_plats').update({ en_avant: false }).eq('id', x.id));
      m.fermer(); await charger(); rendre(); toast('Enregistré');
    } catch (ex) { toast(/en_avant/.test(ex.message) ? 'Mise à jour de la base à faire : exécuter supabase/carte_v4.sql.' : ex.message, true); }
  });
  m.el.querySelectorAll('[data-ordre]').forEach(b => b.addEventListener('click', async () => {
    const liste = plats.filter(x => x.rubrique_id === p.rubrique_id);
    const i = liste.findIndex(x => x.id === p.id);
    try { await echanger('carte_plats', liste, i, i + Number(b.dataset.ordre)); rendre(); toast('Déplacé'); }
    catch (ex) { toast(ex.message, true); }
  }));
  m.el.querySelector('[data-suppr]')?.addEventListener('click', async () => {
    if (!await confirmer(`Supprimer « ${echap(p.nom)} » de la carte ?`, 'Supprimer', true)) return;
    try { await ecrire(sb.from('carte_plats').delete().eq('id', p.id)); m.fermer(); await charger(); rendre(); }
    catch (ex) { toast(ex.message, true); }
  });
}

// ====================================================================== Vue « QR et papier »
function vuePartager() {
  const url = lienPublic();
  $('#vue-partager').innerHTML = `
    <h2>QR code et version papier</h2>
    <div class="carte etat-pub ${R.publiee ? 'en-ligne' : ''}">
      <div><b>${R.publiee ? '● La carte est en ligne' : '○ La carte n\'est pas encore en ligne'}</b>
        <p class="small muted">${R.publiee ? 'Les clients qui scannent le QR code voient la carte, toujours à jour.' : 'Vérifie l\'aperçu, puis mets-la en ligne : le QR code fonctionnera tout de suite.'}</p></div>
      <button class="btn ${R.publiee ? '' : 'primary'}" data-a="publier">${R.publiee ? 'Retirer' : 'Mettre en ligne'}</button>
    </div>
    <div class="deux-blocs">
      <div class="carte">
        <h3>QR code des tables</h3>
        <div class="qr">${qrSvg(url)}</div>
        <p class="lien-public">${echap(url)}</p>
        <div class="actions gauche">
          <button class="btn primary" data-a="imprimer-qr">🖨 Imprimer les QR des tables</button>
          <button class="btn" data-a="copier">Copier le lien</button>
          <button class="btn" data-a="voir">Voir la page client</button>
        </div>
        <p class="small muted">Une feuille A4 = 4 chevalets à découper. Le QR ne change jamais : quand tu modifies la carte ou un prix dans la caisse, la page des clients se met à jour toute seule, sans réimprimer.</p>
      </div>
      <div class="carte">
        <h3>Carte papier</h3>
        <p>La même carte, mise en page sur une feuille A4 (deux colonnes, texte ajusté pour tenir sur une page), avec les mentions obligatoires.</p>
        <div class="actions gauche">
          <button class="btn primary" data-a="papier">🖨 Imprimer la carte papier</button>
          <button class="btn" data-a="apercu">👁 Aperçu client</button>
        </div>
        <p class="small muted">Astuce : dans la fenêtre d'impression, choisis « Enregistrer en PDF » pour l'envoyer à un imprimeur ou l'afficher en vitrine (l'affichage des prix à l'extérieur est obligatoire).</p>
      </div>
    </div>`;
}
$('#vue-partager').addEventListener('click', async e => {
  const b = e.target.closest('[data-a]'); if (!b) return;
  const url = lienPublic();
  try {
    switch (b.dataset.a) {
      case 'publier': {
        const vinsKO = alertes().filter(x => genreDe(x.p) === 'vins');
        if (!R.publiee && vinsKO.length) return toast(`${vinsKO.length} vin${vinsKO.length > 1 ? 's' : ''} sans les mentions obligatoires (catégorie, appellation, contenance) : complète-les dans « Ma carte » avant la mise en ligne.`, true);
        if (!R.publiee && alertes().length && !await confirmer(`Il reste ${alertes().length} point(s) à vérifier dans « Ma carte » (prix, allergènes ou origine des viandes). Mettre en ligne quand même ?`, 'Mettre en ligne')) return;
        R = await ecrire(sb.from('carte_reglages').update({ publiee: !R.publiee }).eq('owner_id', R.owner_id).select().single());
        toast(R.publiee ? 'La carte est en ligne' : 'La carte n\'est plus en ligne'); return rendre();
      }
      case 'copier': await navigator.clipboard.writeText(url); return toast('Lien copié');
      case 'voir': return window.open(url, '_blank');
      case 'apercu': return window.open('voir.html?apercu=1', '_blank');
      case 'papier': return window.open('voir.html?apercu=1&papier=1', '_blank');
      case 'imprimer-qr': {
        if (!R.publiee) toast('Pense à mettre la carte en ligne pour que le QR fonctionne', true);
        const chevalet = `<div class="chevalet"><p class="ch-titre">${echap(R.titre)}</p><p class="ch-texte">Scannez pour voir la carte</p>${qrSvg(url, 8)}<p class="ch-petit">Allergènes, origines et prix : tout est sur la carte</p></div>`;
        $('#print').innerHTML = `<div class="feuille-qr">${chevalet.repeat(4)}</div>`;
        setTimeout(() => print(), 100);
      }
    }
  } catch (ex) { toast(ex.message, true); }
});

// ====================================================================== Vue « Réglages »
function vueReglages() {
  $('#vue-reglages').innerHTML = `
    <h2>Réglages</h2>
    <form class="carte" id="form-reglages">
      <label>Nom en haut de la carte<input name="titre" maxlength="60" required value="${echap(R.titre)}"></label>
      <label>Sous-titre<input name="sous_titre" maxlength="80" value="${echap(R.sous_titre)}" placeholder="Bistrot, cuisine de marché…"></label>
      <label>Adresse (en bas de la carte)<input name="adresse" maxlength="120" value="${echap(R.adresse)}"></label>
      <label>Mention des prix <small class="muted">(obligatoire)</small><input name="mention_prix" maxlength="200" required value="${echap(R.mention_prix)}"></label>
      <label>Origine des viandes pour toute la carte <small class="muted">(si c'est la même partout)</small><input name="mention_viandes" maxlength="300" value="${echap(R.mention_viandes)}" placeholder="Ex. : toutes nos viandes sont nées, élevées et abattues en France"></label>
      <label>Mot libre en bas de la carte<textarea name="mention_libre" rows="2" maxlength="400" placeholder="Ex. : carte de saison, selon le marché">${echap(R.mention_libre)}</textarea></label>
      ${moi.caisse ? `<label class="case"><input type="checkbox" name="suivre_caisse" ${R.suivre_caisse ? 'checked' : ''}> Les prix et la disponibilité suivent la caisse</label>` : ''}
      <label>Adresse de la page client<span class="adresse-saisie"><small>…/carte/voir.html?c=</small><input name="lien" maxlength="40" required pattern="[a-z0-9-]{4,40}" value="${echap(R.lien)}"></span></label>
      <p class="small muted">Lettres minuscules, chiffres et tirets. Attention : la changer rend les QR déjà imprimés inutilisables.</p>
      <div class="actions"><button class="btn primary">Enregistrer</button></div>
    </form>
    <div class="carte">
      <h3>Mise en forme du texte</h3>
      <p class="small muted">Police, taille, couleur, italique, gras… pour chaque sorte de ligne (nom des plats, prix, descriptions…).
        S'applique à toutes tes cartes, principale et spéciales, sur téléphone et sur papier.</p>
      <p class="small">${Object.keys(R.typo || {}).length ? '✓ Réglages personnalisés en place.' : 'Pour l\'instant : le texte du style choisi.'}</p>
      <button class="btn primary" id="btn-typo">Régler le texte</button>
    </div>
    <button class="btn ghost" id="btn-deconnexion">Me déconnecter</button>`;
  $('#btn-typo').addEventListener('click', reglerTexte);
  $('#form-reglages').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target;
    const lien = f.lien.value.trim().toLowerCase();
    if (lien !== R.lien && !await confirmer('Changer l\'adresse de la page client ? Les QR codes déjà imprimés ne fonctionneront plus.', 'Changer')) return;
    const v = { titre: f.titre.value.trim(), sous_titre: f.sous_titre.value.trim(), adresse: f.adresse.value.trim(),
      mention_prix: f.mention_prix.value.trim(), mention_viandes: f.mention_viandes.value.trim(), mention_libre: f.mention_libre.value.trim(), lien };
    if (f.suivre_caisse) v.suivre_caisse = f.suivre_caisse.checked;
    try { R = await ecrire(sb.from('carte_reglages').update(v).eq('owner_id', R.owner_id).select().single()); toast('Enregistré'); }
    catch (ex) { toast(ex.message, true); }
  });
  $('#btn-deconnexion').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });
}

// ====================================================================== Assistant (IA gratuite du Worker Cloudflare de Brigade)
async function demanderIA(consigne, images = []) {
  const s = (await sb.auth.getSession()).data.session;
  if (!s) throw new Error('Session expirée, reconnecte-toi.');
  let r;
  try {
    r = await fetch(CONFIG.iaUrl || `${CONFIG.supabaseUrl}/functions/v1/brigade-ia`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey, Authorization: `Bearer ${s.access_token}` },
      body: JSON.stringify({ prompt: consigne, images: images.map(({ type, data }) => ({ type, data })) }),
    });
  } catch { throw new Error('Pas de connexion internet.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erreur || 'L\'assistant ne répond pas pour le moment.');
  return String(j.texte || '').trim();
}
function lireJSON(t) {
  const x = String(t || '').replace(/```(?:json)?/gi, '').trim();
  try { return JSON.parse(x); } catch {}
  const i = x.indexOf('{'), j = x.lastIndexOf('}');
  if (i >= 0 && j > i) { try { return JSON.parse(x.slice(i, j + 1)); } catch {} }
  throw new Error('Réponse de l\'assistant illisible, réessaie.');
}
const REGLES_CARTE = `Règles obligatoires (droit français, carte de restaurant) :
- Ne jamais inventer d'ingrédient, de prix, de provenance ou de label (« fait maison », « bio », AOC…) qui n'est pas dans les informations données.
- Pas de superlatifs trompeurs (« le meilleur de Lyon »).
- Boissons alcoolisées (loi Évin) : rester factuel (origine, cépage, goût), sans les associer à la fête, à la réussite ou à la séduction.
- Les allergènes ne sont jamais écrits dans le texte : le restaurateur les renseigne lui-même plat par plat.
- Français simple, appétissant, sans fautes.`;
// Règles de présentation d'une carte (menu engineering : études Cornell, suivi du regard, pratiques des cartes de restaurant)
const REGLES_PRESENTATION = `Règles de présentation d'une carte (à respecter dans tous tes choix) :
- Le client lit une carte en moins de 2 minutes, en diagonale : sur une page, le regard va d'abord au milieu, puis en haut à droite, puis en haut à gauche. Sur papier, le haut de la page et le haut de la colonne de droite sont les zones vues en premier ; sur téléphone, le haut de chaque rubrique.
- Dans chaque rubrique, le client retient surtout les 2 premiers et le dernier plat : les plats que le restaurant veut vendre (meilleure marge, plat signature) vont en 1re ou 2e position.
- Un encadré attire le regard : 1 plat encadré par rubrique au plus, sinon l'effet disparaît.
- 5 à 7 plats par rubrique au plus : au-delà, le client hésite et prend le moins cher.
- Pas de colonne de prix, pas de pointillés entre le plat et le prix, pas de tri par prix : le prix suit la description, discret (même taille ou plus petit que le nom, jamais en couleur vive). Sans le signe € quand la mention en bas de carte dit déjà « prix en euros ».
- Les noms et descriptions donnent envie (produit, origine, cuisson, producteur), sans rien inventer.
- Lisibilité d'abord : texte foncé sur fond clair (ou l'inverse) avec un fort contraste, 2 polices au plus, descriptions jamais minuscules, des titres de rubriques bien visibles.
- Ordre logique : entrées, plats, desserts, puis boissons et vins.`;
const contexteResto = () => `Restaurant : ${R.titre}${R.sous_titre ? ' (' + R.sous_titre + ')' : ''}, ${R.adresse || 'Lyon'}.`;
const styleDe = mp => STYLES[mp?.style] || (mp?.style === 'perso' && mp.couleurs) ? mp.style : 'bistrot';
function choixStyles(actuel, perso = null) {
  const liste = { ...(perso?.couleurs ? { perso: { nom: 'Ma carte', texte: 'Les couleurs de ton inspiration.', couleurs: [perso.couleurs.fond, perso.couleurs.texte, perso.couleurs.accent] } } : {}), ...STYLES };
  return `<div class="styles">${Object.entries(liste).map(([k, x]) => `<button type="button" class="style-choix ${k === actuel ? 'actif' : ''}" data-style="${k}">
    <span class="nuancier">${x.couleurs.map(c => `<i style="background:${c}"></i>`).join('')}</span><b>${x.nom}</b><small>${x.texte}</small></button>`).join('')}</div>`;
}

// ---------------------------------------------------------------------- Assistant de mise en page (carte principale)
function assistantCarte() {
  const mp = R.mise_en_page || {};
  let style = styleDe(mp), colonnes = Number(mp.colonnes) === 1 ? 1 : 2;
  const m = modale(`
    <div class="titre-ligne"><h3>✦ Assistant mise en page</h3><button type="button" class="btn ghost" data-fermer>Fermer</button></div>
    <p class="small muted">Choisis un style pour la page des clients et la carte papier, ou demande conseil à l'assistant : il propose un style,
      l'ordre des rubriques et des descriptions plus appétissantes. Tu coches ce que tu gardes.</p>
    <h4>Style</h4>${choixStyles(style, R.mise_en_page)}
    <label class="case"><input type="checkbox" name="une" ${colonnes === 1 ? 'checked' : ''}> Carte papier sur une seule colonne (petites cartes)</label>
    <h4>Présentation des prix</h4>
    <label class="case"><input type="checkbox" name="points" ${mp.points ? 'checked' : ''}> <span>Pointillés entre le plat et le prix <small class="muted">(déconseillé : ils mènent l'œil vers le prix)</small></span></label>
    <label class="case"><input type="checkbox" name="euro" ${mp.euro ? 'checked' : ''}> <span>Signe « € » après chaque prix <small class="muted">(déconseillé ; sans lui, la mention « prix en euros » du bas de carte reste obligatoire et suffit)</small></span></label>
    <div class="actions gauche">
      <button type="button" class="btn primary" data-appliquer-style>Appliquer ce style</button>
      <button type="button" class="btn" data-voir>👁 Voir le résultat</button>
      <button type="button" class="btn ia" data-conseil>✦ Demander conseil à l'assistant</button>
    </div>
    <p class="erreur" data-err></p>
    <div data-props></div>`, 'large');
  const err = m.el.querySelector('[data-err]');
  m.el.querySelector('.styles').addEventListener('click', e => {
    const b = e.target.closest('[data-style]'); if (!b) return;
    style = b.dataset.style; m.el.querySelectorAll('[data-style]').forEach(x => x.classList.toggle('actif', x === b));
  });
  const enregistrerStyle = async () => {
    colonnes = m.el.querySelector('[name=une]').checked ? 1 : 2;
    const mp2 = { ...(R.mise_en_page || {}), style, colonnes };
    if (m.el.querySelector('[name=points]').checked) mp2.points = 1; else delete mp2.points;
    if (m.el.querySelector('[name=euro]').checked) mp2.euro = 1; else delete mp2.euro;
    R = await ecrire(sb.from('carte_reglages').update({ mise_en_page: mp2 }).eq('owner_id', R.owner_id).select().single());
  };
  m.el.querySelector('[data-appliquer-style]').addEventListener('click', async () => {
    try { await enregistrerStyle(); toast(`Style « ${STYLES[style]?.nom || 'Ma carte'} » appliqué`); } catch (ex) { err.textContent = ex.message; }
  });
  m.el.querySelector('[data-voir]').addEventListener('click', async () => {
    try { await enregistrerStyle(); window.open('voir.html?apercu=1', '_blank'); } catch (ex) { err.textContent = ex.message; }
  });
  m.el.querySelector('[data-conseil]').addEventListener('click', async e => {
    const b = e.target; err.textContent = ''; b.disabled = true; b.textContent = 'L\'assistant regarde ta carte…';
    try {
      const visibles = rubriques.filter(r => r.visible);
      const resume = visibles.map(r => `## ${r.nom} (${GENRES[r.genre || 'cuisine'].split(' (')[0]})\n` + plats.filter(p => p.rubrique_id === r.id && p.visible && !retireEnCaisse(p))
        .map(p => `- ${p.nom}${p.en_avant ? ' [ENCADRÉ]' : ''}${p.description ? ' : ' + p.description : ''}${prixDe(p) != null ? ' — ' + prixDe(p) + ' €' : ''}`).join('\n')).join('\n');
      const consigne = `${contexteResto()}
Voici la carte actuelle (rubriques dans l'ordre, puis les plats et leur description) :
${resume || '(vide)'}
Styles possibles : ${Object.entries(STYLES).map(([k, x]) => `${k} = ${x.texte}`).join(' ; ')}. Style actuel : ${style}.
Conseille le restaurateur pour la mise en page :
1. le style le plus adapté et s'il faut une ou deux colonnes sur papier ;
2. le meilleur ordre des rubriques pour un client (entrées avant plats, desserts, puis boissons et vins…) ;
3. pour 12 plats au plus QUI ONT DÉJÀ une description, une description plus appétissante de 100 caractères au plus, en gardant exactement les mêmes ingrédients ;
4. 3 à 5 conseils courts et concrets tirés des règles de présentation ci-dessous, appliqués à CETTE carte (nombre de plats, place des plats encadrés, lisibilité…) ;
5. pour les rubriques de cuisine sans plat [ENCADRÉ], au plus un plat à proposer d'encadrer (plat signature ou qui se prête à être mis en avant), sans inventer de marge.
${REGLES_CARTE}
${REGLES_PRESENTATION}
Réponds uniquement avec un objet JSON : {"style": "...", "colonnes": 1 ou 2, "pourquoi": "une phrase", "ordre_rubriques": ["noms exacts"], "descriptions": [{"nom": "nom exact du plat", "description": "..."}], "conseils": ["..."], "a_encadrer": [{"nom": "nom exact du plat", "pourquoi": "courte raison"}]}`;
      const x = lireJSON(await demanderIA(consigne));
      const props = [];
      if (STYLES[x.style] && R.mise_en_page?.style !== 'perso' && (x.style !== styleDe(R.mise_en_page) || (Number(x.colonnes) === 1) !== (Number(R.mise_en_page?.colonnes) === 1)))
        props.push({ type: 'style', style: x.style, colonnes: Number(x.colonnes) === 1 ? 1 : 2,
          html: `Style <ins>${STYLES[x.style].nom}</ins>${Number(x.colonnes) === 1 ? ', une colonne sur papier' : ''}${x.pourquoi ? ` — <small>${echap(x.pourquoi)}</small>` : ''}` });
      const ordre = (x.ordre_rubriques || []).map(n => visibles.find(r => r.nom.toLowerCase() === String(n).toLowerCase())).filter(Boolean);
      const complet = [...new Set([...ordre, ...visibles])];
      if (complet.some((r, i) => r !== visibles[i])) props.push({ type: 'ordre', liste: complet, html: `Ordre des rubriques : <ins>${complet.map(r => echap(r.nom)).join(' › ')}</ins>` });
      for (const d of (x.descriptions || []).slice(0, 12)) {
        const cand = plats.filter(p => p.nom.toLowerCase() === String(d.nom || '').toLowerCase() && p.description);
        const nouvelle = String(d.description || '').trim().slice(0, 200);
        if (cand.length === 1 && nouvelle && nouvelle !== cand[0].description)
          props.push({ type: 'desc', plat: cand[0], texte: nouvelle, html: `<b>${echap(cand[0].nom)}</b> : <del>${echap(cand[0].description)}</del><br><ins>${echap(nouvelle)}</ins>` });
      }
      // Plats encadrés : en tête de leur rubrique (règle sûre, sans IA) ; suggestions d'encadré de l'assistant (à confirmer)
      for (const r of visibles) {
        const liste = plats.filter(p => p.rubrique_id === r.id && p.visible && !retireEnCaisse(p));
        liste.filter(p => p.en_avant && liste.indexOf(p) > 1).forEach(p => props.push({ type: 'tete', plat: p, rub: r,
          html: `Placer <b>${echap(p.nom)}</b> (encadré) <ins>en haut de « ${echap(r.nom)} »</ins> — <small>le regard arrive d'abord sur les premiers plats</small>` }));
      }
      for (const e of (Array.isArray(x.a_encadrer) ? x.a_encadrer : []).slice(0, 8)) {
        const cand = plats.filter(p => p.nom.toLowerCase() === String(e.nom || '').toLowerCase() && p.visible);
        if (cand.length !== 1 || genreDe(cand[0]) !== 'cuisine' || plats.some(p => p.rubrique_id === cand[0].rubrique_id && p.en_avant) || props.some(q => q.type === 'encadrer' && q.plat.rubrique_id === cand[0].rubrique_id)) continue;
        props.push({ type: 'encadrer', plat: cand[0], coche: false, html: `Encadrer <ins>${echap(cand[0].nom)}</ins> et le mettre en haut de sa rubrique${e.pourquoi ? ` — <small>${echap(String(e.pourquoi).slice(0, 160))}</small>` : ''}<br><small class="muted">À cocher seulement si c'est un plat que tu veux vendre (bonne marge).</small>` });
      }
      const conseils = (x.conseils || []).slice(0, 6).map(c => String(c).slice(0, 300));
      const zone = m.el.querySelector('[data-props]');
      zone.innerHTML = `${conseils.length ? `<h4>Conseils</h4><ul class="conseils-ia">${conseils.map(c => `<li>${echap(c)}</li>`).join('')}</ul>` : ''}
        ${props.length ? `<h4>Propositions <small class="muted">(décoche ce que tu ne veux pas)</small></h4>
          <div class="propositions">${props.map((p, i) => `<label class="proposition"><input type="checkbox" data-prop="${i}" ${p.coche === false ? '' : 'checked'}><span>${p.html}</span></label>`).join('')}</div>
          <p class="small muted">Relis bien les descriptions : elles doivent rester exactes (ingrédients, allergènes).</p>
          <div class="actions"><button type="button" class="btn primary" data-garder>Appliquer la sélection</button></div>`
        : '<p class="ok-carte">✓ L\'assistant n\'a rien à changer : ta carte est bien rangée.</p>'}`;
      zone.querySelector('[data-garder]')?.addEventListener('click', async () => {
        try {
          const choisis = props.filter((_, i) => zone.querySelector(`[data-prop="${i}"]`).checked);
          for (const p of choisis) {
            if (p.type === 'style') R = await ecrire(sb.from('carte_reglages').update({ mise_en_page: { ...(R.mise_en_page || {}), style: p.style, colonnes: p.colonnes } }).eq('owner_id', R.owner_id).select().single());
            if (p.type === 'ordre') {
              const tout = [...p.liste, ...rubriques.filter(r => !p.liste.includes(r))];
              await Promise.all(tout.map((r, k) => r.ordre !== k + 1 ? ecrire(sb.from('carte_rubriques').update({ ordre: k + 1 }).eq('id', r.id)) : null));
            }
            if (p.type === 'desc') await ecrire(sb.from('carte_plats').update({ description: p.texte }).eq('id', p.plat.id));
            if (p.type === 'tete' || p.type === 'encadrer') {
              const haut = Math.min(0, ...plats.filter(q => q.rubrique_id === p.plat.rubrique_id).map(q => q.ordre)) - 1;
              await ecrire(sb.from('carte_plats').update({ ordre: haut, ...(p.type === 'encadrer' ? { en_avant: true } : {}) }).eq('id', p.plat.id));
            }
          }
          m.fermer(); await charger(); rendre();
          toast(choisis.length ? `${choisis.length} changement${choisis.length > 1 ? 's' : ''} appliqué${choisis.length > 1 ? 's' : ''} ✓` : 'Rien n\'a été changé');
        } catch (ex) { err.textContent = ex.message; }
      });
    } catch (ex) { err.textContent = ex.message; }
    finally { b.disabled = false; b.textContent = '✦ Redemander conseil'; }
  });
}

// ====================================================================== Cartes spéciales (temporaires, événements)
const TYPES_SP = { evenement: 'Événement (Saint-Valentin, soirée, fête…)', temporaire: 'Carte temporaire (saison, été, semaine spéciale…)' };
const aujourdhui = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
function etatSpeciale(sp) {
  const j = aujourdhui();
  if (sp.au && sp.au < j) return { cl: 'terminee', t: 'Terminée' };
  if (sp.du && sp.du > j) return { cl: 'a-venir', t: sp.publiee ? 'En ligne · à venir' : 'À venir' };
  return { cl: sp.publiee ? 'en-cours' : '', t: sp.publiee ? 'En ligne' : 'Brouillon' };
}
const lienSpeciale = sp => new URL(`voir.html?c=${encodeURIComponent(sp.lien)}`, location.href).href;
const platVide = (x = {}) => ({ nom: String(x.nom || '').slice(0, 60), description: String(x.description || '').slice(0, 200),
  prix: x.prix === null || x.prix === undefined || x.prix === '' || isNaN(Number(x.prix)) ? null : Math.round(Number(x.prix) * 100) / 100,
  detail: String(x.detail || '').slice(0, 40), allergenes: Array.isArray(x.allergenes) ? x.allergenes.filter(a => a in ALLERGENES) : [],
  allergenes_verifies: !!x.allergenes_verifies, fait_maison: !!x.fait_maison, vegetarien: !!x.vegetarien, origine: String(x.origine || '').slice(0, 80),
  vin: x.vin && typeof x.vin === 'object' ? Object.fromEntries(['categorie', 'appellation', 'domaine', 'cuvee', 'millesime', 'couleur', 'cepages', 'region']
    .filter(k => x.vin[k]).map(k => [k, String(x.vin[k]).slice(0, 80)])) : {}, formats: [], en_avant: !!x.en_avant });
const normaliser = rubs => (Array.isArray(rubs) ? rubs : []).slice(0, 20).map(r => ({ nom: String(r.nom || 'Rubrique').slice(0, 40), genre: ['vins', 'boissons'].includes(r.genre) ? r.genre : 'cuisine',
  plats: (Array.isArray(r.plats) ? r.plats : []).slice(0, 20).map(platVide).filter(p => p.nom) }));
function alertesSpeciale(sp) {
  const a = [], formule = sp.formule?.prix;
  for (const r of sp.rubriques || []) for (const p of r.plats || []) {
    const cuisine = !r.genre || r.genre === 'cuisine';
    if (r.genre === 'vins') {
      if (!denominationVin(p.vin)) a.push(`${p.nom} : catégorie et appellation du vin obligatoires`);
      if (!p.detail) a.push(`${p.nom} : contenance obligatoire (12 cl, 75 cl…)`);
    }
    if ((p.prix === null || p.prix === undefined) && !formule) a.push(`${p.nom} : prix manquant (ou prix de la formule)`);
    if (cuisine && !p.allergenes?.length && !p.allergenes_verifies) a.push(`${p.nom} : allergènes à renseigner`);
    if (cuisine && sembleViande(`${p.nom} ${p.description}`) && !p.origine && !R.mention_viandes) a.push(`${p.nom} : origine de la viande à indiquer`);
  }
  return a;
}

function vueSpeciales() {
  const el = $('#vue-speciales');
  el.innerHTML = `
    <div class="titre-ligne"><h2>Cartes spéciales</h2><div class="actions-tete"><button class="btn primary" data-a="sp-nouvelle">＋ Nouvelle carte</button></div></div>
    <p class="aide">Un menu de la Saint-Valentin, une carte d'été, une soirée spéciale… Chaque carte spéciale a son propre QR code et ses dates :
      avant ou après, les clients voient un message à la place. L'assistant peut l'écrire pour toi.</p>
    ${speciales.length ? speciales.map(sp => {
      const e = etatSpeciale(sp), n = (sp.rubriques || []).reduce((t, r) => t + (r.plats || []).length, 0);
      return `<button class="speciale ${e.cl}" data-sp="${sp.id}"><span><b>${echap(sp.nom)}</b>
        <small>${echap(sp.type === 'evenement' ? 'Événement' : 'Carte temporaire')} · ${echap(periodeTexte(sp) || 'sans dates')} · ${n} plat${n > 1 ? 's' : ''}${sp.formule?.prix ? ' · formule ' + echap(prixTexte(sp.formule.prix)) : ''}</small></span>
        <span class="etat-sp ${sp.publiee ? 'ligne' : ''}">${e.t}</span></button>`;
    }).join('') : '<p class="vide">Aucune carte spéciale pour l\'instant.</p>'}`;
}
$('#vue-speciales').addEventListener('click', e => {
  const b = e.target.closest('[data-a], [data-sp]'); if (!b) return;
  if (b.dataset.sp) return editerSpeciale(speciales.find(x => x.id === b.dataset.sp));
  if (b.dataset.a === 'sp-nouvelle') nouvelleSpeciale();
});

function nouvelleSpeciale() {
  const m = modale(`
    <div class="titre-ligne"><h3>Nouvelle carte spéciale</h3><button type="button" class="btn ghost" data-fermer>Fermer</button></div>
    <form>
      <label>Type<select name="type">${Object.entries(TYPES_SP).map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select></label>
      <label>Nom<input name="nom" maxlength="60" required placeholder="Menu de la Saint-Valentin, Carte d'été, Soirée truffe…"></label>
      <div class="deux"><label>Du<input name="du" type="date"></label><label>Au<input name="au" type="date"></label></div>
      <label>Décris-la à l'assistant <small class="muted">(plats, produits, ambiance, prix si tu les connais)</small>
        <textarea name="idee" rows="4" maxlength="1500" placeholder="Ex. : menu en 3 temps à 45 €, entrée, plat, dessert, produits de saison, une option végétarienne. Coupe de crémant en option à 8 €."></textarea></label>
      <p class="small muted">L'assistant propose les plats et les textes. Il ne met des prix que si tu les donnes, et jamais les allergènes : tu les cocheras plat par plat.</p>
      <p class="erreur" data-err></p>
      <div class="actions"><button type="button" class="btn" data-vide>Créer une carte vide</button><button class="btn ia">✦ Créer avec l'assistant</button></div>
    </form>`, 'large');
  const f = m.el.querySelector('form'), err = m.el.querySelector('[data-err]');
  f.nom.focus();
  const creer = async rubs => {
    if (f.du.value && f.au.value && f.au.value < f.du.value) throw new Error('La date de fin est avant la date de début.');
    const ligne = { nom: f.nom.value.trim() || 'Carte spéciale', type: f.type.value, du: f.du.value || null, au: f.au.value || null,
      mise_en_page: { style: f.type.value === 'evenement' ? 'potin' : 'bistrot' }, rubriques: rubs.rubriques || [], formule: rubs.formule || {},
      sous_titre: rubs.sous_titre || '', mention_libre: rubs.mention_libre || '' };
    if (rubs.style && STYLES[rubs.style]) ligne.mise_en_page.style = rubs.style;
    const sp = await ecrire(sb.from('carte_speciales').insert(ligne).select().single());
    m.fermer(); await charger(); allerA('speciales'); editerSpeciale(speciales.find(x => x.id === sp.id) || sp);
  };
  m.el.querySelector('[data-vide]').addEventListener('click', async () => {
    err.textContent = '';
    if (!f.nom.value.trim()) return err.textContent = 'Donne un nom à la carte.';
    try { await creer({ rubriques: [{ nom: 'Entrées', genre: 'cuisine', plats: [] }, { nom: 'Plats', genre: 'cuisine', plats: [] }, { nom: 'Desserts', genre: 'cuisine', plats: [] }] }); }
    catch (ex) { err.textContent = ex.message; }
  });
  f.addEventListener('submit', async e => {
    e.preventDefault(); err.textContent = '';
    if (!f.idee.value.trim()) return err.textContent = 'Décris ta carte en quelques mots pour l\'assistant.';
    const b = f.querySelector('.ia'); b.disabled = true; b.textContent = 'L\'assistant écrit la carte…';
    try {
      const consigne = `${contexteResto()}
Nous sommes le ${aujourdhui()}. Crée une carte spéciale de type « ${TYPES_SP[f.type.value]} » nommée « ${f.nom.value.trim() || 'à proposer'} »${periodeTexte({ du: f.du.value, au: f.au.value }) ? ', ' + periodeTexte({ du: f.du.value, au: f.au.value }).toLowerCase() : ''}.
Ce que veut le restaurateur : """${f.idee.value.trim()}"""
Plats habituels du restaurant, pour t'inspirer du style (ne les recopie pas forcément) : ${plats.filter(p => genreDe(p) === 'cuisine').slice(0, 25).map(p => p.nom).join(', ') || 'aucun'}.
Propose 2 à 6 rubriques de 1 à 7 plats chacune, cohérentes avec la demande et la saison. Pour une formule (menu à prix unique), mets son prix dans "formule" et laisse "prix" à null pour les plats.
${REGLES_CARTE}
${REGLES_PRESENTATION}
- Un prix n'est indiqué que s'il est donné par le restaurateur ; sinon null.
- "vegetarien" à true seulement si le plat ne contient ni viande ni poisson.
Styles possibles : ${Object.keys(STYLES).join(', ')}.
Réponds uniquement avec un objet JSON : {"nom": "...", "sous_titre": "court ou vide", "style": "...", "formule": {"texte": "ex. Entrée, plat et dessert ou vide", "prix": nombre ou null},
"rubriques": [{"nom": "...", "plats": [{"nom": "...", "description": "100 caractères au plus", "prix": nombre ou null, "vegetarien": true ou false, "en_avant": true pour le plat signature de la rubrique (un seul, placé en premier), sinon false}]}], "mention_libre": "phrase courte ou vide"}`;
      const x = lireJSON(await demanderIA(consigne));
      if (!f.nom.value.trim() && x.nom) f.nom.value = String(x.nom).slice(0, 60);
      const formule = { texte: String(x.formule?.texte || '').slice(0, 150), prix: x.formule?.prix != null && !isNaN(Number(x.formule.prix)) ? Number(x.formule.prix) : null };
      const rubsIA = normaliser(x.rubriques).map(r => { const i = r.plats.findIndex(p => p.en_avant);
        const pl = r.plats.map((p, j) => ({ ...p, en_avant: j === i }));
        if (i > 1) pl.unshift(pl.splice(i, 1)[0]);
        return { ...r, plats: pl }; });
      await creer({ rubriques: rubsIA, formule: formule.texte || formule.prix ? formule : {}, sous_titre: String(x.sous_titre || '').slice(0, 80),
        mention_libre: String(x.mention_libre || '').slice(0, 400), style: x.style });
      toast('Carte créée : relis-la et coche les allergènes de chaque plat');
    } catch (ex) { err.textContent = ex.message; }
    finally { b.disabled = false; b.textContent = '✦ Créer avec l\'assistant'; }
  });
}

function editerSpeciale(sp0) {
  if (!sp0) return;
  const sp = JSON.parse(JSON.stringify(sp0));
  sp.rubriques = normaliser(sp.rubriques); sp.formule = sp.formule || {}; sp.mise_en_page = sp.mise_en_page || {};
  let style = styleDe(sp.mise_en_page), modifie = false;
  const m = modale(`
    <div class="titre-ligne"><h3>${echap(sp.nom)}</h3><button type="button" class="btn ghost" data-fermer-sp>Fermer</button></div>
    <form class="ed-sp">
      <div class="deux">
        <label>Nom<input name="nom" maxlength="60" required value="${echap(sp.nom)}"></label>
        <label>Sous-titre<input name="sous_titre" maxlength="80" value="${echap(sp.sous_titre || '')}"></label>
      </div>
      <div class="deux">
        <label>Type<select name="type">${Object.entries(TYPES_SP).map(([k, t]) => `<option value="${k}" ${sp.type === k ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        <div class="deux"><label>Du<input name="du" type="date" value="${sp.du || ''}"></label><label>Au<input name="au" type="date" value="${sp.au || ''}"></label></div>
      </div>
      <div class="deux">
        <label>Formule <small class="muted">(facultatif)</small><input name="formule_texte" maxlength="150" value="${echap(sp.formule.texte || '')}" placeholder="Entrée, plat et dessert"></label>
        <label>Prix de la formule (€)<input name="formule_prix" inputmode="decimal" value="${sp.formule.prix ?? ''}" placeholder="45"></label>
      </div>
      <h4>Style</h4>${choixStyles(style, sp.mise_en_page.couleurs ? sp.mise_en_page : R.mise_en_page)}
      <label class="case"><input type="checkbox" name="une" ${Number(sp.mise_en_page.colonnes) === 1 ? 'checked' : ''}> Carte papier sur une seule colonne</label>
      <h4>Les plats</h4>
      <div data-rubs></div>
      <button type="button" class="btn" data-ajout-rub>＋ Rubrique</button>
      <label>Mot en bas de la carte<textarea name="mention_libre" rows="2" maxlength="400">${echap(sp.mention_libre || '')}</textarea></label>
      <div class="carte">
        <h4 style="margin-top:0">✦ Retoucher avec l'assistant</h4>
        <textarea name="consigne" rows="2" maxlength="600" placeholder="Ex. : ajoute une option végétarienne, raccourcis les descriptions, ajoute un dessert au chocolat…"></textarea>
        <div class="actions gauche"><button type="button" class="btn ia" data-retoucher>✦ Retoucher</button></div>
        <p class="small muted">Les allergènes, origines et « fait maison » déjà cochés sont gardés pour les plats qui restent.</p>
      </div>
      <div data-alertes></div>
      <p class="erreur" data-err></p>
      <div class="actions">
        <button type="button" class="btn danger" data-suppr>Supprimer</button>
        <button type="button" class="btn" data-dupliquer>Dupliquer</button>
        <button type="button" class="btn" data-apercu>👁 Aperçu</button>
        <button type="button" class="btn" data-papier>🖨 Papier</button>
        <button type="button" class="btn" data-qr>🖨 QR des tables</button>
        <button class="btn">Enregistrer</button>
        <button type="button" class="btn primary" data-publier>${sp.publiee ? 'Retirer de la ligne' : 'Mettre en ligne'}</button>
      </div>
    </form>`, 'large');
  const f = m.el.querySelector('form'), err = m.el.querySelector('[data-err]');
  const fermer = async () => {
    if (modifie && await confirmer('Enregistrer les changements avant de fermer ?', 'Enregistrer')) { try { await enregistrer(); } catch (ex) { return toast(ex.message, true); } }
    m.fermer(); await charger(); rendre();
  };
  m.el.querySelector('[data-fermer-sp]').addEventListener('click', fermer);
  m.el.parentElement.addEventListener('click', e => { if (e.target === m.el.parentElement) { e.stopImmediatePropagation(); } }, true);

  // --- Éditeur des rubriques et des plats
  const rendreRubs = () => {
    m.el.querySelector('[data-rubs]').innerHTML = sp.rubriques.map((r, i) => `<div class="ed-rub" data-r="${i}">
      <div class="tete"><input data-champ="rnom" maxlength="40" value="${echap(r.nom)}" aria-label="Nom de la rubrique">
        <select data-genre-rub aria-label="Genre de la rubrique">${Object.entries({ cuisine: 'Cuisine', vins: 'Vins', boissons: 'Boissons' }).map(([k, t]) => `<option value="${k}" ${r.genre === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
        <button type="button" class="icone" data-r-haut ${i ? '' : 'disabled'} aria-label="Monter">↑</button>
        <button type="button" class="icone" data-r-suppr aria-label="Supprimer la rubrique">✕</button></div>
      ${r.plats.map((p, j) => {
        const cuis = r.genre === 'cuisine';
        const manque = [(p.prix === null && !sp.formule.prix) ? 'prix' : '', (cuis && !p.allergenes.length && !p.allergenes_verifies) ? 'allergènes' : '',
          r.genre === 'vins' && !denominationVin(p.vin) ? 'catégorie et appellation' : '', r.genre === 'vins' && !p.detail ? 'contenance' : '',
          (cuis && sembleViande(`${p.nom} ${p.description}`) && !p.origine && !R.mention_viandes) ? 'origine de la viande' : ''].filter(Boolean);
        return `<div class="ed-plat" data-p="${j}">
        <div class="ligne1"><input data-champ="nom" maxlength="60" value="${echap(p.nom)}" placeholder="Nom du plat" aria-label="Nom du plat">
          <input data-champ="prix" inputmode="decimal" value="${p.prix ?? ''}" placeholder="${sp.formule.prix ? 'formule' : 'Prix €'}" aria-label="Prix TTC">
          <button type="button" class="icone" data-p-suppr aria-label="Retirer le plat">✕</button></div>
        <input data-champ="description" maxlength="200" value="${echap(p.description)}" placeholder="Description (facultatif)" aria-label="Description">
        <label class="case petit-avant"><input type="checkbox" data-champ="en_avant" ${p.en_avant ? 'checked' : ''}> ★ Mettre en avant (encadré)</label>
        ${r.genre === 'vins' ? `<div class="vin-sp">
          <select data-champ="vin_categorie" aria-label="Catégorie du vin"><option value="">Catégorie (obligatoire)</option>${Object.entries(CATEGORIES_VIN).map(([k, t]) => `<option value="${k}" ${p.vin.categorie === k ? 'selected' : ''}>${t}</option>`).join('')}</select>
          <input data-champ="vin_appellation" maxlength="80" value="${echap(p.vin.appellation || '')}" placeholder="Appellation (Morgon, Pays d'Oc…)" aria-label="Appellation" ${['vdf', 'ue'].includes(p.vin.categorie) ? 'disabled' : ''}>
          <input data-champ="detail" maxlength="40" value="${echap(p.detail)}" placeholder="Contenance (obligatoire)" aria-label="Contenance">
          <input data-champ="vin_domaine" maxlength="80" value="${echap(p.vin.domaine || '')}" placeholder="Domaine (facultatif)" aria-label="Domaine">
          <input data-champ="vin_millesime" maxlength="4" inputmode="numeric" value="${echap(p.vin.millesime || '')}" placeholder="Millésime" aria-label="Millésime">
          <p class="small muted">${denominationVin(p.vin) ? `Sur la carte : <b>${echap(denominationVin(p.vin))}</b> · ` : ''}« Contient des sulfites » est écrit d'office.</p></div>` : ''}
        <details ${cuis ? '' : 'hidden'}><summary>Allergènes : ${p.allergenes.length ? p.allergenes.map(a => ALLERGENES[a]).join(', ') : p.allergenes_verifies ? 'aucun (vérifié)' : '<span class="manque">à renseigner</span>'}
          · ${p.fait_maison ? 'fait maison' : ''}${p.vegetarien ? ' végétarien' : ''}${p.origine ? ' · ' + echap(p.origine) : ''}</summary>
          <div class="grille-allerg">${Object.entries(ALLERGENES).map(([k, t]) => `<label class="puce-case"><input type="checkbox" data-allerg="${k}" ${p.allergenes.includes(k) ? 'checked' : ''}><span>${picto(k, t)}${t}</span></label>`).join('')}</div>
          <div class="options"><label><input type="checkbox" data-champ="allergenes_verifies" ${p.allergenes_verifies ? 'checked' : ''}> Aucun des 14 (vérifié)</label>
            <label><input type="checkbox" data-champ="fait_maison" ${p.fait_maison ? 'checked' : ''}> Fait maison</label>
            <label><input type="checkbox" data-champ="vegetarien" ${p.vegetarien ? 'checked' : ''}> Végétarien</label></div>
          <input data-champ="origine" maxlength="80" value="${echap(p.origine)}" placeholder="Origine de la viande (bœuf, porc, volaille, agneau)" aria-label="Origine de la viande">
        </details>
        ${manque.length ? `<span class="manque">⚠ À compléter : ${manque.join(', ')}</span>` : ''}</div>`;
      }).join('')}
      <button type="button" class="btn ajout" data-p-ajout>＋ Plat</button></div>`).join('');
    const al = alertesSpeciale(sp);
    m.el.querySelector('[data-alertes]').innerHTML = al.length ? `<p class="small" style="color:var(--f-ko)">⚠ ${al.length} point${al.length > 1 ? 's' : ''} à compléter avant la mise en ligne (prix, allergènes, origine des viandes).</p>` : '<p class="ok-carte">✓ Prix, allergènes et origines renseignés.</p>';
  };
  rendreRubs();
  const lirePrix = t => { t = String(t || '').trim().replace(/\s|€/g, '').replace(',', '.'); if (!t) return null; if (!/^\d+(\.\d{1,2})?$/.test(t)) throw new Error('Prix : écris un nombre, par exemple 12,50'); return Number(t); };
  const zr = m.el.querySelector('[data-rubs]');
  zr.addEventListener('input', e => {
    const c = e.target.dataset.champ; if (!c) return;
    modifie = true;
    const r = sp.rubriques[e.target.closest('[data-r]').dataset.r];
    if (c === 'rnom') { r.nom = e.target.value; return; }
    const p = r.plats[e.target.closest('[data-p]').dataset.p];
    if (c === 'prix') { try { p.prix = lirePrix(e.target.value); err.textContent = ''; } catch (ex) { err.textContent = ex.message; } return; }
    if (['nom', 'description', 'origine', 'detail'].includes(c)) p[c] = e.target.value;
    if (c.startsWith('vin_')) { p.vin = { ...p.vin, [c.slice(4)]: e.target.value.trim() }; if (!p.vin[c.slice(4)]) delete p.vin[c.slice(4)]; }
  });
  zr.addEventListener('change', e => {
    const el = e.target, pl = el.closest('[data-p]'); if (!pl) return;
    const p = sp.rubriques[el.closest('[data-r]').dataset.r].plats[pl.dataset.p];
    modifie = true;
    if (el.dataset.allerg) { p.allergenes = el.checked ? [...new Set([...p.allergenes, el.dataset.allerg])] : p.allergenes.filter(a => a !== el.dataset.allerg); if (el.checked) p.allergenes_verifies = false; }
    else if (el.dataset.champ === 'en_avant') { p.en_avant = el.checked; if (el.checked) sp.rubriques[el.closest('[data-r]').dataset.r].plats.forEach(x => { if (x !== p) x.en_avant = false; }); }
    else if (['allergenes_verifies', 'fait_maison', 'vegetarien'].includes(el.dataset.champ)) { p[el.dataset.champ] = el.checked; if (el.dataset.champ === 'allergenes_verifies' && el.checked) p.allergenes = []; }
    else if (el.dataset.champ === 'vin_categorie') { p.vin = { ...p.vin, categorie: el.value }; if (['vdf', 'ue'].includes(el.value)) delete p.vin.appellation; }
    else if (!['vin_appellation', 'detail', 'vin_domaine', 'vin_millesime'].includes(el.dataset.champ)) return;
    const ouvert = [...zr.querySelectorAll('details')].map(d => d.open);
    rendreRubs(); zr.querySelectorAll('details').forEach((d, i) => d.open = ouvert[i]);
  });
  zr.addEventListener('click', e => {
    const rb = e.target.closest('[data-r]'); if (!rb) return;
    const i = Number(rb.dataset.r);
    if (e.target.closest('[data-p-ajout]')) { sp.rubriques[i].plats.push(platVide({ nom: '' })); modifie = true; rendreRubs(); zr.querySelector(`[data-r="${i}"] .ed-plat:last-of-type [data-champ=nom]`)?.focus(); }
    if (e.target.closest('[data-p-suppr]')) { sp.rubriques[i].plats.splice(Number(e.target.closest('[data-p]').dataset.p), 1); modifie = true; rendreRubs(); }
    if (e.target.closest('[data-r-suppr]')) { sp.rubriques.splice(i, 1); modifie = true; rendreRubs(); }
    if (e.target.closest('[data-r-haut]') && i) { [sp.rubriques[i - 1], sp.rubriques[i]] = [sp.rubriques[i], sp.rubriques[i - 1]]; modifie = true; rendreRubs(); }
  });
  m.el.querySelector('[data-ajout-rub]').addEventListener('click', () => { sp.rubriques.push({ nom: 'Nouvelle rubrique', genre: 'cuisine', plats: [] }); modifie = true; rendreRubs(); });
  zr.addEventListener('change', e => {
    if (e.target.dataset.genreRub === undefined) return;
    sp.rubriques[e.target.closest('[data-r]').dataset.r].genre = e.target.value; modifie = true; rendreRubs();
  });
  m.el.querySelector('.styles').addEventListener('click', e => {
    const b = e.target.closest('[data-style]'); if (!b) return;
    style = b.dataset.style; modifie = true; m.el.querySelectorAll('[data-style]').forEach(x => x.classList.toggle('actif', x === b));
  });
  f.addEventListener('input', e => { if (!e.target.closest('[data-rubs]')) modifie = true; if (e.target.name === 'formule_prix') { try { sp.formule.prix = lirePrix(f.formule_prix.value); } catch {} rendreRubs(); } });

  // --- Enregistrer
  async function enregistrer(extra = {}) {
    if (!f.nom.value.trim()) throw new Error('Donne un nom à la carte.');
    if (f.du.value && f.au.value && f.au.value < f.du.value) throw new Error('La date de fin est avant la date de début.');
    const fp = lirePrix(f.formule_prix.value);
    const ligne = { nom: f.nom.value.trim(), sous_titre: f.sous_titre.value.trim(), type: f.type.value, du: f.du.value || null, au: f.au.value || null,
      formule: f.formule_texte.value.trim() || fp !== null ? { texte: f.formule_texte.value.trim(), prix: fp } : {},
      mise_en_page: { ...(style === 'perso' && !sp.mise_en_page.couleurs && R.mise_en_page?.couleurs ? { couleurs: R.mise_en_page.couleurs, titres: R.mise_en_page.titres } : {}), ...sp.mise_en_page, style, colonnes: f.une.checked ? 1 : 2 }, mention_libre: f.mention_libre.value.trim(),
      rubriques: sp.rubriques.map(r => ({ ...r, nom: r.nom.trim() || 'Rubrique', plats: r.plats.filter(p => p.nom.trim()).map(p => ({ ...p, nom: p.nom.trim(), description: p.description.trim(), origine: p.origine.trim() })) })),
      ...extra };
    const x = await ecrire(sb.from('carte_speciales').update(ligne).eq('id', sp.id).select().single());
    Object.assign(sp, x, { rubriques: normaliser(x.rubriques) }); modifie = false;
    return x;
  }
  f.addEventListener('submit', async e => { e.preventDefault(); err.textContent = ''; try { await enregistrer(); rendreRubs(); toast('Enregistré'); } catch (ex) { err.textContent = ex.message; } });
  m.el.querySelector('[data-apercu]').addEventListener('click', async () => { try { await enregistrer(); window.open(`voir.html?apercu=1&s=${sp.id}`, '_blank'); } catch (ex) { err.textContent = ex.message; } });
  m.el.querySelector('[data-papier]').addEventListener('click', async () => { try { await enregistrer(); window.open(`voir.html?apercu=1&s=${sp.id}&papier=1`, '_blank'); } catch (ex) { err.textContent = ex.message; } });
  m.el.querySelector('[data-qr]').addEventListener('click', async () => {
    try { await enregistrer(); } catch (ex) { return err.textContent = ex.message; }
    if (!sp.publiee) toast('Pense à mettre la carte en ligne pour que le QR fonctionne', true);
    const chevalet = `<div class="chevalet"><p class="ch-titre">${echap(sp.nom)}</p><p class="ch-texte">${echap(periodeTexte(sp) || 'Scannez pour voir la carte')}</p>${qrSvg(lienSpeciale(sp), 8)}<p class="ch-petit">Allergènes, origines et prix : tout est sur la carte</p></div>`;
    $('#print').innerHTML = `<div class="feuille-qr">${chevalet.repeat(4)}</div>`;
    setTimeout(() => print(), 100);
  });
  m.el.querySelector('[data-publier]').addEventListener('click', async e => {
    err.textContent = '';
    try {
      if (!sp.publiee) {
        const vinsKO = alertesSpeciale(sp).filter(t => /vin obligatoires|contenance obligatoire/.test(t));
        if (vinsKO.length) return err.textContent = `Avant la mise en ligne, complète les vins : ${vinsKO.join(' ; ')}.`;
        const al = alertesSpeciale(sp);
        if (al.length && !await confirmer(`Il reste ${al.length} point(s) à compléter :<br><small>${al.slice(0, 6).map(echap).join('<br>')}${al.length > 6 ? '<br>…' : ''}</small><br>Mettre en ligne quand même ?`, 'Mettre en ligne')) return;
      }
      await enregistrer({ publiee: !sp.publiee });
      e.target.textContent = sp.publiee ? 'Retirer de la ligne' : 'Mettre en ligne';
      toast(sp.publiee ? `En ligne ${periodeTexte(sp) ? '(' + periodeTexte(sp).toLowerCase() + ')' : ''} · lien : ${lienSpeciale(sp)}` : 'Carte retirée de la ligne');
    } catch (ex) { err.textContent = ex.message; }
  });
  m.el.querySelector('[data-dupliquer]').addEventListener('click', async () => {
    try {
      await enregistrer();
      const { id, lien, cree_le, maj_le, publiee, ...copie } = sp;
      const x = await ecrire(sb.from('carte_speciales').insert({ ...copie, nom: (sp.nom + ' (copie)').slice(0, 60), publiee: false, du: null, au: null }).select().single());
      m.fermer(); await charger(); rendre(); editerSpeciale(speciales.find(s => s.id === x.id) || x); toast('Copie créée : change les dates');
    } catch (ex) { err.textContent = ex.message; }
  });
  m.el.querySelector('[data-suppr]').addEventListener('click', async () => {
    if (!await confirmer(`Supprimer la carte « ${echap(sp.nom)} » ? Son QR code ne fonctionnera plus.`, 'Supprimer', true)) return;
    try { await ecrire(sb.from('carte_speciales').delete().eq('id', sp.id)); m.fermer(); await charger(); rendre(); toast('Carte supprimée'); }
    catch (ex) { err.textContent = ex.message; }
  });

  // --- Retoucher avec l'assistant (garde les allergènes, origines et « fait maison » des plats qui restent)
  m.el.querySelector('[data-retoucher]').addEventListener('click', async e => {
    const b = e.target; err.textContent = '';
    if (!f.consigne.value.trim()) return err.textContent = 'Écris ce que l\'assistant doit changer.';
    b.disabled = true; b.textContent = 'L\'assistant retouche…';
    try {
      const actuelle = { nom: f.nom.value, sous_titre: f.sous_titre.value, formule: { texte: f.formule_texte.value, prix: lirePrix(f.formule_prix.value) },
        rubriques: sp.rubriques.map(r => ({ nom: r.nom, plats: r.plats.map(p => ({ nom: p.nom, description: p.description, prix: p.prix, vegetarien: p.vegetarien })) })),
        mention_libre: f.mention_libre.value };
      const consigne = `${contexteResto()}
Voici une carte spéciale (« ${TYPES_SP[f.type.value]} ») au format JSON :
${JSON.stringify(actuelle)}
Le restaurateur demande : """${f.consigne.value.trim()}"""
Applique seulement cette demande, garde tout le reste identique (mêmes noms de plats quand ils ne changent pas).
${REGLES_CARTE}
${REGLES_PRESENTATION}
- Ne change pas un prix et n'en ajoute pas, sauf si le restaurateur le demande avec le montant.
Réponds uniquement avec le JSON complet modifié, même forme : {"nom", "sous_titre", "formule": {"texte", "prix"}, "rubriques": [{"nom", "plats": [{"nom", "description", "prix", "vegetarien"}]}], "mention_libre"}`;
      const x = lireJSON(await demanderIA(consigne));
      const anciens = new Map(sp.rubriques.flatMap(r => r.plats).map(p => [p.nom.trim().toLowerCase(), p]));
      sp.rubriques = normaliser(x.rubriques).map(r => ({ ...r, plats: r.plats.map(p => {
        const a = anciens.get(p.nom.trim().toLowerCase());
        return a ? { ...p, allergenes: a.allergenes, allergenes_verifies: a.allergenes_verifies, fait_maison: a.fait_maison, origine: a.origine, en_avant: a.en_avant, vin: a.vin, detail: a.detail,
          prix: p.prix ?? a.prix, vegetarien: p.vegetarien } : p;
      }) }));
      if (x.nom) f.nom.value = String(x.nom).slice(0, 60);
      if (typeof x.sous_titre === 'string') f.sous_titre.value = x.sous_titre.slice(0, 80);
      if (x.formule && typeof x.formule === 'object') {
        f.formule_texte.value = String(x.formule.texte || '').slice(0, 150);
        if (x.formule.prix != null && !isNaN(Number(x.formule.prix))) f.formule_prix.value = String(x.formule.prix).replace('.', ',');
      }
      if (typeof x.mention_libre === 'string') f.mention_libre.value = x.mention_libre.slice(0, 400);
      try { sp.formule.prix = lirePrix(f.formule_prix.value); } catch {}
      modifie = true; f.consigne.value = ''; rendreRubs();
      toast('Retouché : relis, puis « Enregistrer »');
    } catch (ex) { err.textContent = ex.message; }
    finally { b.disabled = false; b.textContent = '✦ Retoucher'; }
  });
}

// ====================================================================== Inspiration (image d'une carte qui plaît → mises en page pour MA carte)
// L'image sert seulement à l'assistant (même IA gratuite que Brigade) : elle n'est ni enregistrée ni publiée.
let pdfLib = null;
function chargerPdf() {
  if (pdfLib) return Promise.resolve(pdfLib);
  return new Promise((ok, ko) => {
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
    s.onload = () => { try { window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js'; pdfLib = window.pdfjsLib; ok(pdfLib); } catch (e) { ko(e); } };
    s.onerror = () => ko(new Error('Lecture des PDF impossible (pas de connexion ?).'));
    document.head.appendChild(s);
  });
}
// Chaque page devient une image JPEG d'au plus 1 600 px (6 pages au total : limite du lecteur)
async function enImages(fichiers) {
  const toile = async source => {
    const c = document.createElement('canvas');
    const k = Math.min(1, 1600 / Math.max(source.width, source.height));
    c.width = Math.round(source.width * k); c.height = Math.round(source.height * k);
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(source, 0, 0, c.width, c.height);
    const b = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
    return { type: 'image/jpeg', data: await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(',')[1]); fr.readAsDataURL(b); }), apercu: URL.createObjectURL(b) };
  };
  const out = [];
  for (const f of fichiers) {
    if (out.length >= 6) break;
    if (/pdf$/i.test(f.type) || /\.pdf$/i.test(f.name || '')) {
      const lib = await chargerPdf(), doc = await lib.getDocument({ data: await f.arrayBuffer() }).promise;
      for (let i = 1; i <= doc.numPages && out.length < 6; i++) {
        const pg = await doc.getPage(i), vp = pg.getViewport({ scale: 2 }), c = document.createElement('canvas');
        c.width = vp.width; c.height = vp.height;
        await pg.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
        out.push(await toile(c));
      }
    } else if (/^image\//.test(f.type) || /\.(jpe?g|png|webp|heic)$/i.test(f.name || '')) {
      out.push(await toile(await createImageBitmap(f)));
    }
  }
  return out;
}
const hexOk = h => /^#[0-9a-f]{6}$/i.test(String(h || '').trim()) ? String(h).trim().toLowerCase() : null;
function luminance(h) {
  const v = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
}
const contraste = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
// Style « Ma carte » à partir des couleurs de l'inspiration ; on garantit un texte bien lisible (contraste ≥ 4,5)
function stylePerso(s = {}) {
  let fond = hexOk(s.fond) || '#f5efe4', texte = hexOk(s.texte) || '#1f2a24', accent = hexOk(s.accent) || '#c8a45c';
  if (contraste(fond, texte) < 4.5) texte = luminance(fond) > 0.35 ? '#1a1a1a' : '#f4f1ea';
  const titres = ['serif', 'manuscrit', 'sans'].includes(s.titres) ? s.titres : 'serif';
  return { style: 'perso', couleurs: { fond, texte, accent }, titres };
}

function apercuStyle(c) {
  return `<span class="nuancier mini"><i style="background:${c.fond}"></i><i style="background:${c.texte}"></i><i style="background:${c.accent}"></i></span>`;
}

// Réglages du texte proposés par l'assistant, rendus sûrs : polices connues (2 au plus), tailles lisibles,
// couleurs lisibles sur le fond, prix jamais plus voyants que le nom du plat.
function typoSure(t = {}, fond = '#ffffff') {
  const out = {}, polices = [];
  for (const k of Object.keys(LIGNES_TYPO)) {
    const x = t?.[k]; if (!x || typeof x !== 'object') continue;
    const o = {};
    if (x.police && POLICES[x.police]) {
      if (polices.includes(x.police) || polices.length < 2) { o.police = x.police; if (!polices.includes(x.police)) polices.push(x.police); }
    }
    const mini = ['description', 'infos'].includes(k) ? 0.9 : 0.8;
    let taille = Number(x.taille);
    if (taille && !isNaN(taille)) { taille = Math.round(Math.min(1.6, Math.max(mini, taille)) * 20) / 20; if (taille !== 1) o.taille = taille; }
    for (const c of ['italique', 'gras', 'majuscules']) if (x[c] === 'oui' || x[c] === 'non') o[c] = x[c];
    const coul = hexOk(x.couleur);
    if (coul && k !== 'prix' && contraste(coul, fond) >= (['titre', 'rubrique'].includes(k) ? 3 : 4.5)) o.couleur = coul;
    if (Object.keys(o).length) out[k] = o;
  }
  // Le prix suit le nom, sans le dépasser
  const tNom = out.nom?.taille || 1;
  if ((out.prix?.taille || 1) > tNom) { out.prix = { ...(out.prix || {}), taille: tNom }; if (out.prix.taille === 1) delete out.prix.taille; }
  if (out.prix?.gras === 'oui' && out.nom?.gras !== 'oui') delete out.prix.gras;
  if (out.prix && !Object.keys(out.prix).length) delete out.prix;
  return out;
}

function inspiration() {
  let props = [], choix = 0, images = [];
  const m = modale(`
    <div class="titre-ligne"><h3>🎨 Inspiration</h3><button type="button" class="btn ghost" data-fermer>Fermer</button></div>
    <div class="typo-grille">
      <div class="typo-reglages">
        <p class="small muted">Une carte qui te plaît (autre restaurant, photo, Pinterest, ardoise…) : l'assistant s'inspire de son <b>allure</b> (couleurs, polices, titres)
          et te propose 3 mises en page pour <b>ta</b> carte, avec tes plats. Il ne reprend ni le texte, ni le logo, ni les dessins, et suit les règles d'une carte qui vend
          (lecture en diagonale, prix discrets, lisibilité).</p>
        <label class="btn primary grand" style="cursor:pointer;text-align:center">📷 Choisir une ou plusieurs images<input type="file" accept="image/*,application/pdf" multiple hidden data-fichiers></label>
        <div class="apercus-import" data-apercus></div>
        <label>Ce que tu aimes dedans <small class="muted">(facultatif)</small><textarea name="aime" rows="2" maxlength="300" placeholder="Ex. : les couleurs, le côté rétro, les titres en majuscules…"></textarea></label>
        <button type="button" class="btn ia grand" data-lancer disabled>✦ Me proposer des mises en page</button>
        <p class="small muted" data-etat></p>
        <p class="erreur" data-err></p>
        <div data-props></div>
      </div>
      <div class="typo-apercu" hidden>
        <div class="puces"><button type="button" class="puce actif" data-mode="tel">Téléphone</button><button type="button" class="puce" data-mode="papier">Papier A4</button></div>
        <div class="cadre-apercu"><iframe title="Aperçu de la proposition" src="about:blank"></iframe></div>
        <p class="small muted">Aperçu avec tes plats. Rien n'est changé tant que tu n'appliques pas.</p>
      </div>
    </div>`, 'large typo inspiration');
  const err = m.el.querySelector('[data-err]'), etat = m.el.querySelector('[data-etat]'), lancer = m.el.querySelector('[data-lancer]');
  const cadre = m.el.querySelector('iframe'), zoneApercu = m.el.querySelector('.typo-apercu');
  let mode = 'tel';
  const miseEnPage = pr => ({ ...(R.mise_en_page || {}), ...pr.style, colonnes: pr.colonnes });
  const envoyer = () => { const pr = props[choix]; if (!pr) return; try { cadre.contentWindow.postMessage({ mise_en_page: miseEnPage(pr), typo: pr.typo }, location.origin); } catch {} };
  const ecoute = e => { if (e.source === cadre.contentWindow && e.data?.carte_prete) envoyer(); };
  window.addEventListener('message', ecoute);
  m.el.querySelector('[data-fermer]').addEventListener('click', () => window.removeEventListener('message', ecoute));
  const charge = () => { cadre.src = mode === 'papier' ? 'voir.html?apercu=1&papier=1' : 'voir.html?apercu=1'; };
  m.el.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => {
    mode = b.dataset.mode; m.el.querySelectorAll('[data-mode]').forEach(x => x.classList.toggle('actif', x === b));
    m.el.querySelector('.cadre-apercu').classList.toggle('papier', mode === 'papier'); charge();
  }));

  m.el.querySelector('[data-fichiers]').addEventListener('change', async e => {
    const fichiers = [...e.target.files]; e.target.value = '';
    if (!fichiers.length) return;
    err.textContent = '';
    try {
      etat.textContent = 'Préparation des images…';
      images = (await enImages(fichiers)).slice(0, 3);
      if (!images.length) throw new Error('Ce fichier n\'est ni une photo ni un PDF.');
      m.el.querySelector('[data-apercus]').innerHTML = images.map(i => `<img src="${i.apercu}" alt="">`).join('');
      etat.textContent = images.length < fichiers.length ? '3 images au plus : les premières sont gardées.' : '';
      lancer.disabled = false;
    } catch (ex) { etat.textContent = ''; err.textContent = ex.message; }
  });

  lancer.addEventListener('click', async () => {
    err.textContent = ''; lancer.disabled = true; etat.textContent = 'L\'assistant regarde ton inspiration… (30 secondes à 1 minute)';
    try {
      const resume = rubriques.filter(r => r.visible).map(r => `${r.nom} : ${plats.filter(p => p.rubrique_id === r.id && p.visible).length} plats`).join(' ; ');
      const aime = m.el.querySelector('[name=aime]').value.trim();
      const consigne = `${contexteResto()}
Ces images montrent une carte (ou une ambiance) qui plaît au restaurateur. Il veut s'en INSPIRER pour l'allure de SA carte.
Ne recopie ni le texte, ni le nom, ni le logo, ni les illustrations : regarde seulement l'allure (couleurs du fond, du texte et des accents ;
style des titres, des noms de plats, des prix et des descriptions : classique à empattements, moderne, écrit à la main, machine à écrire ; italique, gras, majuscules ; tailles relatives ; une ou deux colonnes).
${aime ? `Ce qu'il aime surtout : « ${aime} »` : ''}
Sa carte : ${resume || 'quelques rubriques'}.
Propose 3 mises en page bien différentes : 1 = la plus fidèle à l'inspiration ; 2 = plus sobre et très lisible ; 3 = plus audacieuse.
Polices possibles (clé = allure) : ${Object.entries(POLICES).filter(([k]) => k).map(([k, [t]]) => `${k} = ${t}`).join(' ; ')}.
Lignes réglables : ${Object.entries(LIGNES_TYPO).map(([k, [t]]) => `${k} = ${t}`).join(' ; ')}.
"taille" : 1 = normal (de 0.8 à 1.6). "italique", "gras", "majuscules" : "oui", "non" ou "" (laisser le style). "couleur" : "#rrggbb" ou "".
"titres" : allure générale des grands titres, "serif", "manuscrit" ou "sans".
${REGLES_PRESENTATION}
Réponds uniquement avec un objet JSON : {"ce_que_je_vois": "une phrase sur l'allure de l'inspiration",
"propositions": [{"nom": "2 à 4 mots", "pourquoi": "une phrase", "couleurs": {"fond": "#rrggbb", "texte": "#rrggbb", "accent": "#rrggbb"}, "titres": "serif", "colonnes": 2,
"typo": {"titre": {"police": "...", "taille": 1, "italique": "", "gras": "", "majuscules": "", "couleur": ""}, "rubrique": {...}, "nom": {...}, "prix": {...}, "description": {...}, "infos": {...}}}]}`;
      const x = lireJSON(await demanderIA(consigne, images));
      props = (Array.isArray(x.propositions) ? x.propositions : []).slice(0, 3).map((p, i) => {
        const style = stylePerso({ ...(p.couleurs || {}), titres: p.titres });
        return { nom: String(p.nom || `Proposition ${i + 1}`).slice(0, 40), pourquoi: String(p.pourquoi || '').slice(0, 200), style,
          colonnes: Number(p.colonnes) === 1 ? 1 : 2, typo: typoSure(p.typo, style.couleurs.fond) };
      });
      if (!props.length) throw new Error('L\'assistant n\'a rien proposé : essaie une image plus nette.');
      etat.textContent = '';
      const zone = m.el.querySelector('[data-props]');
      zone.innerHTML = `${x.ce_que_je_vois ? `<p class="small"><b>Ce que l'assistant voit :</b> ${echap(String(x.ce_que_je_vois).slice(0, 300))}</p>` : ''}
        <div class="propositions">${props.map((p, i) => `<label class="proposition"><input type="radio" name="insp" value="${i}" ${i === 0 ? 'checked' : ''}>
          <span>${apercuStyle(p.style.couleurs)} <b>${echap(p.nom)}</b>${p.pourquoi ? `<br><small>${echap(p.pourquoi)}</small>` : ''}</span></label>`).join('')}</div>
        <p class="small muted">${Object.keys(R.typo || {}).length ? 'Appliquer remplace tes réglages actuels du texte. ' : ''}Tu pourras tout retoucher ensuite dans Réglages › « Mise en forme du texte ».</p>
        <div class="actions"><button type="button" class="btn ia" data-autres>✦ Autres propositions</button><button type="button" class="btn primary" data-appliquer>Appliquer à ma carte</button></div>`;
      zoneApercu.hidden = false; choix = 0; charge();
      zone.querySelector('.propositions').addEventListener('change', e => { choix = Number(e.target.value); envoyer(); });
      zone.querySelector('[data-autres]').addEventListener('click', () => lancer.click());
      zone.querySelector('[data-appliquer]').addEventListener('click', async ev => {
        const pr = props[choix]; ev.target.disabled = true;
        try {
          R = await ecrire(sb.from('carte_reglages').update({ mise_en_page: miseEnPage(pr), typo: pr.typo }).eq('owner_id', R.owner_id).select().single());
          window.removeEventListener('message', ecoute); m.fermer(); rendre();
          toast(`Mise en page « ${pr.nom} » appliquée ✓`);
        } catch (ex) { err.textContent = /typo/.test(ex.message) ? 'Mise à jour de la base à faire : exécuter supabase/carte_v3.sql.' : ex.message; ev.target.disabled = false; }
      });
    } catch (ex) { etat.textContent = ''; err.textContent = ex.message; }
    finally { lancer.disabled = !images.length; lancer.textContent = props.length ? '✦ Redemander' : '✦ Me proposer des mises en page'; }
  });
}

// ====================================================================== Réglages du texte (toutes les cartes)
function reglerTexte() {
  const typo = JSON.parse(JSON.stringify(R.typo || {}));
  const val = (k, c, def) => typo[k]?.[c] ?? def;
  const troisChoix = (k, c, titre) => `<div class="tri"><span>${titre}</span>${[['', 'Auto'], ['oui', 'Oui'], ['non', 'Non']].map(([v, t]) =>
    `<button type="button" class="puce ${val(k, c, '') === v ? 'actif' : ''}" data-tri="${c}" data-v="${v}">${t}</button>`).join('')}</div>`;
  const m = modale(`
    <div class="titre-ligne"><h3>Mise en forme du texte</h3><button type="button" class="btn ghost" data-fermer>Fermer</button></div>
    <div class="typo-grille">
      <div class="typo-reglages">
        ${Object.entries(LIGNES_TYPO).map(([k, [nom]]) => `<fieldset class="typo-ligne" data-ligne="${k}"><legend>${nom}</legend>
          <label>Police<select data-t="police">${Object.entries(POLICES).map(([p, [t, fam]]) => `<option value="${p}" ${val(k, 'police', '') === p ? 'selected' : ''} style="${fam ? `font-family:${fam.replace(/"/g, "'")}` : ''}">${t}</option>`).join('')}</select></label>
          <label>Taille <output>${Math.round(val(k, 'taille', 1) * 100)} %</output><input type="range" min="60" max="160" step="5" value="${Math.round(val(k, 'taille', 1) * 100)}" data-t="taille"></label>
          <div class="couleur-ligne"><label class="case"><input type="checkbox" data-t="couleur-on" ${val(k, 'couleur', '') ? 'checked' : ''}> Couleur à moi</label>
            <input type="color" data-t="couleur" value="${val(k, 'couleur', '') || '#1f2a24'}" ${val(k, 'couleur', '') ? '' : 'disabled'} aria-label="Couleur"></div>
          ${troisChoix(k, 'italique', 'Italique')}${troisChoix(k, 'gras', 'Gras')}${troisChoix(k, 'majuscules', 'Majuscules')}
        </fieldset>`).join('')}
      </div>
      <div class="typo-apercu">
        <div class="puces"><button type="button" class="puce actif" data-mode="tel">Téléphone</button><button type="button" class="puce" data-mode="papier">Papier A4</button></div>
        <div class="cadre-apercu"><iframe title="Aperçu de la carte" src="voir.html?apercu=1"></iframe></div>
        <p class="small muted">L'aperçu change en direct. « Auto » garde ce que prévoit le style de la carte.</p>
      </div>
    </div>
    <p class="erreur" data-err></p>
    <div class="actions"><button type="button" class="btn" data-zero>Tout remettre comme le style</button><button type="button" class="btn primary" data-garder>Enregistrer</button></div>`, 'large typo');
  const cadre = m.el.querySelector('iframe');
  const envoyer = () => { try { cadre.contentWindow.postMessage({ typo }, location.origin); } catch {} };
  cadre.addEventListener('load', () => setTimeout(envoyer, 400));
  const pret = e => { if (e.source === cadre.contentWindow && e.data?.carte_prete) envoyer(); };
  window.addEventListener('message', pret);
  m.el.querySelector('[data-fermer]').addEventListener('click', () => window.removeEventListener('message', pret));
  const nettoyer = k => { Object.keys(typo[k] || {}).forEach(c => { if (typo[k][c] === '' || typo[k][c] === 1 || typo[k][c] === null) delete typo[k][c]; }); if (typo[k] && !Object.keys(typo[k]).length) delete typo[k]; };
  const changer = (k, c, v) => { typo[k] = { ...(typo[k] || {}), [c]: v }; nettoyer(k); envoyer(); };
  m.el.querySelector('.typo-reglages').addEventListener('input', e => {
    const fs = e.target.closest('[data-ligne]'); if (!fs) return;
    const k = fs.dataset.ligne, c = e.target.dataset.t;
    if (c === 'taille') { fs.querySelector('output').textContent = e.target.value + ' %'; changer(k, 'taille', Number(e.target.value) / 100); }
    if (c === 'police') changer(k, 'police', e.target.value);
    if (c === 'couleur') changer(k, 'couleur', e.target.value);
    if (c === 'couleur-on') { const coul = fs.querySelector('[data-t=couleur]'); coul.disabled = !e.target.checked; changer(k, 'couleur', e.target.checked ? coul.value : ''); }
  });
  m.el.querySelector('.typo-reglages').addEventListener('click', e => {
    const b = e.target.closest('[data-tri]'); if (!b) return;
    const k = b.closest('[data-ligne]').dataset.ligne;
    b.parentElement.querySelectorAll('[data-tri]').forEach(x => x.classList.toggle('actif', x === b));
    changer(k, b.dataset.tri, b.dataset.v);
  });
  m.el.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => {
    m.el.querySelectorAll('[data-mode]').forEach(x => x.classList.toggle('actif', x === b));
    m.el.querySelector('.cadre-apercu').classList.toggle('papier', b.dataset.mode === 'papier');
    cadre.src = b.dataset.mode === 'papier' ? 'voir.html?apercu=1&papier=1' : 'voir.html?apercu=1';
  }));
  m.el.querySelector('[data-zero]').addEventListener('click', async () => {
    if (!await confirmer('Remettre tout le texte comme le prévoit le style de la carte ?', 'Remettre')) return;
    Object.keys(typo).forEach(k => delete typo[k]); envoyer();
    m.el.querySelectorAll('[data-t=police]').forEach(x => x.value = '');
    m.el.querySelectorAll('[data-t=taille]').forEach(x => { x.value = 100; x.closest('label').querySelector('output').textContent = '100 %'; });
    m.el.querySelectorAll('[data-t=couleur-on]').forEach(x => { x.checked = false; x.closest('.couleur-ligne').querySelector('[data-t=couleur]').disabled = true; });
    m.el.querySelectorAll('[data-tri]').forEach(x => x.classList.toggle('actif', x.dataset.v === ''));
  });
  m.el.querySelector('[data-garder]').addEventListener('click', async () => {
    try {
      R = await ecrire(sb.from('carte_reglages').update({ typo }).eq('owner_id', R.owner_id).select().single());
      m.fermer(); rendre(); toast('Mise en forme enregistrée : toutes tes cartes sont à jour');
    } catch (ex) { m.el.querySelector('[data-err]').textContent = /typo/.test(ex.message) ? 'Mise à jour de la base à faire : exécuter supabase/carte_v3.sql.' : ex.message; }
  });
}

// La page revient au premier plan : la caisse a peut-être changé un prix
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible' && moi && !document.querySelector('.modale-fond')) { await charger(); rendre(); }
});

demarrer();
