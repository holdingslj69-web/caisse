import { CONFIG } from './config.js';
// Signalement d'un problème à l'administrateur : e-mail gratuit, sans compte ni clé, par FormSubmit (formsubmit.co).
// La toute première fois, FormSubmit envoie à l'administrateur un e-mail « Activate Form » : un clic, et les suivants arrivent.
// Si l'e-mail ne part pas, rien n'est perdu : le problème est enregistré (Espace gérant › Problèmes)
// et une alerte Schedule (cloche + notification du téléphone) prévient les responsables.
// Rien de personnel n'est envoyé en dehors du prénom de la personne qui signale.

const URGENCES = { basse: 'Basse', normale: 'Normale', haute: 'Haute' };

// Journal des erreurs techniques de cet appareil (rempli par js/applis.js), 10 dernières sur 3 jours
export function erreursRecentes() {
  try {
    return JSON.parse(localStorage.getItem('bistrot-erreurs') || '[]').filter(x => Date.now() - x.t < 3 * 864e5).slice(-10)
      .map(x => ({ quand: new Date(x.t).toLocaleString('fr-FR'), page: x.p, message: x.m, ou: x.s }));
  } catch { return []; }
}
export function appareil() {
  const u = navigator.userAgent;
  const type = /iPad|Macintosh/.test(u) && navigator.maxTouchPoints > 1 ? 'iPad' : /iPhone/.test(u) ? 'iPhone' : /Android/.test(u) ? 'Android' : 'Ordinateur';
  const nav = /CriOS|Chrome/.test(u) ? 'Chrome' : /FxiOS|Firefox/.test(u) ? 'Firefox' : /Safari/.test(u) ? 'Safari' : 'autre navigateur';
  return `${type} · ${nav}`;
}

export async function envoyerEmail(destinataire, s) {
  if (CONFIG.suite) return 'non';   // suite vendue : aucun service d'e-mail extérieur
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(destinataire || '')) return 'non';
  const d = s.details || {};
  const corps = {
    _subject: `Le Bistrot · ${s.test ? 'E-mail de test' : 'Problème signalé'}${s.appli ? ' · ' + s.appli : ''} : ${(s.resume || s.question || '').slice(0, 80)}`,
    _template: 'table', _captcha: 'false',
    'Appli': s.appli || '—',
    'Signalé par': s.auteur || '—',
    'Quand': new Date(s.cree_le || Date.now()).toLocaleString('fr-FR'),
    'Urgence': URGENCES[s.urgence] || 'Normale',
    'Ce qui a été demandé': s.question || '—',
    'Résumé': s.resume || '—',
    'Cause probable': s.cause || '—',
    'Solution proposée': s.solution || '(pas de solution automatique : à regarder)',
    'Version et appareil': [d.version && `version ${d.version}`, d.appareil, d.en_ligne === false ? 'hors connexion' : ''].filter(Boolean).join(' · ') || '—',
    'Erreurs techniques': (d.erreurs || []).map(e => `${e.quand} · ${e.page} · ${e.message}`).join('\n') || 'aucune',
    'Voir et régler': `${location.origin}/caisse/#problemes`,
  };
  try {
    const r = await fetch(`https://formsubmit.co/ajax/${encodeURIComponent(destinataire)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(corps),
    });
    const j = await r.json().catch(() => ({}));
    if (/activat/i.test(j.message || '')) return 'activation';
    return r.ok && String(j.success) === 'true' ? 'envoye' : 'echec';
  } catch { return 'echec'; }
}

export const ETAT_EMAIL = {
  envoye: '✉️ E-mail envoyé à l\'administrateur',
  activation: '📬 Premier envoi : l\'administrateur doit cliquer sur « Activate Form » dans l\'e-mail reçu de FormSubmit (une seule fois)',
  echec: '🔔 E-mail pas parti : l\'administrateur est prévenu par notification',
  non: '🔔 Administrateur prévenu par notification',
};
