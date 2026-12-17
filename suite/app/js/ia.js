/* Suite · assistant IA.
   Règle : l'API Claude n'est JAMAIS appelée depuis le navigateur. Tout passe par la fonction serveur
   Supabase « ia-photo » (clé ANTHROPIC_API_KEY en secret serveur). Sans projet configuré (pilote local),
   l'assistant renvoie une lecture d'EXEMPLE, signalée comme telle, pour tester les parcours.
   Tout ce que l'IA remplit est affiché en bleu (attribut data-ia) jusqu'à ce que l'humain le touche ou valide. */
(function () {
  'use strict';
  const S = window.Suite;
  const TYPES = [
    ['facture', 'Facture fournisseur', 'lignes, prix, écarts', 'factures'],
    ['bon_livraison', 'Bon de livraison', 'contrôle de la commande', 'commandes'],
    ['etiquette_vin', 'Étiquette de vin', 'domaine, appellation, millésime', 'cave'],
    ['etiquette_produit', 'Étiquette produit', 'lot et DLC (traçabilité)', 'hygiene'],
    ['ticket_z', 'Ticket Z', 'ventes de la journée', 'compta'],
    ['carte_papier', 'Carte papier', 'plats, prix, rubriques', 'carte'],
    ['contrat', 'Contrat de travail', 'remplit la fiche salarié', 'planning'],
  ];
  const formulaires = {};   // type -> fn(resultat) fourni par chaque module

  const EXEMPLES = {
    facture: () => ({ fournisseur: 'Metro Lyon', numero: 'MET-' + Math.floor(100000 + Math.random() * 899999), date: S.today(), total_ht: 186.4, lignes: [{ libelle: 'Beurre doux', quantite: 5, unite: 'kg', prix_unitaire_ht: 10.6 }, { libelle: 'Crème 35 %', quantite: 12, unite: 'l', prix_unitaire_ht: 4.6 }, { libelle: 'Chocolat noir 70 %', quantite: 2, unite: 'kg', prix_unitaire_ht: 15.2 }] }),
    bon_livraison: () => ({ fournisseur: 'Metro Lyon', lignes: [{ libelle: 'Beurre doux', quantite: 5 }, { libelle: 'Crème 35 %', quantite: 10 }] }),
    etiquette_vin: () => ({ domaine: 'Domaine Jean Foillard', appellation: 'Morgon Côte du Py', millesime: 2022, couleur: 'rouge', region: 'Beaujolais', prix_achat_ht: 14.5 }),
    etiquette_produit: () => ({ produit: 'Crème 35 %', numero_lot: 'L' + Math.floor(1000 + Math.random() * 8999) + 'B', dlc: S.addD(S.today(), 14), fournisseur: 'Metro Lyon', temperature: 3.4 }),
    ticket_z: () => ({ jour: S.addD(S.today(), -1), total_ttc: 1842.5, couverts: 74, tva: [{ taux: 10, ttc: 1390.5 }, { taux: 20, ttc: 452 }], reglements: { cb: 1388.5, especes: 312, titre_resto: 142 } }),
    carte_papier: () => ({ rubriques: [{ nom: 'Plats', elements: [{ nom: 'Joue de bœuf braisée, purée', prix: 21 }, { nom: 'Gratin de cardons à la moelle', prix: 18 }] }] }),
    contrat: () => ({ nom: 'Camille R.', poste: 'Salle', type_contrat: 'CDI', contrat_heures: 35, taux_horaire: 12.5, entree_le: S.addD(S.today(), 7), categorie: 'emp' }),
  };

  async function appelServeur(corps) {
    const db = S.db;
    const { data: { session } } = await db.sb.auth.getSession();
    const r = await fetch(window.SUITE_CONFIG.supabaseUrl + '/functions/v1/ia-photo', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token, apikey: window.SUITE_CONFIG.supabaseAnonKey },
      body: JSON.stringify(Object.assign({ etablissement_id: db.etabId }, corps)),
    });
    if (!r.ok) throw new Error('Assistant indisponible (' + r.status + ')');
    return r.json();
  }
  const enBase64 = f => new Promise((ok, ko) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.onerror = ko; fr.readAsDataURL(f); });

  async function lire(type, fichier) {
    if (S.db.pilote === 'supabase') return Object.assign(await appelServeur({ mode: 'photo', type, media_type: fichier.type || 'image/jpeg', image: await enBase64(fichier) }), { exemple: false });
    await new Promise(r => setTimeout(r, 500));
    return Object.assign(EXEMPLES[type](), { exemple: true });
  }

  // Textes proposés (réponses aux avis, publications, traductions, planning…)
  async function texte(type, contexte) {
    if (S.db.pilote === 'supabase') return (await appelServeur({ mode: 'texte', type, contexte })).texte;
    const sig = S.db.reglage('signature', "L'équipe du Bistrot"), ton = S.db.reglage('ton', 'chaleureux');
    if (type === 'reponse_avis') {
      const a = contexte, prenom = String(a.auteur || '').split(' ')[0];
      if (a.note >= 4) return `Bonjour ${prenom}, merci beaucoup pour ce retour${ton === 'decontracte' ? ' qui fait plaisir à toute l’équipe' : ''} ! Ravis que vous ayez passé un bon moment chez nous. Au plaisir de vous revoir, ${sig}.`;
      return `Bonjour ${prenom}, merci d'avoir pris le temps de nous écrire. Ce que vous décrivez n'est pas ce que nous voulons offrir : c'est noté et nous en parlons avec l'équipe dès ce service. Nous espérons vous accueillir à nouveau dans de meilleures conditions. ${sig}.`;
    }
    if (type === 'traduction') return contexte.nom + ' (EN : traduction à produire par l’assistant une fois le projet serveur branché)';
    if (type === 'publication') return `Ce soir au Bistrot : ${contexte.plat}. Réservation par le lien en bio, sans commission.`;
    return '';
  }

  function choisirPhoto(typeImpose) {
    if (typeImpose) return prendre(typeImpose);
    const sh = S.ouvrir(`<h2 id="sheet-t">Ajouter par photo</h2>
      <p class="lead">Que voulez-vous photographier ? L'assistant lit la photo et remplit les champs en bleu ; vous vérifiez et validez.</p>
      <div class="photo-kinds">${TYPES.filter(t => S.db.moduleActif(t[3])).map(([k, l, d]) => `<button type="button" data-k="${k}">${S.esc(l)}<small>${S.esc(d)}</small></button>`).join('')}</div>
      <div class="acts"><button class="btn" data-fermer>Fermer</button></div>`);
    sh.querySelector('.photo-kinds').onclick = e => { const b = e.target.closest('[data-k]'); if (b) prendre(b.dataset.k); };
  }
  function prendre(type) {
    const inp = S.$('#photo-file');
    inp.value = '';
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      S.ouvrir(`<h2 id="sheet-t">Lecture en cours…</h2><p class="lead">${S.icon('ia')} L'assistant lit la photo.</p>`);
      try {
        const res = await lire(type, f);
        const mod = TYPES.find(t => t[0] === type)[3];
        S.db.add('documents', { module: mod, nature: type, nom_fichier: f.name });
        if (formulaires[type]) formulaires[type](res); else S.fermer();
      } catch (e) { S.ouvrir(`<h2 id="sheet-t">Lecture impossible</h2><p>${S.esc(e.message)}</p><div class="acts"><button class="btn" data-fermer>Fermer</button></div>`); }
    };
    inp.click();
  }
  const avertissementExemple = r => r && r.exemple ? `<p class="ex">${S.icon('alerte')} Lecture d'exemple : l'assistant n'est pas encore branché (clé API à poser côté serveur). Les valeurs ne viennent pas de votre photo.</p>` : '';

  // Connexion (pilote Supabase) : lien magique par e-mail, pas de mot de passe stocké dans l'appli.
  async function connexion(sb) {
    S.$('#contenu').innerHTML = `<h2 class="sec">Connexion</h2><form id="cx" class="note" style="max-width:460px">${S.champ('Adresse e-mail', 'email', '', { type: 'email', req: true })}<div class="acts"><button class="btn main">Recevoir le lien de connexion</button></div></form>`;
    S.$('#cx').onsubmit = async e => { e.preventDefault(); const { error } = await sb.auth.signInWithOtp({ email: S.$('#f-email').value, options: { emailRedirectTo: location.href } }); S.toast(error ? error.message : 'Lien envoyé : ouvrez votre boîte mail'); };
  }

  S.ia = { TYPES, formulaires, lire, texte, choisirPhoto, prendre, avertissementExemple, connexion };
})();
