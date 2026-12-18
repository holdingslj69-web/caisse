// Accueil de la tablette fixe (mode kiosque) : Pointeuse, Caisse, Écran cuisine.
// Sortie du mode kiosque : mot de passe du gérant ou d'un administrateur (vérifié par Supabase), puis la session est refermée aussitôt.
import { CONFIG } from './config.js';
import { sb, rpc, traduire, toast, modale } from './outils.js';
import { estKiosque, quitterKiosque } from './applis.js';

const $ = s => document.querySelector(s);
if (!estKiosque()) location.replace('../');
try { $('#kq-nom').textContent = JSON.parse(localStorage.getItem('bistrot-kiosque') || '{}').nom || 'Tablette du Bistrot'; } catch { /* nom par défaut */ }
const heure = () => { $('#kq-heure').textContent = new Date().toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }); };
heure(); setInterval(heure, 15000);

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

$('#kq-sortir').addEventListener('click', () => {
  const m = modale(`<h2>Quitter le mode tablette</h2>
    <p class="muted">Réservé au gérant ou à un administrateur. La tablette redeviendra un appareil normal.</p>
    <form id="f-sortie"><label>E-mail du gérant ou identifiant<input name="id" autocomplete="username" autocapitalize="none" required></label>
      <label>Mot de passe<input name="mdp" type="password" autocomplete="current-password" required></label>
      <p class="erreur" id="err-sortie" role="alert"></p>
      <div class="actions"><button type="button" class="btn" data-fermer>Annuler</button><button class="btn primary">Quitter le mode tablette</button></div></form>`);
  m.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const f = e.target, err = m.querySelector('#err-sortie');
    err.textContent = ''; f.querySelector('.primary').disabled = true;
    try {
      await connexion(f.id.value, f.mdp.value);
      const niveau = await rpc('mon_niveau');
      await sb.auth.signOut();
      if (!['proprietaire', 'admin'].includes(niveau)) throw new Error('Seuls le gérant et les administrateurs peuvent quitter le mode tablette.');
      quitterKiosque();
      toast('Mode tablette désactivé');
      location.replace('../');
    } catch (ex) { await sb.auth.signOut().catch(() => {}); err.textContent = ex.message; f.querySelector('.primary').disabled = false; }
  };
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
