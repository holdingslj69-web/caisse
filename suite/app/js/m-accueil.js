/* Accueil : chiffres du jour, « À valider », remontées automatiques de la nuit, propositions de l'assistant.
   Contient aussi les calculs partagés (Suite.calc) utilisés par plusieurs modules. */
(function () {
  'use strict';
  const S = window.Suite, db = () => S.db;

  const calc = {
    caJour(j = S.today(), ht = false) { return db().all('ventes', v => v.jour === j).reduce((a, v) => a + (ht ? v.montant_ht : v.montant_ttc), 0); },
    caPeriode(a, b, ht = true) { return db().all('ventes', v => v.jour >= a && v.jour <= b).reduce((s, v) => s + (ht ? v.montant_ht : v.montant_ttc), 0); },
    heuresCreneau(c) { return c.reel_debut && c.reel_fin ? S.dur(c.reel_debut, c.reel_fin, c.pause_min) : S.dur(c.debut, c.fin, c.pause_min); },
    coutCreneau(c) { const s = db().get('salaries', c.salarie_id) || {}; return this.heuresCreneau(c) * (+s.taux_horaire || 0) * (+db().reglage('charges', 1.4) || 1.4); },
    masseJour(j = S.today()) { return db().all('creneaux', c => c.jour === j && !c.propose_par_ia).reduce((a, c) => a + this.coutCreneau(c), 0); },
    stock(articleId) { return db().all('mouvements_stock', m => m.article_id === articleId).reduce((a, m) => a + (+m.quantite || 0), 0); },
    coutPlat(articleId) {
      const f = db().all('fiches_techniques', { article_id: articleId })[0]; if (!f) return null;
      return db().all('ingredients_fiche', { fiche_id: f.id }).reduce((a, i) => a + i.quantite * ((db().get('articles', i.article_id) || {}).prix_achat_ht || 0), 0);
    },
    coutVente(v) {
      if (!v.article_id) return null;
      const c = this.coutPlat(v.article_id); if (c != null) return c * v.quantite;
      const vin = db().all('vins', { article_id: v.article_id })[0];
      if (vin && vin.prix_achat_ht) { const a = db().get('articles', v.article_id); return v.quantite * vin.prix_achat_ht / (/verre/i.test(a.categorie) ? 6 : 1); }
      return null;
    },
    foodCost(jours = 7) {
      const a = S.addD(S.today(), -jours), b = S.today(); let cout = 0, ca = 0;
      db().all('ventes', v => v.jour > a && v.jour <= b).forEach(v => { const c = this.coutVente(v); if (c != null) { cout += c; ca += v.montant_ht; } });
      return ca ? cout / ca : NaN;
    },
    noteGoogle() { const g = db().all('avis', a => a.source === 'google' && a.note); return g.length ? g.reduce((s, a) => s + a.note, 0) / g.length : NaN; },
    couvertsResa(j = S.today()) { return db().all('reservations', r => r.debut.slice(0, 10) === j && r.statut !== 'annulee').reduce((a, r) => a + r.couverts, 0); },
  };
  S.calc = calc;

  // Validation en un geste depuis l'Accueil : chaque module peut fournir son validateur.
  S.validateurs = S.validateurs || {};
  const tagMod = m => `<span class="tag">${S.esc(S.LIB[m] || m)}</span>`;

  S.module({
    id: 'accueil',
    sous: () => db().etab().nom + ' · ' + S.dLong(S.today()),
    rendre(el) {
      const d = db(), auj = S.today(), j7 = S.addD(auj, -7);
      const ca = calc.caJour(auj), ca7 = calc.caJour(j7), masse = calc.masseJour(auj), caHT = calc.caJour(auj, true);
      let prevu = 0, n = 0; for (let k = 1; k <= 4; k++) { const v = calc.caJour(S.addD(auj, -7 * k), true); if (v) { prevu += v; n++; } } prevu = n ? prevu / n : 0;
      const base = Math.max(caHT, prevu), ratio = base ? masse / base : NaN, fc = calc.foodCost(7), note = calc.noteGoogle();
      const sMasse = d.reglage('alerte_masse_salariale', 38) / 100, sFc = d.reglage('alerte_food_cost', 32) / 100;
      const av = d.all('a_valider', x => x.statut === 'en_attente' && d.moduleActif(x.module) !== false);
      const nuit = d.all('evenements', e => e.nuit || (e.cree_le > new Date(Date.now() - 864e5).toISOString() && ['caisse.cloture', 'facture.recue', 'avis.nouveaux', 'stock.seuils', 'carte.publiee', 'facture.validee', 'commande.recue', 'devis.signe'].includes(e.type))).sort((a, b) => (b.cree_le || '').localeCompare(a.cree_le || '')).slice(0, 8);
      const props = propositions();
      el.innerHTML = S.figs([
        ['CA du jour (TTC)', S.eur(ca), ca7 ? (ca >= ca7 ? '+' : '') + S.pct((ca - ca7) / ca7) + ' vs ' + S.JL[(S.pd(j7).getDay() + 6) % 7] + ' dernier' : 'en direct de la caisse'],
        ['Masse salariale / CA', S.pct(ratio), S.eur(masse) + ' / ' + S.eur(base) + ' HT ' + (caHT >= prevu ? 'réalisés' : 'prévus'), ratio > sMasse ? 'over' : ''],
        ['Food cost (7 j)', S.pct(fc), 'seuil ' + S.pct(sFc), fc > sFc ? 'over' : ''],
        ['Note Google', isFinite(note) ? S.num(note, 1) + ' / 5' : '—', d.all('avis', a => a.source === 'google').length + ' avis'],
        d.moduleActif('reservations') && ['Couverts réservés', calc.couvertsResa(auj), 'aujourd’hui'],
      ]) + `
      <div class="cols">
        <section>
          <h2 class="sec">À valider <small style="font:500 16px Barlow,sans-serif;color:var(--mute)">${av.length ? '· environ ' + Math.max(1, Math.round(av.length * 0.8)) + ' minute' + (av.length > 1 ? 's' : '') : ''}</small></h2>
          <ul class="list" id="av">${av.length ? av.map(x => `<li data-id="${x.id}">
            <div><span class="t">${S.esc(x.titre)}</span><small>${S.esc(x.detail || '')}</small>
              <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">${tagMod(x.module)}${x.propose_par === 'ia' ? `<span class="tag ia">${S.icon('ia')}Proposé par l’assistant</span>` : `<span class="tag">${S.icon('auto')}Remontée automatique</span>`}</div></div>
            <div class="b"><button class="btn" data-voir="${x.module}">Voir</button><button class="btn main" data-ok>${S.icon('ok')}Valider</button><button class="btn" data-non aria-label="Refuser">${S.icon('x')}</button></div></li>`).join('') : S.vide('Rien à valider : tout est à jour.')}</ul>
          <h2 class="sec">Remontées automatiques de la nuit</h2>
          <ul class="list">${nuit.length ? nuit.map(e => `<li><div><span class="t">${S.icon('auto')} ${S.esc((e.charge && e.charge.texte) || libEv(e))}</span><small>${S.esc((e.charge && e.charge.detail) || '')} · ${S.hm(e.cree_le)}</small></div>${tagMod(e.source)}</li>`).join('') : S.vide('Aucune remontée cette nuit.')}</ul>
        </section>
        <section>
          <h2 class="sec">L’assistant vous propose</h2>
          ${props.length ? props.map(p => S.iaBloc(p.t, `<p>${p.d}</p>`, p.a ? `<button class="btn" data-aller="${p.a}">${S.esc(p.l || 'Ouvrir')}</button>` : '')).join('') : '<p class="ex">Pas de proposition pour l’instant.</p>'}
          <p class="ex">L’assistant propose, vous validez. Ce qu’il peut faire seul se règle dans Réglages › Assistant IA.</p>
        </section>
      </div>`;
      S.$$('[data-voir]', el).forEach(b => b.onclick = () => S.aller(b.dataset.voir));
      S.$$('[data-aller]', el).forEach(b => b.onclick = () => S.aller(b.dataset.aller));
      S.$$('#av [data-ok]', el).forEach(b => b.onclick = () => { const x = d.get('a_valider', b.closest('li').dataset.id); const v = S.validateurs[x.module]; if (v && v(x) === false) return; d.upd('a_valider', x.id, { statut: 'valide', valide_le: new Date().toISOString() }); S.toast('Validé'); S.rendre(); });
      S.$$('#av [data-non]', el).forEach(b => b.onclick = () => { d.upd('a_valider', b.closest('li').dataset.id, { statut: 'refuse', valide_le: new Date().toISOString() }); S.toast('Refusé : rien n’a été fait'); S.rendre(); });
    },
  });
  const libEv = e => ({ 'caisse.vente': 'Vente encaissée', 'caisse.cloture': 'Clôture de caisse', 'carte.publiee': 'Carte publiée : prix de la caisse mis à jour', 'facture.validee': 'Facture validée', 'commande.recue': 'Livraison réceptionnée', 'devis.signe': 'Devis signé' }[e.type] || e.type);

  function propositions() {
    const d = db(), out = [];
    // hausses de prix → plats concernés
    d.all('lignes_facture', l => l.prix_precedent_ht && l.prix_unitaire_ht > l.prix_precedent_ht * 1.05).slice(0, 2).forEach(l => {
      const hausse = (l.prix_unitaire_ht - l.prix_precedent_ht) / l.prix_precedent_ht;
      const plats = d.all('ingredients_fiche', { article_id: l.article_id }).map(i => (d.get('articles', (d.get('fiches_techniques', i.fiche_id) || {}).article_id) || {}).nom).filter(Boolean);
      out.push({ t: `${l.libelle} : +${S.pct(hausse).replace(' ', ' ')}`, d: `Le prix d’achat passe de ${S.eur2(l.prix_precedent_ht)} à ${S.eur2(l.prix_unitaire_ht)} HT. ${plats.length ? 'Plats concernés : ' + S.esc(plats.join(', ')) + '. Vérifier la marge dans La Carte.' : ''}`, a: 'carte', l: 'Voir les marges' });
    });
    const bas = d.all('seuils').filter(s => calc.stock(s.article_id) < s.seuil);
    if (bas.length) out.push({ t: `${bas.length} produit${bas.length > 1 ? 's' : ''} sous le seuil`, d: 'Une commande est préparée d’après le stock, les ventes et les jours de livraison : ' + S.esc(bas.slice(0, 4).map(s => d.get('articles', s.article_id).nom).join(', ')) + '.', a: 'commandes', l: 'Préparer la commande' });
    const pub = d.all('publications', p => p.statut === 'proposee');
    if (pub.length && d.moduleActif('macom')) out.push({ t: pub.length + ' publication' + (pub.length > 1 ? 's' : '') + ' prête' + (pub.length > 1 ? 's' : ''), d: S.esc(pub[0].texte.slice(0, 110)) + '…', a: 'macom', l: 'Relire' });
    const fc = calc.foodCost(7);
    if (fc > d.reglage('alerte_food_cost', 32) / 100) out.push({ t: 'Food cost au-dessus du seuil', d: `${S.pct(fc)} sur 7 jours. L’assistant peut proposer des ajustements de prix plat par plat.`, a: 'carte', l: 'Voir La Carte' });
    return out;
  }
})();
