// Modèles de sites complets : couleurs, polices, pages et sections déjà mises en page. Les textes sont des exemples à adapter (rien d'inventé sur la maison).
import { PALETTES } from './themes.js';
const th = (palette, police_titres, police_texte, plus = {}) => ({ modele: '', palette, ...PALETTES[palette], police_titres, police_texte, graisse: '400', casse: 'normale', taille: 'grande', boutons: 'carre', photos: 'droites', largeur: 'normale', rythme: 'normal', entete: 'transparent', animations: true, barre_mobile: true, ...plus });
const RES = { bouton_texte: 'Réserver une table', bouton_lien: '#reservation' }, VOIR = { bouton2_texte: 'Voir la carte', bouton2_lien: '#carte' };
const plats = [{ titre: 'Le plat du marché', texte: 'Décrivez ici un plat que vos clients redemandent.', prix: '', image: '' }, { titre: 'La spécialité', texte: 'Une phrase sur la cuisson, le produit ou le producteur.', prix: '', image: '' }, { titre: 'Le dessert maison', texte: 'Celui qu\'on partage… ou pas.', prix: '', image: '' }];
const faq = [{ titre: 'Faut-il réserver ?', texte: 'C\'est conseillé, surtout le soir et le week-end. Vous pouvez réserver ici en une minute.' }, { titre: 'Une allergie ou un régime particulier ?', texte: 'Dites-le nous en réservant : la liste des allergènes est indiquée sur la carte.' }, { titre: 'Accueillez-vous les groupes ?', texte: 'Oui. Appelez-nous pour en parler : date, nombre de personnes, envies.' }, { titre: 'Où se garer ?', texte: 'Indiquez ici le parking le plus proche, le métro ou le bus.' }];
const histoire = 'Ici, on cuisine les produits du marché et on prend le temps de recevoir.\n\nRacontez votre histoire en quelques phrases : qui vous êtes, ce que vous aimez servir, et pourquoi on revient.';
const S = (type, x = {}) => ({ type, visible: true, menu: false, fond: 'clair', ...x });

export const MODELES = {
  bistrot: { nom: 'Bistrot chic', desc: 'Élégant et chaleureux, vert et or', theme: th('Vert bouteille', 'Fraunces', 'Jost'), sections: n => [
    S('accueil', { dispo: 'editorial', surtitre: 'Bistrot · Lyon 6e', titre: 'La table des *beaux* bavardages', sous_titre: 'Cuisine de saison, belles bouteilles et bonnes histoires.', ...RES, ...VOIR, voile: 45, image: '' }),
    S('ruban', { fond: 'accent', texte: 'Produits de saison · Fait maison · Service du midi · Service du soir · Lyon 6e' }),
    S('texte', { dispo: 'duo', image: '', image2: '', menu: true, menu_nom: 'La maison', surtitre: 'La maison', titre: 'Une table où l\'on se sent *chez soi*', texte: histoire }),
    S('plats', { dispo: 'cartes', fond: 'surface', surtitre: 'En cuisine', titre: 'Les plats dont on parle', intro: 'Trois assiettes pour nous découvrir.', items: plats }),
    S('carte', { dispo: 'onglets', menu: true, menu_nom: 'La carte', surtitre: 'À table', titre: 'La carte', intro: 'Elle change avec les saisons.', mode: 'complete' }),
    S('image', { titre: 'On garde une place pour vous', texte: '', image: '', ...RES, voile: 40 }),
    S('galerie', { dispo: 'mosaique', titre: 'L\'ambiance', surtitre: 'En images', images: [] }),
    S('reservation', { dispo: 'centre', fond: 'surface', menu: true, menu_nom: 'Réserver', titre: 'Réserver une table', texte: 'Envoyez votre demande : nous la confirmons rapidement par téléphone ou SMS.' }),
    S('infos', { dispo: 'trois', menu: true, menu_nom: 'Nous trouver', titre: 'Passez nous voir', texte: '' }),
    S('fideles', { fond: 'sombre', titre: 'Les Fidèles du Bistrot', texte: 'Votre carte de fidélité sur votre téléphone, et des attentions pour les habitués.', bouton_texte: 'Créer ma carte' })] },
  brasserie: { nom: 'Grande brasserie', desc: 'Classique, bordeaux, plusieurs pages', theme: th('Bordeaux', 'Bodoni Moda', 'Jost', { entete: 'centre', casse: 'normale', taille: 'geante' }),
    pages: [{ id: 'la-carte', nom: 'La carte', menu: true }, { id: 'la-maison', nom: 'La maison', menu: true }, { id: 'reserver', nom: 'Réserver', menu: false }], sections: n => [
    S('accueil', { dispo: 'cadre', titre: n, sous_titre: 'Brasserie de quartier, midi et soir.', ...RES, ...VOIR, image: '' }),
    S('texte', { dispo: 'grand', surtitre: 'Bienvenue', titre: '', texte: 'De belles assiettes, un service attentif et le plaisir simple d\'être bien reçu.', bouton_texte: 'Découvrir la maison', bouton_lien: '#la-maison' }),
    S('plats', { dispo: 'alternes', fond: 'surface', titre: 'Les incontournables', surtitre: 'Signatures', items: plats.slice(0, 2), bouton_texte: 'Voir toute la carte', bouton_lien: '#la-carte' }),
    S('citation', { fond: 'accent', texte: 'Écrivez ici votre devise, celle que l\'équipe répète tous les matins.', auteur: 'La maison' }),
    S('infos', { dispo: 'photo', titre: 'Venir', surtitre: 'Infos pratiques', image: '' }),
    S('titre_page', { page: 'la-carte', titre: 'La carte', surtitre: 'À table', texte: 'Elle change avec les saisons.' }), S('carte', { page: 'la-carte', dispo: 'papier', titre: '', intro: '', mode: 'complete' }),
    S('titre_page', { page: 'la-maison', dispo: 'photo', titre: 'La maison', texte: '', image: '' }), S('texte', { page: 'la-maison', dispo: 'colonnes', titre: 'Notre histoire', surtitre: 'Depuis le début', texte: histoire }),
    S('galerie', { page: 'la-maison', dispo: 'defile', titre: 'La salle et l\'assiette', images: [] }), S('privatiser', { page: 'la-maison', fond: 'surface', dispo: 'cote', titre: 'Vos repas de groupe', texte: 'Anniversaire, repas d\'équipe, réunion de famille : parlons-en.', points: 'Menu unique ou à la carte\nPlacement ensemble\nDevis sur demande', image: '' }),
    S('titre_page', { page: 'reserver', titre: 'Réserver', texte: '' }), S('reservation', { page: 'reserver', dispo: 'centre', titre: '', texte: 'Envoyez votre demande : nous la confirmons rapidement par téléphone ou SMS.' }), S('faq', { page: 'reserver', fond: 'surface', titre: 'Avant de venir', items: faq })] },
  neobistrot: { nom: 'Néo-bistrot', desc: 'Moderne, franc, grandes lettres', theme: th('Tomate', 'Bricolage Grotesque', 'Instrument Sans', { graisse: '700', taille: 'geante', boutons: 'pilule', photos: 'douces', largeur: 'large' }), sections: n => [
    S('accueil', { dispo: 'partage', titre: 'Bien manger, tout simplement.', sous_titre: 'Une carte courte, des produits choisis, une salle qui vit.', ...RES, ...VOIR, image: '' }),
    S('ruban', { fond: 'accent', texte: 'Carte courte · Produits choisis · Midi et soir · Comptoir · Terrasse' }),
    S('texte', { dispo: 'colonnes', menu: true, menu_nom: 'Le lieu', titre: 'L\'idée', texte: histoire }),
    S('plats', { dispo: 'defile', titre: 'En ce moment', surtitre: 'À l\'ardoise', items: [...plats, { titre: 'À partager', texte: 'Une planche, une salade, un grand plat au centre.', prix: '', image: '' }] }),
    S('carte', { dispo: 'colonnes', fond: 'surface', menu: true, menu_nom: 'La carte', titre: 'La carte', intro: '', mode: 'complete' }),
    S('reservation', { dispo: 'cote', fond: 'sombre', menu: true, menu_nom: 'Réserver', titre: 'On vous attend', texte: 'Une demande ici, une confirmation par téléphone ou SMS.', image: '' }),
    S('infos', { dispo: 'trois', menu: true, menu_nom: 'Venir', titre: 'Venir' })] },
  gastro: { nom: 'Table gastronomique', desc: 'Sombre, raffiné, plusieurs pages', theme: th('Encre et or', 'Italiana', 'Jost', { rythme: 'aere', entete: 'centre', taille: 'geante' }), pages: [{ id: 'la-carte', nom: 'La carte', menu: true }, { id: 'l-esprit', nom: 'L\'esprit', menu: true }], sections: n => [
    S('accueil', { dispo: 'centre', titre: n, sous_titre: 'Une cuisine de saison, précise et sincère.', ...RES, bouton2_texte: '', voile: 50, image: '' }),
    S('texte', { dispo: 'grand', titre: '', surtitre: 'Notre cuisine', texte: 'Partir du produit, enlever le superflu, laisser parler la saison.' }),
    S('texte', { dispo: 'pleine', fond: 'surface', titre: 'Le geste', surtitre: 'En cuisine', texte: histoire, image: '' }), S('texte', { dispo: 'pleine', fond: 'surface', titre: 'La salle', surtitre: 'À table', texte: 'Décrivez la lumière, les matières, le rythme du service.', image: '', image_cote: 'gauche' }),
    S('galerie', { dispo: 'mosaique', titre: '', images: [] }),
    S('reservation', { dispo: 'centre', titre: 'Réserver', texte: 'Envoyez votre demande : nous la confirmons rapidement.' }), S('infos', { dispo: 'trois', fond: 'surface', titre: '' }),
    S('titre_page', { page: 'la-carte', titre: 'La carte', texte: 'Au fil des saisons.' }), S('carte', { page: 'la-carte', dispo: 'onglets', titre: '', mode: 'complete' }),
    S('titre_page', { page: 'l-esprit', dispo: 'photo', titre: 'L\'esprit', image: '' }), S('texte', { page: 'l-esprit', dispo: 'duo', image: '', image2: '', titre: 'La maison', texte: histoire }), S('equipe', { page: 'l-esprit', fond: 'surface', titre: 'L\'équipe', items: [{ titre: 'Prénom', role: 'En cuisine', texte: '', image: '' }, { titre: 'Prénom', role: 'En salle', texte: '', image: '' }, { titre: 'Prénom', role: 'À la cave', texte: '', image: '' }] })] },
  guinguette: { nom: 'Guinguette', desc: 'Joyeux, bleu et corail, arrondis', theme: th('Bord de Saône', 'Yeseva One', 'Work Sans', { boutons: 'pilule', photos: 'rondes' }), sections: n => [
    S('accueil', { dispo: 'arche', surtitre: 'À la bonne heure', titre: 'Des plats simples et du *soleil*', sous_titre: 'On s\'attable en famille, entre amis, midi et soir.', ...RES, ...VOIR, image: '' }),
    S('chiffres', { fond: 'surface', titre: '', items: [{ titre: 'Midi', texte: 'une formule qui change chaque jour' }, { titre: 'Soir', texte: 'la carte et les plats à partager' }, { titre: 'Dehors', texte: 'la terrasse dès les beaux jours' }] }),
    S('texte', { dispo: 'cote', menu: true, menu_nom: 'L\'esprit', titre: 'Comme un dimanche', texte: histoire, image: '' }), S('plats', { dispo: 'cartes', titre: 'À partager', fond: 'surface', items: plats }),
    S('carte', { dispo: 'colonnes', menu: true, menu_nom: 'La carte', titre: 'La carte', mode: 'complete' }), S('evenements', { dispo: 'cartes', fond: 'surface', menu: true, menu_nom: 'Agenda', titre: 'L\'agenda', items: [{ date: 'Date à préciser', titre: 'Votre prochain rendez-vous', texte: 'Concert, brunch, soirée à thème : décrivez-le ici.', image: '' }] }),
    S('reservation', { dispo: 'centre', fond: 'accent', menu: true, menu_nom: 'Réserver', titre: 'Gardez votre table', texte: 'Une demande ici, une confirmation par téléphone ou SMS.' }), S('infos', { dispo: 'trois', titre: 'Nous trouver' })] },
  cave: { nom: 'Cave et comptoir', desc: 'Intime, aubergine, très typographique', theme: th('Aubergine', 'Instrument Serif', 'Instrument Sans', { taille: 'geante', photos: 'droites' }), sections: n => [
    S('accueil', { dispo: 'typo', fond: 'sombre', titre: n, sous_titre: 'Des vins de vignerons et de quoi les accompagner.', ...RES, ...VOIR }),
    S('texte', { dispo: 'grand', titre: '', surtitre: 'Le comptoir', texte: 'On vous conseille, on vous explique, on vous sert au verre ou à la bouteille.' }),
    S('carte', { dispo: 'papier', fond: 'surface', menu: true, menu_nom: 'La carte', titre: 'À boire et à manger', mode: 'complete' }),
    S('texte', { dispo: 'pleine', menu: true, menu_nom: 'Le lieu', titre: 'Le lieu', texte: histoire, image: '' }), S('evenements', { dispo: 'agenda', menu: true, menu_nom: 'Agenda', titre: 'L\'agenda', items: [{ date: 'Date à préciser', titre: 'Rencontre avec un vigneron', texte: 'Le domaine, les cuvées, les accords : décrivez la soirée ici.' }] }),
    S('reservation', { dispo: 'cote', fond: 'sombre', menu: true, menu_nom: 'Réserver', titre: 'Une table au calme', texte: 'Une demande ici, une confirmation par téléphone ou SMS.', image: '' }), S('infos', { dispo: 'trois', titre: '' })] },
  auberge: { nom: 'Auberge de terroir', desc: 'Généreux, terracotta, matières', theme: th('Terracotta', 'Lora', 'Work Sans', { graisse: '700', taille: 'moyenne', photos: 'douces', boutons: 'arrondi' }), sections: n => [
    S('accueil', { dispo: 'centre', surtitre: 'Cuisine de terroir', titre: n, sous_titre: 'Des recettes qui prennent leur temps.', ...RES, ...VOIR, image: '', voile: 45 }),
    S('texte', { dispo: 'cote', menu: true, menu_nom: 'La maison', titre: 'Le goût des choses bien faites', texte: histoire, image: '' }), S('plats', { dispo: 'alternes', fond: 'surface', titre: 'Nos plats de toujours', items: plats }),
    S('carte', { dispo: 'colonnes', menu: true, menu_nom: 'La carte', titre: 'La carte', mode: 'complete' }), S('galerie', { dispo: 'grille', fond: 'surface', titre: 'En images', images: [] }), S('privatiser', { dispo: 'cote', titre: 'Grandes tablées', texte: 'Repas de famille ou d\'équipe : on s\'organise ensemble.', points: 'Plats à partager\nMenu sur mesure\nDevis sur demande', image: '' }),
    S('reservation', { dispo: 'centre', fond: 'sombre', menu: true, menu_nom: 'Réserver', titre: 'Réserver', texte: 'Une demande ici, une confirmation par téléphone ou SMS.' }), S('infos', { dispo: 'trois', menu: true, menu_nom: 'Venir', titre: 'Venir nous voir' })] },
  cafe: { nom: 'Café et brunch', desc: 'Doux, sauge et pêche, très clair', theme: th('Sauge', 'DM Serif Display', 'DM Sans', { boutons: 'pilule', photos: 'rondes' }), sections: n => [
    S('accueil', { dispo: 'partage', titre: 'Le matin commence *ici*', sous_titre: 'Cafés, petits plats et gâteaux maison, toute la journée.', bouton_texte: 'Voir la carte', bouton_lien: '#carte', bouton2_texte: 'Nous trouver', bouton2_lien: '#infos', image: '' }),
    S('plats', { dispo: 'cartes', titre: 'Les favoris', items: plats }), S('texte', { dispo: 'duo', image: '', image2: '', fond: 'surface', menu: true, menu_nom: 'Le café', titre: 'Un coin tranquille', texte: histoire }),
    S('carte', { dispo: 'onglets', menu: true, menu_nom: 'La carte', titre: 'La carte', mode: 'complete' }), S('fideles', { fond: 'accent', titre: 'Le café des habitués', texte: 'Votre carte de fidélité sur votre téléphone.', bouton_texte: 'Créer ma carte' }), S('faq', { titre: 'Bon à savoir', items: faq }), S('infos', { dispo: 'photo', fond: 'surface', menu: true, menu_nom: 'Nous trouver', titre: 'Nous trouver', image: '' })] },
};
let n = 0;
const ident = () => 's' + Date.now().toString(36).slice(-4) + (n++).toString(36);
export const SEMAINE = { 0: [], 1: [], 2: [['12:00', '14:30'], ['19:00', '23:00']], 3: [['12:00', '14:30'], ['19:00', '23:00']], 4: [['12:00', '14:30'], ['19:00', '23:00']], 5: [['12:00', '14:30'], ['19:00', '23:00']], 6: [['12:00', '14:30'], ['19:00', '23:00']] };
export const IDENTITE = { nom: 'Les Petits Potins', slogan: 'Bistrot lyonnais', logo: '', adresse: '10 rue de Sèze, 69006 Lyon', telephone: '', email: '', instagram: '', facebook: '', tiktok: '', description: 'Les Petits Potins, bistrot de quartier à Lyon 6e : cuisine de saison, vins choisis, et l\'envie de vous revoir.' };
// Construit un site à partir d'un modèle. ancien : garde l'identité, les horaires, et replace ses textes et ses photos dans les sections du même genre.
export function construire(cle, ancien) {
  const m = MODELES[cle] || MODELES.bistrot, identite = { ...IDENTITE, ...(ancien?.identite || {}) };
  const sections = m.sections(identite.nom || 'Mon restaurant').map(x => ({ ...x, id: ident() }));
  if (ancien?.sections?.length) {
    const reste = ancien.sections.map(x => ({ ...x }));
    const photos = [...new Set(reste.flatMap(x => [x.image, x.image2, ...(x.items || []).map(i => i.image), ...(x.images || []).map(i => i.url)]).filter(Boolean))];
    for (const x of sections) {
      const i = reste.findIndex(y => y.type === x.type); if (i < 0) continue;
      const v = reste.splice(i, 1)[0];
      for (const k of ['titre', 'sous_titre', 'surtitre', 'texte', 'intro', 'image', 'image2', 'images', 'items', 'note', 'points', 'auteur', 'lignes', 'voile', 'rubriques']) if (v[k] != null && v[k] !== '' && !(Array.isArray(v[k]) && !v[k].length)) x[k] = v[k];
    }
    const lignes = ancien.sections.find(x => (x.lignes || []).length)?.lignes; if (lignes) for (const x of sections) if (['infos', 'horaires'].includes(x.type)) x.lignes = lignes;   // horaires écrits à la main
    let p = 0; const suivante = () => photos.length ? photos[p++ % photos.length] : '';   // les places vides reçoivent ses photos
    for (const x of sections) { for (const k of ['image', 'image2']) if (k in x && !x[k]) x[k] = suivante(); if (x.type === 'galerie' && !(x.images || []).length) x.images = photos.slice(0, 10).map(url => ({ url, legende: '' })); }
  }
  return { theme: { ...m.theme, modele_site: cle }, identite, semaine: ancien?.sections?.length ? ancien.semaine || null : SEMAINE, fermetures: ancien?.fermetures || [], pages: (m.pages || []).map(x => ({ ...x })), sections };
}
export const contenuParDefaut = () => construire('bistrot');
