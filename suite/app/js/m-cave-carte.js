/* Cave (photo d'étiquette, emplacements, prix conseillé par coefficient, vin au verre)
   et La Carte (food / vins / softs, 14 allergènes, origine des viandes, QR code, marge par plat, traductions IA). */
(function () {
  'use strict';
  const S = window.Suite, db = () => S.db, C = () => S.calc;
  const ALLERGENES = [['gluten', 'Gluten'], ['crustaces', 'Crustacés'], ['oeufs', 'Œufs'], ['poissons', 'Poissons'], ['arachides', 'Arachides'], ['soja', 'Soja'], ['lait', 'Lait'], ['fruits_coque', 'Fruits à coque'], ['celeri', 'Céleri'], ['moutarde', 'Moutarde'], ['sesame', 'Sésame'], ['sulfites', 'Sulfites'], ['lupin', 'Lupin'], ['mollusques', 'Mollusques']];
  const libAll = k => (ALLERGENES.find(a => a[0] === k) || [, k])[1];
  const arrondi = x => Math.round(x * 2) / 2;
  const prixConseille = v => v.prix_achat_ht ? arrondi(v.prix_achat_ht * (v.coefficient || db().reglage('coef_vin', 3.2))) : null;
  const prixVerre = v => v.prix_achat_ht ? arrondi(v.prix_achat_ht / 6 * db().reglage('coef_verre', 4)) : null;

  // ================================================================ Cave
  function vueCave(el) {
    const V = db().all('vins'), coul = ['rouge', 'blanc', 'rosé', 'effervescent', 'autre'];
    el.innerHTML = S.figs([['Références', V.length], ['Bouteilles', S.num(V.reduce((a, v) => a + (+v.quantite || 0), 0), 1)], ['Valeur d’achat (HT)', S.eur(V.reduce((a, v) => a + (+v.quantite || 0) * (v.prix_achat_ht || 0), 0))], ['Au verre', V.filter(v => v.au_verre).length], ['À réassortir', V.filter(v => v.quantite < 6).length, 'moins de 6 bouteilles', V.some(v => v.quantite < 6) ? 'over' : '']]) +
      `<div class="tools"><p class="ex" style="margin:0">Coefficient par défaut ${S.num(db().reglage('coef_vin', 3.2), 2)} à la bouteille, ${S.num(db().reglage('coef_verre', 4), 2)} au verre (Réglages › Alertes et calculs).</p><div class="g"><button class="btn" id="vN">${S.icon('plus')}Ajouter</button><button class="btn main" id="vP">${S.icon('photo')}Photo de l’étiquette</button></div></div>` +
      coul.map(c => { const L = V.filter(v => (coul.includes(v.couleur) ? v.couleur : 'autre') === c); return L.length ? `<h3>${c[0].toUpperCase() + c.slice(1)}s</h3><div class="scroll"><table class="rec"><thead><tr><th>Vin</th><th class="l">Emplacement</th><th>Stock</th><th>Achat HT</th><th>Conseillé</th><th>Carte</th><th class="l"></th></tr></thead><tbody>${L.map(v => { const pc = prixConseille(v), carte = v.au_verre ? v.prix_verre_ttc : v.prix_vente_ttc; return `<tr data-id="${v.id}"><td><b>${S.esc(v.appellation)}</b> ${v.millesime || ''}<br><small style="color:var(--mute)">${S.esc(v.domaine)}</small></td><td class="l">${S.esc(v.emplacement || '')}</td><td class="${v.quantite < 6 ? 'over' : ''}">${S.num(v.quantite, 1)}</td><td>${v.prix_achat_ht ? S.eur2(v.prix_achat_ht) : '—'}</td><td class="v-ia">${v.au_verre ? (prixVerre(v) ? S.eur2(prixVerre(v)) + ' le verre' : '—') : pc ? S.eur2(pc) : '—'}</td><td>${carte ? S.eur2(carte) + (v.au_verre ? ' /verre' : '') : '—'}</td><td class="l"><button class="btn" data-o>Ouvrir</button></td></tr>`; }).join('')}</tbody></table></div>` : ''; }).join('') +
      `<p class="ex">La Cave transmet ses mouvements au Stock et ses prix à La Carte ; chaque vente en caisse déduit la bouteille (ou 1/6 au verre).</p>`;
    S.$('#vP').onclick = () => S.ia.prendre('etiquette_vin');
    S.$('#vN').onclick = () => ficheVin({ couleur: 'rouge', coefficient: db().reglage('coef_vin', 3.2), quantite: 6 });
    S.$$('[data-o]', el).forEach(b => b.onclick = () => ficheVin(db().get('vins', b.closest('tr').dataset.id)));
  }
  function ficheVin(v, r) {
    const neuf = !v.id, ia = !!r, f = k => ia && r[k] != null;
    const sh = S.ouvrir(`<h2 id="sheet-t">${neuf ? (ia ? 'Nouvelle référence · étiquette lue' : 'Nouveau vin') : S.esc(v.appellation + ' ' + (v.millesime || ''))}</h2>${S.ia.avertissementExemple(r)}
      <form id="fV"><div class="g2">${S.champ('Domaine', 'domaine', v.domaine || '', { ia: f('domaine') })}${S.champ('Appellation', 'appellation', v.appellation || '', { ia: f('appellation') })}</div>
      <div class="g3">${S.champ('Millésime', 'millesime', v.millesime || '', { type: 'number', ia: f('millesime') })}${S.champ('Couleur', 'couleur', v.couleur, { select: ['rouge', 'blanc', 'rosé', 'effervescent', 'autre'], ia: f('couleur') })}${S.champ('Région', 'region', v.region || '', { ia: f('region') })}</div>
      <div class="g3">${S.champ('Prix d’achat HT', 'prix_achat_ht', v.prix_achat_ht || '', { type: 'number', step: '0.01', ia: f('prix_achat_ht') })}${S.champ('Quantité (bouteilles)', 'quantite', v.quantite ?? 6, { type: 'number', step: '0.5' })}${S.champ('Emplacement', 'emplacement', v.emplacement || '')}</div>
      <div class="g3">${S.champ('Coefficient', 'coefficient', v.coefficient || db().reglage('coef_vin', 3.2), { type: 'number', step: '0.1' })}${S.champ('Prix bouteille TTC', 'prix_vente_ttc', v.prix_vente_ttc || '', { type: 'number', step: '0.5' })}${S.champ('Prix au verre TTC', 'prix_verre_ttc', v.prix_verre_ttc || '', { type: 'number', step: '0.5' })}</div>
      <label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" name="au_verre"${v.au_verre ? ' checked' : ''}> Servi au verre</label>
      <div class="ia" id="pc" style="margin-top:12px"></div>
      <div class="acts">${neuf ? '<button type="button" class="btn" data-fermer>Annuler</button>' : '<button type="button" class="btn" id="mv">Entrée / casse</button>'}<div class="g"><button class="btn main">${neuf ? 'Ajouter à la cave et à la carte' : 'Enregistrer'}</button></div></div></form>`);
    const maj = () => { const x = S.lireForm(sh); const pc = prixConseille(x), pv = prixVerre(x); sh.querySelector('#pc').innerHTML = `<div class="k">${S.icon('ia')}Prix conseillé</div><p>${pc ? S.eur2(pc) + ' la bouteille' : '—'}${pv ? ', ' + S.eur2(pv) + ' le verre' : ''} · coefficient ${S.num(x.coefficient, 2)} sur le prix d’achat HT.</p><button type="button" class="btn" id="app">Appliquer ces prix</button>`; sh.querySelector('#app').onclick = () => { sh.querySelector('[name=prix_vente_ttc]').value = pc || ''; sh.querySelector('[name=prix_verre_ttc]').value = pv || ''; }; };
    S.$$('input,select', sh).forEach(i => i.addEventListener('change', maj)); maj();
    const mv = sh.querySelector('#mv'); if (mv) mv.onclick = () => { const q = prompt('Bouteilles entrées (nombre positif) ou cassées (négatif)'); if (!q || isNaN(+q)) return; db().upd('vins', v.id, { quantite: (+v.quantite || 0) + +q }); db().add('mouvements_cave', { vin_id: v.id, quantite: +q, type: +q > 0 ? 'entree' : 'casse', origine: 'Saisie manuelle' }); S.fermer(); S.rendre(); };
    sh.querySelector('#fV').onsubmit = e => {
      e.preventDefault(); const x = S.lireForm(sh); x.millesime = x.millesime || null;
      if (neuf) {
        const nom = x.appellation + (x.millesime ? ' ' + x.millesime : '') + (x.au_verre ? '' : ' (75 cl)');
        const a = db().add('articles', { type: 'vin', nom, categorie: x.au_verre ? 'Vins au verre' : 'Pots & bouteilles', taux_tva: 20, prix_achat_ht: x.prix_achat_ht, prix_vente_ttc: x.au_verre ? x.prix_verre_ttc : x.prix_vente_ttc, vendu_en_caisse: false });
        const nv = db().add('vins', Object.assign(x, { article_id: a.id, lu_par_ia: ia }));
        db().add('mouvements_cave', { vin_id: nv.id, quantite: x.quantite, type: 'entree', origine: ia ? 'Photo d’étiquette' : 'Saisie' });
        const rub = db().all('rubriques', ru => ru.nom === a.categorie)[0];
        if (rub) db().add('elements_carte', { rubrique_id: rub.id, article_id: a.id, nom: x.domaine + ' · ' + x.appellation + (x.millesime ? ' ' + x.millesime : ''), prix_ttc: a.prix_vente_ttc || 0, allergenes: ['sulfites'], visible: true, ordre: 99 });
        S.toast('Ajouté à la cave' + (rub ? ' et à la carte (à publier)' : ''));
      } else { db().upd('vins', v.id, x); const a = db().get('articles', v.article_id); if (a) db().upd('articles', a.id, { prix_achat_ht: x.prix_achat_ht }); S.toast('Vin enregistré'); }
      S.fermer(); S.rendre();
    };
  }
  S.ia.formulaires.etiquette_vin = r => { S.aller('cave'); ficheVin({ couleur: r.couleur || 'rouge', coefficient: db().reglage('coef_vin', 3.2), quantite: 6, ...r }, r); };

  // ================================================================ La Carte
  function vueCarte(el, st) {
    const K = db().all('cartes'); if (!st.carte || !K.find(k => k.id === st.carte)) st.carte = (K[0] || {}).id;
    const k = db().get('cartes', st.carte); if (!k) { el.innerHTML = '<p class="note">Aucune carte.</p>'; return; }
    const R = db().all('rubriques', { carte_id: k.id }).sort((a, b) => a.ordre - b.ordre);
    const modifiee = db().all('elements_carte', e => R.some(r => r.id === e.rubrique_id) && (!k.publiee_le || e.modifie_le > k.publiee_le)).length;
    el.innerHTML = `<div class="tools"><div class="pre" id="kc" style="margin:0">${K.map(x => `<button type="button" data-k="${x.id}" aria-pressed="${x.id === k.id}">${S.esc(x.nom)}</button>`).join('')}</div>
      <div class="g"><button class="btn" id="cPh">${S.icon('photo')}Carte papier</button><button class="btn" id="cQR">${S.icon('qr')}QR code</button><button class="btn main" id="cPub">${S.icon('send')}Publier${modifiee ? ' (' + modifiee + ' modif.)' : ''}</button></div></div>
      <p class="ex">Publiée le ${k.publiee_le ? S.dd(k.publiee_le.slice(0, 10)) : '—'}. La publication met à jour les articles et les prix de la caisse, et propose une publication dans Ma Com’.</p>
      ${R.map(r => { const E = db().all('elements_carte', { rubrique_id: r.id }).sort((a, b) => a.ordre - b.ordre); return `<h3>${S.esc(r.nom)}</h3><ul class="list">${E.map(e => { const cout = e.article_id ? C().coutPlat(e.article_id) : e.cout_revient, a = db().get('articles', e.article_id) || { taux_tva: 10 }, ht = e.prix_ttc / (1 + a.taux_tva / 100); return `<li data-id="${e.id}" style="${e.visible ? '' : 'opacity:.55'}"><div><span class="t">${S.esc(e.nom)}${e.propose_par_ia ? ' <span class="tag ia">lu par l’assistant</span>' : ''}</span><small>${e.allergenes.length ? 'Allergènes : ' + e.allergenes.map(libAll).join(', ') : k.type === 'food' ? '<span class="over">allergènes à renseigner</span>' : ''}${e.origine_viande ? ' · ' + S.esc(e.origine_viande) : ''}${cout != null ? ` · coût ${S.eur2(cout)}, marge ${S.eur2(ht - cout)} (${S.pct(cout / ht)})` : ''}</small></div><div class="b"><b style="font:700 20px 'Barlow Condensed',sans-serif;align-self:center">${S.eur2(e.prix_ttc)}</b><button class="btn" data-e>Modifier</button></div></li>`; }).join('')}<li><button class="add" data-n="${r.id}">+ Ajouter à « ${S.esc(r.nom)} »</button></li></ul>`; }).join('')}`;
    S.$('#kc').onclick = e => { const b = e.target.closest('[data-k]'); if (b) { st.carte = b.dataset.k; S.rendre(); } };
    S.$$('[data-e]', el).forEach(b => b.onclick = () => ficheElement(db().get('elements_carte', b.closest('li').dataset.id), k));
    S.$$('[data-n]', el).forEach(b => b.onclick = () => ficheElement({ rubrique_id: b.dataset.n, nom: '', prix_ttc: 0, allergenes: [], visible: true, ordre: 99 }, k));
    S.$('#cPub').onclick = () => publier(k, R);
    S.$('#cPh').onclick = () => S.ia.prendre('carte_papier');
    S.$('#cQR').onclick = () => S.ouvrir(`<h2 id="sheet-t">QR code de la carte</h2><p>Le QR code renvoie vers la carte publiée, avec les allergènes et l’origine des viandes, en français et dans les langues traduites.</p><p class="note">Adresse prévue : <b>https://carte.&lt;domaine de la suite&gt;/${S.esc(db().etabId.slice(0, 8))}</b><br>Le QR code imprimable sera généré dès que le domaine public de la suite sera choisi (mise en ligne).</p><div class="acts"><button class="btn main" data-fermer>Fermer</button></div>`);
  }
  function ficheElement(e, k) {
    const neuf = !e.id;
    const sh = S.ouvrir(`<h2 id="sheet-t">${neuf ? 'Nouvel élément' : S.esc(e.nom)}</h2>
      <form id="fK">${S.champ('Nom', 'nom', e.nom, { req: true, ia: !!e.propose_par_ia })}${S.champ('Description', 'description', e.description || '', { area: true })}
      <div class="g2">${S.champ('Prix TTC', 'prix_ttc', e.prix_ttc, { type: 'number', step: '0.1', ia: !!e.propose_par_ia })}${S.champ('Origine des viandes', 'origine_viande', e.origine_viande || '', { ph: 'ex. Bœuf né, élevé et abattu en France' })}</div>
      <label>Allergènes (14 allergènes réglementaires)</label><div class="allerg">${ALLERGENES.map(([kk, l]) => `<label><input type="checkbox" name="al_${kk}"${e.allergenes.includes(kk) ? ' checked' : ''}> ${l}</label>`).join('')}</div>
      <label>Traductions</label><div id="tr">${Object.entries(e.traductions || {}).map(([lg, t]) => `<p class="v-ia" style="margin:4px 0">${lg.toUpperCase()} : ${S.esc(t)}</p>`).join('') || '<p class="ex" style="margin:4px 0">Aucune.</p>'}</div>
      <div class="pre"><button type="button" id="trd">${S.icon('ia')} Traduire (anglais, italien)</button></div>
      <label style="display:flex;gap:8px;align-items:center;color:var(--ink);margin-top:12px"><input type="checkbox" name="visible"${e.visible ? ' checked' : ''}> Visible sur la carte</label>
      <div class="acts">${neuf ? '<button type="button" class="btn" data-fermer>Annuler</button>' : '<button type="button" class="btn warn" id="kDel">Retirer</button>'}<div class="g"><button class="btn main">Enregistrer</button></div></div></form>`);
    let trad = Object.assign({}, e.traductions);
    sh.querySelector('#trd').onclick = async () => { const nom = sh.querySelector('[name=nom]').value; for (const lg of ['en', 'it']) trad[lg] = await S.ia.texte('traduction', { nom, langue: lg }); sh.querySelector('#tr').innerHTML = Object.entries(trad).map(([lg, t]) => `<p class="v-ia" style="margin:4px 0">${lg.toUpperCase()} : ${S.esc(t)}</p>`).join(''); };
    sh.querySelector('#fK').onsubmit = ev => {
      ev.preventDefault(); const v = S.lireForm(sh), al = ALLERGENES.map(a => a[0]).filter(a => v['al_' + a]);
      const row = { nom: v.nom, description: v.description, prix_ttc: v.prix_ttc, origine_viande: v.origine_viande || null, allergenes: al, visible: v.visible, traductions: trad, propose_par_ia: false };
      if (neuf) db().add('elements_carte', Object.assign({ rubrique_id: e.rubrique_id, ordre: 99 }, row)); else db().upd('elements_carte', e.id, row);
      S.fermer(); S.toast('Enregistré · à publier'); S.rendre();
    };
    const d = sh.querySelector('#kDel'); if (d) d.onclick = () => { db().del('elements_carte', e.id); S.fermer(); S.rendre(); };
  }
  function publier(k, R) {
    const sans = db().all('elements_carte', e => R.some(r => r.id === e.rubrique_id) && e.visible && k.type === 'food' && !e.allergenes.length);
    if (sans.length) S.toast(sans.length + ' plat(s) sans allergènes renseignés : à vérifier');
    db().upd('cartes', k.id, { publiee_le: new Date().toISOString() });
    const noms = {}; R.forEach(r => noms[r.id] = r.nom);
    db().emettre('carte.publiee', 'carte', { carte_id: k.id, rubriques: R.map(r => r.id), rubriqueNom: noms, texte: k.nom + ' publiée', detail: 'Articles et prix de la caisse mis à jour' });
    if (db().moduleActif('macom')) db().add('publications', { reseaux: ['instagram', 'facebook', 'google'], texte: 'Nouvelle carte au ' + db().etab().nom + ' ! ' + db().all('elements_carte', e => R.some(r => r.id === e.rubrique_id) && e.visible).slice(0, 3).map(e => e.nom).join(', ') + '… À découvrir dès ce midi.', statut: 'proposee', propose_par_ia: true, prevue_le: new Date(Date.now() + 864e5).toISOString() });
    S.toast('Carte publiée : prix de la caisse mis à jour'); S.rendre();
  }
  S.ia.formulaires.carte_papier = r => {
    S.fermer();
    S.aller('carte');
    let n = 0;
    (r.rubriques || []).forEach(rb => { const ru = db().all('rubriques', x => x.nom.toLowerCase() === rb.nom.toLowerCase())[0]; if (!ru) return; rb.elements.forEach(e => { db().add('elements_carte', { rubrique_id: ru.id, nom: e.nom, prix_ttc: e.prix, allergenes: [], visible: false, ordre: 98, propose_par_ia: true, exemple: !!r.exemple }); n++; }); });
    S.toast(n + ' plat(s) lus : en bleu, masqués jusqu’à vérification' + (r.exemple ? ' (lecture d’exemple)' : '')); S.rendre();
  };

  S.module({ id: 'cave', etat: {}, sous: 'Références, emplacements, prix conseillés, vins au verre', rendre: vueCave });
  S.module({ id: 'carte', etat: {}, sous: 'Food, vins et softs · allergènes, origine des viandes, marges, QR code', rendre: vueCarte });
})();
