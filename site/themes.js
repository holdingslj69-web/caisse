// Couleurs et polices : palettes et accords prêts à l'emploi. Polices libres (licence OFL) livrées avec le site : aucun appel à Google Fonts (RGPD).
export const POLICES = {
  'Fraunces': { css: 'Fraunces, Georgia, serif', fichier: 'fraunces', it: 1 },
  'Bodoni Moda': { css: '"Bodoni Moda", Didot, serif', fichier: 'bodoni-moda', it: 1 },
  'DM Serif Display': { css: '"DM Serif Display", Georgia, serif', fichier: 'dm-serif-display', it: 1, seul400: 1 },
  'Instrument Serif': { css: '"Instrument Serif", Georgia, serif', fichier: 'instrument-serif', it: 1, seul400: 1 },
  'Italiana': { css: 'Italiana, Didot, serif', fichier: 'italiana', seul400: 1 },
  'Yeseva One': { css: '"Yeseva One", Georgia, serif', fichier: 'yeseva-one', seul400: 1 },
  'Playfair Display': { css: '"Playfair Display", Georgia, serif', fichier: 'playfair-display', it: 1 },
  'Cormorant Garamond': { css: '"Cormorant Garamond", Georgia, serif', fichier: 'cormorant-garamond', it: 1 },
  'Lora': { css: 'Lora, Georgia, serif', fichier: 'lora', it: 1 },
  'Georgia': { css: 'Georgia, "Times New Roman", serif' },
  'Bricolage Grotesque': { css: '"Bricolage Grotesque", system-ui, sans-serif', fichier: 'bricolage-grotesque' },
  'Jost': { css: 'Jost, system-ui, sans-serif', fichier: 'jost', it: 1 },
  'DM Sans': { css: '"DM Sans", system-ui, sans-serif', fichier: 'dm-sans', it: 1 },
  'Instrument Sans': { css: '"Instrument Sans", system-ui, sans-serif', fichier: 'instrument-sans', it: 1 },
  'Work Sans': { css: '"Work Sans", system-ui, sans-serif', fichier: 'work-sans', it: 1 },
  'Montserrat': { css: 'Montserrat, system-ui, sans-serif', fichier: 'montserrat', it: 1 },
  'Système (moderne)': { css: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif' },
  'Caveat (manuscrite)': { css: 'Caveat, "Comic Sans MS", cursive', fichier: 'caveat', famille: 'Caveat' },
  'Special Elite (machine à écrire)': { css: '"Special Elite", "Courier New", monospace', fichier: 'special-elite', famille: 'Special Elite', seul400: 1 },
};
export const ACCORDS = [
  ['Bistrot élégant', 'Fraunces', 'Jost'], ['Grande maison', 'Bodoni Moda', 'Jost'], ['Table étoilée', 'Italiana', 'Jost'], ['Cave et comptoir', 'Instrument Serif', 'Instrument Sans'],
  ['Café doux', 'DM Serif Display', 'DM Sans'], ['Néo-bistrot', 'Bricolage Grotesque', 'Instrument Sans'], ['Guinguette', 'Yeseva One', 'Work Sans'], ['Auberge', 'Lora', 'Work Sans'],
  ['Classique', 'Playfair Display', 'DM Sans'], ['Romantique', 'Cormorant Garamond', 'Montserrat'],
];
const P = (fond, surface, texte, accent, sombre) => ({ fond, surface, texte, accent, sombre });
export const PALETTES = {
  'Vert bouteille': P('#f6f0e4', '#ece3d1', '#1f2a24', '#b8893b', '#1f2a24'), 'Bordeaux': P('#faf5ec', '#f0e6d8', '#2a1416', '#8c1f2d', '#3a1219'), 'Tomate': P('#f7f5f0', '#ebe7de', '#161616', '#d9412b', '#161616'),
  'Encre et or': P('#14130f', '#1e1c17', '#efe8da', '#c9a765', '#0c0b09'), 'Bord de Saône': P('#fdf8ee', '#e4edf0', '#17324d', '#d9593d', '#17324d'), 'Aubergine': P('#f8efe9', '#efdfd8', '#331b2c', '#a8435a', '#331b2c'),
  'Terracotta': P('#f7efe5', '#ecdcca', '#3b261b', '#b04f2c', '#3b261b'), 'Sauge': P('#f7f6ef', '#e3e8da', '#2c3a30', '#c96f4a', '#34473a'), 'Ardoise': P('#f4f4f2', '#e4e5e3', '#1d2326', '#47636b', '#1d2326'),
  'Moutarde': P('#fbf7ea', '#f2e8c6', '#25231c', '#c28a0c', '#2b2a22'), 'Rose poudré': P('#fdf6f3', '#f6e2dc', '#3a2226', '#b5485d', '#4a2630'), 'Nuit bleue': P('#10182a', '#18223a', '#eee9dd', '#e0a458', '#0a101e'),
};
