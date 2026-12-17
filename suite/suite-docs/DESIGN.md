# Charte graphique (reprise exacte de l'appli Bistrot · Schedule)

Les valeurs viennent du code de Schedule (artefact « Schedule », version du 5 décembre 2026). Le fichier `app/css/suite.css` les reprend à l'identique. Ne pas inventer d'autres couleurs.

## Couleurs

```css
:root{color-scheme:light dark;--bg:light-dark(#ffffff,#141012);--ink:light-dark(#1e1416,#f1e9e7);--mute:light-dark(#6b5c5f,#b3a3a6);--line:light-dark(#e8dfdd,#3a2c2f);--soft:light-dark(#f7f1f0,#1f181a);--wine:light-dark(#7a1f33,#d76a80);--band:light-dark(#6a1a2c,#2a0d15);--blue:light-dark(#2d5f8f,#7fb0e0);--warn:light-dark(#b3261e,#ff8a80)}
:root[data-theme=light]{color-scheme:light}
:root[data-theme=dark]{color-scheme:dark}
```

| Variable | Clair | Sombre | Usage |
| --- | --- | --- | --- |
| `--bg` | #ffffff | #141012 | fond « feuille blanche » |
| `--ink` | #1e1416 | #f1e9e7 | texte |
| `--mute` | #6b5c5f | #b3a3a6 | texte secondaire, libellés |
| `--line` | #e8dfdd | #3a2c2f | filets, bordures |
| `--soft` | #f7f1f0 | #1f181a | fonds doux, boutons secondaires |
| `--wine` | #7a1f33 | #d76a80 | couleur principale, bouton principal, jour courant |
| `--band` | #6a1a2c | #2a0d15 | bandeau |
| `--blue` | #2d5f8f | #7fb0e0 | focus clavier ; **tout ce que l'IA a rempli ou propose** |
| `--warn` | #b3261e | #ff8a80 | alertes, écarts, erreurs |

- Texte du bandeau `#fff` ; sous-titre et onglets inactifs `#f0d3da`.
- Overlay des panneaux : `rgba(20,10,12,.45)`.
- Couleurs salariés : `#7a1f33 #2d5f8f #b5651d #3f7d5a #6b4c9a #1f7a7a #a33b6b #5b6470 #c0392b #8a6d1d` ; bloc : `border-left:4px solid var(--c)` + `color-mix(in srgb,var(--c) 16%,var(--bg))`.
- Bloc IA : fond `color-mix(in srgb,var(--blue) 8%,var(--bg))`, bordure `color-mix(in srgb,var(--blue) 30%,var(--bg))`, titre `--blue` ; champ rempli par l'IA : bordure `--blue`.
- Alerte : fond `color-mix(in srgb,var(--warn) 10%,var(--bg))`, bordure `color-mix(in srgb,var(--warn) 35%,var(--bg))`, mot-clé gras `--warn`.

## Polices

Google Fonts : Barlow Condensed 600/700 (titres, chiffres, noms ; `letter-spacing:-.01em ; line-height:1.05`) et Barlow 400/500/600 (texte 16px/1.5). `h1` du bandeau `clamp(34px,6vw,48px)` ; titre de section `clamp(26px,4vw,34px)` ; chiffre clé 700 `clamp(24px,4vw,30px)`. Chiffres de tableaux en `tabular-nums`.

## Composants

- **Bandeau** : fond `--band`, `padding:18px max(4vw,16px) 0`, onglets en bas (`border-radius:12px 12px 0 0`, `min-height:48px`, Barlow 600 16px) ; actif = fond `--bg`, texte `--ink`. Défilement horizontal sans barre ; sous 760px, onglets sur plusieurs lignes.
- **Contenu** : `max-width:1280px`, `padding:18px max(4vw,16px) 70px`.
- **Boutons** : `min-height:44px ; padding:0 16px ; radius 12px ;` fond `--soft`, bordure `--line`. Principal : `--wine`, texte blanc. Danger : texte `--warn`. Désactivé `.45`. Focus `outline:3px solid var(--blue); outline-offset:2px`.
- **Champs** : `min-height:46px ; radius 10px` ; libellé 14px `--mute` au-dessus.
- **Ligne de chiffres** : grille `repeat(auto-fit,minmax(9.5em,1fr))`, `gap:1px` sur fond `--line`, radius 14px ; valeurs Barlow Condensed 700.
- **Listes** : `border-top:2px solid var(--ink)`, lignes `border-bottom:1px solid var(--line)`, `padding:10px 2px`.
- **Panneaux** : par le bas sur téléphone (radius `18px 18px 0 0`), centrés sur ordinateur (radius 18px), `border:2px solid var(--ink)`, 560px max.
- **Pastilles** : radius 99px, 40px ; **segments** : actif fond `--ink` texte `--bg` ; **toast** : bas centre, fond `--ink`, 2,6 s.
- **Badgeuse / tablette** : boutons 84 à 112px, bord gauche 8px couleur du salarié.
- Coins : 6 (petits blocs), 10 (champs), 12 (boutons), 14 (cartes, chiffres), 18 (panneaux).
- Icônes SVG au trait (stroke 2), **jamais d'emoji**. `prefers-reduced-motion` respecté.
- Mode sombre automatique + choix manuel (Réglages > Établissement > Apparence, stocké par appareil).
- Cibles tactiles 44px mini, contraste AA ; téléphone, tablette, ordinateur.
