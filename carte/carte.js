// La Carte — la carte du restaurant pour les clients : page ouverte par QR code et version papier à imprimer.
// Même compte et même base que la caisse, Schedule et Ma Com' (supabase/carte_v1.sql).
// Marche sans la caisse maison (tout se saisit à la main) ; si la caisse est là, la carte se crée toute seule
// à partir de ses catégories et articles, et les prix suivent ceux de la caisse.
import { CONFIG } from '../js/config.js';
import { sb, rpc, traduire } from '../js/outils.js';
import { brancherMenuApplis } from '../js/applis.js';
import { ALLERGENES, CATEGORIES_VIN, COULEURS_VIN, echap, prixTexte, sembleViande, denominationVin } from './commun.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
let moi = null, R = null, rubriques = [], plats = [], caisse = {}, vue = 'carte';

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
  const [g, r, p] = await Promise.all([
    sb.from('carte_reglages').select('*').maybeSingle(),
    sb.from('carte_rubriques').select('*').order('ordre').order('nom'),
    sb.from('carte_plats').select('*').order('ordre').order('nom'),
  ]);
  if (g.error || r.error || p.error) { toast(traduire((g.error || r.error || p.error).message), true); }
  R = g.data || R; rubriques = r.data || []; plats = p.data || [];
  caisse = {};
  if (moi.caisse) { try { caisse = await rpc('carte_etat_caisse') || {}; } catch { caisse = {}; } }
}

// ====================================================================== Navigation
function allerA(v) {
  if (!['carte', 'partager', 'reglages'].includes(v)) v = 'carte';
  vue = v;
  $$('[data-vue]').forEach(b => b.classList.toggle('actif', b.dataset.vue === v));
  $$('.vue').forEach(el => el.hidden = el.id !== 'vue-' + v);
  history.replaceState(null, '', '#' + v);
  rendre();
  scrollTo(0, 0);
}
$$('[data-vue]').forEach(b => b.addEventListener('click', () => allerA(b.dataset.vue)));
function rendre() { ({ carte: vueCarte, partager: vuePartager, reglages: vueReglages })[vue](); }

// ====================================================================== Points à vérifier (obligations d'affichage)
function alertes() {
  const a = [];
  for (const p of plats) {
    const ru = rubriques.find(r => r.id === p.rubrique_id);
    if (!p.visible || !ru?.visible || retireEnCaisse(p)) continue;
    if (prixDe(p) === null || prixDe(p) === undefined) a.push({ p, t: 'prix manquant' });
    if (!p.allergenes.length && !p.allergenes_verifies) a.push({ p, t: 'allergènes à renseigner' });
    const g = ru.genre || 'cuisine';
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

// ====================================================================== Vue « Ma carte »
function vueCarte() {
  const el = $('#vue-carte');
  const al = alertes();
  const parPlat = new Map();
  al.forEach(x => parPlat.set(x.p.id, [...(parPlat.get(x.p.id) || []), x.t]));
  el.innerHTML = `
    <div class="titre-ligne"><h2>Ma carte</h2>
      <div class="actions-tete">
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
            return `<button class="plat-g ${p.visible && !retireEnCaisse(p) ? '' : 'masque'}" data-plat="${p.id}">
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
            </button>`;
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
          ? `<div class="prix-caisse"><span>Prix TTC</span><b>${prixTexte(prixDe(p))}</b><small>repris de la caisse</small></div>`
          : `<label>Prix TTC (€)<input name="prix" inputmode="decimal" value="${p.prix ?? ''}" placeholder="Vide = selon arrivage"></label>`}
        <label><span class="lbl-detail">Précision <small class="muted">(facultatif)</small></span><input name="detail" maxlength="40" value="${echap(p.detail || '')}" placeholder="12 cl, pour 2…"></label>
      </div>
      <div class="seul-boire">
        <p class="small muted">Autres contenances du même vin ou de la même boisson (verre, pot lyonnais 46 cl, carafe, bouteille 75 cl, magnum…)${moi.caisse ? ' : choisis l\'article de la caisse pour que le prix suive tout seul' : ''}.</p>
        <div class="formats-liste">${(p.formats || []).map(ligneFormat).join('')}</div>
        <button type="button" class="btn" data-ajout-format>＋ Autre contenance</button>
      </div>

      <fieldset class="allergenes"><legend>Allergènes présents</legend>
        <div class="grille-allerg">${Object.entries(ALLERGENES).map(([k, t]) =>
          `<label class="puce-case"><input type="checkbox" name="allerg" value="${k}" ${p.allergenes?.includes(k) ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div>
        <label class="case"><input type="checkbox" name="aucun" ${p.allergenes_verifies ? 'checked' : ''}> Vérifié : aucun des 14 allergènes</label>
        <p class="small muted seul-boire">Vin et la plupart des bières : coche « Sulfites » (plus de 10 mg/l).</p>
      </fieldset>
      <div class="seul-cuisine">
        <label>Origine de la viande <small class="muted">(bœuf, porc, volaille, agneau)</small><input name="origine" maxlength="80" value="${echap(p.origine || '')}" placeholder="Ex. : bœuf né, élevé et abattu en France"></label>
        <label class="case"><input type="checkbox" name="fait_maison" ${p.fait_maison ? 'checked' : ''}> <span>Fait maison <small class="muted">(cuisiné sur place à partir de produits bruts)</small></span></label>
        <label class="case"><input type="checkbox" name="vegetarien" ${p.vegetarien ? 'checked' : ''}> Végétarien</label>
      </div>
      <label>Pour l'équipe <small class="muted">(seulement dans la fiche de la caisse, jamais sur la carte des clients)</small><textarea name="note_equipe" rows="2" maxlength="600" placeholder="Accords, température de service, cuisson, ce qu'il faut dire au client…">${echap(p.note_equipe || '')}</textarea></label>
      ${nouveau ? '' : `<label class="case"><input type="checkbox" name="visible" ${p.visible ? 'checked' : ''}> Visible sur la carte des clients</label>`}
      ${nouveau ? '' : `<div class="ordre-plat"><span>Place dans la rubrique</span><button type="button" class="btn" data-ordre="-1">↑ Monter</button><button type="button" class="btn" data-ordre="1">↓ Descendre</button></div>`}
      ${p.caisse_article_id ? '<p class="small muted">Venu de la caisse : le prix se change dans la caisse. Pour l\'enlever de la carte, décoche « Visible ».</p>' : ''}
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
    const allergenes = [...f.querySelectorAll('[name=allerg]:checked')].map(c => c.value);
    const g = f.dataset.genre;
    const val = {
      nom: f.nom.value.trim(), description: f.description.value.trim(), detail: f.detail.value.trim(),
      rubrique_id: f.rubrique_id.value, allergenes, allergenes_verifies: !allergenes.length && f.aucun.checked,
      origine: g === 'cuisine' ? f.origine.value.trim() : '', fait_maison: g === 'cuisine' && f.fait_maison.checked, vegetarien: g === 'cuisine' && f.vegetarien.checked,
      note_equipe: f.note_equipe.value.trim(), vin: {}, formats: [],
    };
    try {
      if (!viaCaisse) val.prix = lirePrix(f.prix.value);
      if (g === 'vins') {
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
    // Un article de la caisse choisi comme contenance et déjà présent seul sur la carte : on le regroupe ici
    const doublons = plats.filter(x => x.id !== p.id && val.formats.some(fo => fo.caisse_article_id && fo.caisse_article_id === x.caisse_article_id));
    if (doublons.length && !await confirmer(`${doublons.map(x => `« ${echap(x.nom)} »`).join(', ')} ${doublons.length > 1 ? 'sont déjà des lignes' : 'est déjà une ligne'} de la carte. Les regrouper ici ? (${doublons.length > 1 ? 'elles seront retirées' : 'elle sera retirée'} de la liste)`, 'Regrouper')) return;
    try {
      if (nouveau) {
        val.ordre = Math.max(0, ...plats.filter(x => x.rubrique_id === val.rubrique_id).map(x => x.ordre)) + 1;
        await ecrire(sb.from('carte_plats').insert(val));
      } else await ecrire(sb.from('carte_plats').update(val).eq('id', p.id));
      for (const x of doublons) await ecrire(sb.from('carte_plats').delete().eq('id', x.id));
      m.fermer(); await charger(); rendre(); toast('Enregistré');
    } catch (ex) { toast(ex.message, true); }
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
    <button class="btn ghost" id="btn-deconnexion">Me déconnecter</button>`;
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

// La page revient au premier plan : la caisse a peut-être changé un prix
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible' && moi && !document.querySelector('.modale-fond')) { await charger(); rendre(); }
});

demarrer();
