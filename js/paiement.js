// Moyens de paiement et terminal de paiement électronique (TPE).
//
// Aujourd'hui le TPE est indépendant : le serveur tape le montant sur le terminal, puis touche
// « Carte bancaire » sur la caisse. Aucun paiement bancaire n'est simulé ici.
//
// Pour brancher plus tard un terminal connecté (ex. API d'un prestataire), il suffit d'appeler
// brancherTerminal({ nom, modes: ['cb'], async payer({ montant, mode, reference }) { ... return { ok, message, preuve } } })
// au démarrage : l'écran d'encaissement attendra sa réponse avant d'ajouter le règlement.

let terminal = null;

export function brancherTerminal(adaptateur) { terminal = adaptateur; }
export const terminalBranche = () => !!terminal;

// Demande le paiement au terminal si un terminal gère ce mode ; sinon, saisie manuelle (toujours acceptée)
export async function payerAuTerminal({ montant, mode, reference = '' }) {
  if (!terminal || !(terminal.modes || ['cb']).includes(mode)) return { ok: true, manuel: true };
  try {
    const r = await terminal.payer({ montant, mode, reference });
    return { ok: !!r?.ok, message: r?.message || (r?.ok ? '' : 'Paiement refusé par le terminal.'), preuve: r?.preuve || null };
  } catch (e) {
    return { ok: false, message: e.message || 'Terminal injoignable.' };
  }
}
