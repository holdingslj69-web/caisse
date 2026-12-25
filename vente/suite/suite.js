// Réglages de la suite (gérant et administrateurs) : le restaurant, ses modules, les accès de l'équipe, l'export.
import { CONFIG } from '/caisse/js/config.js';
import { sb, rpc, esc, toast, telecharger, confirmer } from '/caisse/js/outils.js';
import { brancherMenuApplis } from '/caisse/js/applis.js';

const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const vue = $('#vue'), jour = d => new Date(`${d}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
const euros = n => `${Number(n).toLocaleString('fr-FR', { minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2 })} € HT par mois`;
const APPLIS = [['hygiene', 'Hygiène', 'hygiene'], ['brigade', 'Achats & Marges', 'brigade'], ['documents', 'Documents', 'documents'], ['carte', 'La Carte', 'carte'], ['macom', 'Ma Com\'', 'macom'], ['aide_ia', 'Assistant', null]];
const NIVEAUX = { admin: 'Administrateur', manager: 'Manager', employe: 'Salarié' };
brancherMenuApplis('#logo-applis', 'modules');

async function payer(corps) {
  const s = (await sb.auth.getSession()).data.session;
  const r = await fetch(`${CONFIG.supabaseUrl}/functions/v1/abonnement-stripe`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey, Authorization: `Bearer ${s.access_token}` }, body: JSON.stringify(corps) })
    .catch(() => { throw new Error('Pas de connexion internet.'); });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erreur || 'Service indisponible, réessaie dans un instant.');
  return j;
}

const champ = (n, l, v, max, plus = '') => `<label>${l}<input name="${n}" value="${esc(v || '')}" maxlength="${max}" ${plus}></label>`;
function blocRestaurant(i) {
  return `<form class="bloc" id="f-id"><h2>Mon restaurant</h2><p class="small muted">Ces informations s'impriment sur ton dossier de contrôle sanitaire.</p>
    <div class="deux">${champ('enseigne', 'Nom du restaurant', i.enseigne, 60, 'required')}${champ('raison_sociale', 'Raison sociale', i.raison_sociale, 80)}
      ${champ('adresse', 'Adresse', i.adresse, 80)}${champ('code_postal_ville', 'Code postal et ville', i.code_postal_ville, 60)}
      ${champ('telephone', 'Téléphone', i.telephone, 20, 'inputmode="tel"')}${champ('siret', 'SIRET (14 chiffres)', i.siret, 18, 'inputmode="numeric"')}</div>
    <p class="erreur" role="alert"></p><button class="btn primary">Enregistrer</button></form>`;
}
// « Plus d'IA » : une option, à part des modules
function blocIA(m, a, ia) {
  if (!ia?.limite) return '';
  const p = Math.min(100, Math.round(100 * ia.nombre / ia.limite)), opt = m.find(x => x.code === 'iaplus'), paye = opt?.jusqu;
  return `<section class="bloc" id="ia"><h2>Aides de l'IA</h2><p><b>${ia.nombre}</b> sur ${ia.limite} ce mois-ci. Le compteur repart à zéro le 1er.</p><div class="jauge" role="img" aria-label="${p} % utilisés"><i style="width:${p}%"></i></div>
    <p class="small muted">Lire une facture ou un bon, écrire une légende, répondre à un avis : chaque aide compte pour une.</p>
    ${paye ? `<p class="small">Plus d'IA : payé jusqu'au ${esc(jour(paye))}${opt.arret ? ', puis arrêt' : ''}.</p>` : ''}
    ${a.statut !== 'interne' && a.titulaire && opt?.en_vente && (!paye || opt.arret) ? `<button class="btn" data-payer="iaplus">400 aides de plus · ${esc(euros(opt.prix_ht))}</button>` : ''}
    ${a.titulaire && paye && !opt.arret ? '<button class="btn ghost" data-arret="iaplus">Arrêter l\'option</button>' : ''}</section>`;
}
function blocModules(liste, a) {
  liste = liste.filter(m => m.code !== 'iaplus');
  const client = a.statut !== 'interne', titulaire = a.titulaire;
  return `<section class="bloc" id="modules"><h2>Mes modules</h2>${a.statut === 'essai' && a.jours_restants > 0 ? `<p>Essai gratuit : encore ${a.jours_restants} jour${a.jours_restants > 1 ? 's' : ''}.</p>` : ''}
    ${liste.map(m => { const paye = m.jusqu || (m.code === 'schedule' && a.statut === 'actif' ? a.fin : null);
      return `<div class="module"><div><b>${esc(m.nom)}</b><span class="small muted">${esc(m.phrase)}</span></div>
        <span class="small ${m.ouvert ? 'ouvert' : 'muted'}">${m.ouvert ? (paye ? `Payé jusqu'au ${esc(jour(paye))}${m.arret ? ', puis arrêt' : ''}` : client ? 'Ouvert pendant l\'essai' : 'Ouvert') : 'Fermé'}</span>
        ${client && titulaire && m.en_vente && (!paye || m.arret) ? `<button class="btn" data-payer="${esc(m.code)}">S'abonner · ${esc(euros(m.prix_ht))}</button>` : ''}
        ${client && titulaire && m.code !== 'schedule' && paye && !m.arret ? `<button class="btn ghost" data-arret="${esc(m.code)}">Arrêter</button>` : ''}
        ${client && m.ouvert && m.code === 'brigade' ? '<a class="btn ghost" href="/suite/demarrage.html?refaire=1&module=brigade&retour=/">Mes marges visées</a>' : ''}
        ${m.code !== 'schedule' && (m.ouvert || paye) ? `<button class="btn ghost" data-export="${esc(m.code)}">Exporter</button>` : ''}</div>`; }).join('') || '<p class="muted">Aucun module.</p>'}
    <p class="small muted">Prix hors taxes. Un module arrêté reste lisible et exportable, sans ajout. Résiliation, équipe et export de Schedule : <a href="/schedule/?vue=reglages">Schedule › Réglages</a>.</p></section>`;
}
function blocAcces(d, ouverts) {
  const cols = APPLIS.filter(([, , m]) => !m || ouverts.has(m) || (m === 'documents' && ouverts.has('brigade')));
  return `<section class="bloc"><h2>Accès de l'équipe</h2><p class="small muted">Coche ce que chacun peut ouvrir : c'est appliqué tout de suite. Le planning et la pointeuse restent ouverts à tous.</p>
    ${d.salaries.map(e => `<div class="salarie"><b>${esc(e.prenom)} ${esc(e.nom.slice(0, 1))}</b> <span class="small muted">${esc(NIVEAUX[e.niveau] || e.niveau)}${e.id === d.moi ? ' · toi' : ''}</span>
      <div class="cases">${cols.map(([k, n]) => `<label class="check"><input type="checkbox" data-acces="${k}" data-emp="${esc(e.id)}" ${e.acces[k]?.ok ? 'checked' : ''} ${e.id === d.moi ? 'disabled' : ''}> ${esc(n)}</label>`).join('')}</div></div>`).join('')
      || '<p>Aucun salarié pour l\'instant. <a href="/schedule/?vue=equipe">Ajouter mon équipe</a></p>'}</section>`;
}

async function demarrer() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { location.replace('/schedule/'); return; }
  let i, m, a, d, ia;
  try { [i, m, a, d, ia] = await Promise.all([rpc('suite_identite'), rpc('mes_modules'), rpc('mon_abonnement'), rpc('acces_liste'), rpc('suite_ia_etat').catch(() => null)]); }
  catch (e) { vue.innerHTML = `<section class="bloc"><h2>Réglages</h2><p>${esc(e.message)}</p><a class="btn" href="/">Accueil</a></section>`; return; }
  a.titulaire = !d.moi;      // le gérant titulaire du compte n'a pas de fiche salarié
  $('#etab').textContent = i.enseigne || a.nom || '';
  vue.innerHTML = blocRestaurant(i) + blocModules(m, a) + blocIA(m, a, ia) + blocAcces(d, new Set(m.filter(x => x.ouvert).map(x => x.code)));
  const retour = new URLSearchParams(location.search).get('paiement');
  if (retour) { toast(retour === 'ok' ? 'Merci ! Ton module s\'ouvre dans la minute.' : 'Paiement annulé, rien n\'a été débité.'); history.replaceState(null, '', location.pathname); }
  if (location.hash === '#modules') $('#modules').scrollIntoView();

  $('#f-id').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target, b = $('button', f), err = $('.erreur', f); err.textContent = ''; b.disabled = true;
    try { const r = await rpc('suite_identite', { p: Object.fromEntries(new FormData(f)) }); $('#etab').textContent = r.enseigne; toast('Enregistré.'); } catch (x) { err.textContent = x.message; }
    b.disabled = false;
  });
  $$('[data-payer]').forEach(b => b.addEventListener('click', async () => {
    const x = m.find(y => y.code === b.dataset.payer);
    if (!await confirmer(`${x.nom} : ${euros(x.prix_ht)}, TVA en plus. Renouvelé chaque mois, arrêt quand tu veux.`, { ok: 'Aller au paiement' })) return;
    b.disabled = true;
    try { location.href = (await payer({ action: 'payer', modules: [x.code], rythme: 'mois', retour: `${location.origin}/suite/` })).url; } catch (e) { toast(e.message, 'err'); b.disabled = false; }
  }));
  $$('[data-arret]').forEach(b => b.addEventListener('click', async () => {
    const x = m.find(y => y.code === b.dataset.arret);
    if (!await confirmer(`Arrêter ${x.nom} ? Il reste actif jusqu'au ${jour(x.jusqu)}, sans nouveau prélèvement. Tes données restent lisibles et exportables.`, { ok: 'Arrêter', danger: true })) return;
    b.disabled = true;
    try { await payer({ action: 'arreter', oui: true, module: x.code }); toast('C\'est noté : plus de prélèvement pour ce module.'); b.remove(); } catch (e) { toast(e.message, 'err'); b.disabled = false; }
  }));
  $$('[data-export]').forEach(b => b.addEventListener('click', async () => {
    b.disabled = true;
    try { telecharger(`export-${b.dataset.export}-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(await rpc('suite_export', { p_module: b.dataset.export }), null, 1), 'application/json'); } catch (e) { toast(e.message, 'err'); }
    b.disabled = false;
  }));
  $$('[data-acces]').forEach(c => c.addEventListener('change', async () => {
    c.disabled = true;
    try { c.checked = (await rpc('acces_modifier', { p_employee: c.dataset.emp, p_appli: c.dataset.acces, p_autorise: c.checked })).ok; toast(c.checked ? 'Accès donné.' : 'Accès retiré.'); }
    catch (e) { c.checked = !c.checked; toast(e.message, 'err'); }
    c.disabled = false;
  }));
}
demarrer();
