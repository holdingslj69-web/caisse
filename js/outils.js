// Petits outils partagés : client Supabase, appels serveur, format des montants et dates.
import { CONFIG } from './config.js';
import { createClient } from './vendor/supabase.js';

export const sb = createClient(CONFIG.supabaseUrl, CONFIG.supabaseKey, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'caisse-gerant', detectSessionInUrl: false },
});
if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});

export function traduire(msg = '') {
  msg = String(msg);
  if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) return 'Pas de connexion internet.';
  if (/Invalid login credentials/i.test(msg)) return 'Identifiant ou mot de passe incorrect.';
  if (/JWT|jwt expired/i.test(msg)) return 'Session expirée, reconnecte-toi.';
  if (/statement timeout/i.test(msg)) return 'La base a mis trop de temps à répondre : rien n\'a été enregistré, réessaie.';
  if (/duplicate key|violates .*constraint/i.test(msg)) return 'Déjà fait sur un autre appareil : l\'écran se met à jour.';
  return msg.replace(/^(APPAREIL|SESSION|TABLES|SERVICE): /, '');
}

export class ErreurCaisse extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

// Appel d'une fonction de la base ; les erreurs reviennent en français
export async function rpc(nom, params = {}) {
  let res;
  try { res = await sb.rpc(nom, params); } catch (e) { throw new ErreurCaisse(traduire(e.message)); }
  if (res.error) {
    const m = res.error.message || '';
    const code = /^APPAREIL:/.test(m) ? 'appareil' : /^SESSION:/.test(m) ? 'session' : '';
    throw new ErreurCaisse(traduire(m), code);
  }
  return res.data;
}

// Fonction pas encore dans la base (script SQL à exécuter) : l'appelant peut se rabattre sur l'ancienne
export const fonctionAbsente = e => /Could not find the function/i.test(e?.message || '');
export const nouvelleCle = () => crypto.randomUUID();

// Boisson alcoolisée d'après la catégorie, puis le nom : sert à prévenir quand la TVA n'est pas à 20 % (art. 278-0 bis et 279 du CGI)
const sansAccent = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const MOTS_ALCOOL = /\b(vins?|biere|bieres|pression|champagnes?|cremant|prosecco|cocktails?|spritz|aperitifs?|digestifs?|whisky|whiskies|rhums?|vodka|gins?|pastis|ricard|kir|calvados|cognac|armagnac|martini|porto|mojito|spiritueux|alcools?|chartreuse|genepi|limoncello|beaujolais|cotes du rhone|saint-joseph|crozes|macon|viognier|chardonnay|sauvignon|cidres?)\b/;
export function boissonAlcoolisee(nom, categorie = '') {
  const n = sansAccent(nom), c = sansAccent(categorie);
  if (/sans alcool|mocktail|virgin|vinaigre/.test(n) || /soft|sans alcool|chaud/.test(c)) return false;
  if (MOTS_ALCOOL.test(c) || /bouteilles/.test(c)) return true;
  if (/plat|entree|dessert|fromage|formule|planche|cuisine|salade|snack/.test(c)) return false;
  return MOTS_ALCOOL.test(n);
}
export const questionTvaAlcool = (nom, tva) => `« ${nom} » ressemble à une boisson alcoolisée, mais la TVA est à ${String(tva).replace('.', ',')} %. L'alcool est toujours à 20 %, même dans un restaurant. Garder ${String(tva).replace('.', ',')} % quand même ?`;

const fmtEur = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
export const eur = n => fmtEur.format(Number(n) || 0);
export const nb2 = n => (Number(n) || 0).toFixed(2).replace('.', ',');
// Arrondi au centime, demi-centime vers le haut comme dans la base (sans l'erreur de calcul du navigateur : 0,035 → 0,04)
export const arrondi = n => { const x = (Number(n) || 0) * 100; return Math.sign(x) * Math.round(Math.abs(x) + 1e-6) / 100; };
export const dateHeure = d => new Date(d).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export const heure = d => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
export const dateCourte = d => new Date(d + (String(d).length === 10 ? 'T12:00:00' : '')).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
export const isoJour = d => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); };

export const MODES = { especes: 'Espèces', cb: 'Carte bancaire', titre_resto: 'Titre-restaurant', cheque: 'Chèque', autre: 'Autre' };
// Règlements qui ne se choisissent pas comme les autres (caisse_v30) : affichage seulement
export const MODES_LIB = { ...MODES, compte: 'En compte · Parti sans payer', en_ligne: 'Payé par téléphone' };
export const TVA = [10, 20, 5.5, 2.1, 0];
export const DESTINATIONS = { cuisine: 'Cuisine', bar: 'Bar', aucune: 'Aucune' };

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Petit gabarit : html`...` échappe automatiquement les valeurs
export function html(chaines, ...valeurs) {
  return new Brut(chaines.reduce((acc, s, i) => {
    const v = valeurs[i - 1];
    const rendu = v instanceof Brut ? v.s : Array.isArray(v) ? v.map(x => (x instanceof Brut ? x.s : esc(x))).join('') : esc(v);
    return acc + rendu + s;
  }));
}
// Morceau de HTML déjà sûr (ne sera pas ré-échappé)
class Brut { constructor(s) { this.s = String(s); } toString() { return this.s; } }
export const brut = s => new Brut(s);

let minuteurToast;
export function toast(msg, type = '') {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = msg; t.className = `visible ${type}`;
  clearTimeout(minuteurToast);
  minuteurToast = setTimeout(() => { t.className = ''; }, type === 'err' ? 4500 : 2600);
}

// Fenêtre modale simple ; renvoie l'élément de contenu
export function modale(contenu, { large = false, onClose } = {}) {
  const fond = document.createElement('div');
  fond.className = 'modale-fond';
  fond.innerHTML = `<div class="modale${large ? ' large' : ''}" role="dialog" aria-modal="true">${contenu}</div>`;
  const fermer = () => { fond.remove(); onClose?.(); };
  fond.addEventListener('click', e => { if (e.target === fond || e.target.closest('[data-fermer]')) fermer(); });
  document.body.appendChild(fond);
  const m = fond.firstElementChild;
  m.fermer = fermer;
  return m;
}

export function confirmer(question, { ok = 'Confirmer', danger = false } = {}) {
  return new Promise(resolve => {
    const m = modale(html`<p class="question">${question}</p><div class="actions"><button class="btn" data-non>Annuler</button><button class="btn ${danger ? 'danger' : 'primary'}" data-oui>${ok}</button></div>`,
      { onClose: () => resolve(false) });
    m.querySelector('[data-oui]').onclick = () => { resolve(true); m.closest('.modale-fond').remove(); };
    m.querySelector('[data-non]').onclick = () => m.fermer();
  });
}

export function demander(question, { valeur = '', placeholder = '', ok = 'Valider', obligatoire = false } = {}) {
  return new Promise(resolve => {
    const m = modale(html`<form><p class="question">${question}</p><input name="v" value="${valeur}" placeholder="${placeholder}" maxlength="80" ${brut(obligatoire ? 'required' : '')}>
      <div class="actions"><button type="button" class="btn" data-non>Annuler</button><button class="btn primary">${ok}</button></div></form>`, { onClose: () => resolve(null) });
    const f = m.querySelector('form');
    f.onsubmit = e => { e.preventDefault(); resolve(f.v.value.trim()); m.closest('.modale-fond').remove(); };
    m.querySelector('[data-non]').onclick = () => m.fermer();
    setTimeout(() => f.v.focus(), 50);
  });
}

export function telecharger(nom, contenu, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([contenu], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: nom });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function enregistrerSW() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
