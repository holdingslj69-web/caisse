/* Planning (reprise de Schedule) : plannings, congés, pointage tablette, alertes HCR, planning proposé par l'IA.
   Branché sur le socle : salaries (référentiel), creneaux / semaines / demandes / pointages (tables du module),
   CA de la caisse (ventes) pour le ratio masse salariale / CA. */
(function () {
  'use strict';
  const S = window.Suite, db = () => S.db, C = () => S.calc;
  const POSTES = ['Direction', 'Cuisine', 'Salle', 'Bar', 'Plonge', 'Autre'];
  const PRESETS = [['Matin', '07:00', '14:00', 30, '10:30'], ['Midi', '10:00', '15:00', 30, '11:00'], ['Soir', '18:00', '23:30', 30, '18:30'], ['Journée', '10:00', '22:00', 60, '15:30']];
  const DTYPES = ['Congés payés', 'Repos / jour off', 'Absence (sans solde)', 'Maladie', 'Échange de service', 'Autre'];
  const pi = p => { const i = POSTES.indexOf(p); return i < 0 ? 9 : i; };
  const emps = () => db().all('salaries', s => s.actif !== false).sort((a, b) => pi(a.poste) - pi(b.poste) || (a.nom || '').localeCompare(b.nom || ''));
  const crx = (a, b) => db().all('creneaux', c => c.jour >= a && c.jour <= b);
  const hashCode = async c => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('pointage|' + db().etabId + '|' + c)))].map(b => b.toString(16).padStart(2, '0')).join('');
  const absDe = (sid, j) => db().all('demandes', x => x.salarie_id === sid && x.statut === 'acceptee' && x.type !== 'Échange de service' && x.du <= j && (x.au || x.du) >= j)[0];

  // ---------- alertes (repères de la convention HCR, comme dans Schedule) ----------
  function alertes(w) {
    const out = {}, list = [], add = (k, m, who) => { (out[k] = out[k] || []).push(m); list.push('<b style="color:inherit">' + S.esc(who) + '</b> : ' + S.esc(m)); };
    const pub = (db().all('semaines', { semaine: w })[0] || {}).publie_le;
    const by = {};
    crx(w, S.addD(w, 6)).forEach(c => (by[c.salarie_id] = by[c.salarie_id] || []).push(c));
    Object.entries(by).forEach(([sid, arr]) => {
      const e = db().get('salaries', sid) || { nom: 'Ancien salarié' }, mn = !!e.mineur, lim = mn ? 8 : e.poste === 'Cuisine' ? 11 : 11.5, rest = mn ? 720 : 660, wmax = mn ? 35 : 48, days = {};
      let tot = 0;
      arr.forEach(c => {
        const J = S.JL[(S.pd(c.jour).getDay() + 6) % 7], di = Math.round((S.pd(c.jour) - S.pd(w)) / 864e5), st = di * 1440 + S.tm(c.debut), span = S.dur(c.debut, c.fin, 0), p = +c.pause_min || 0, k = sid + '|' + c.jour, h = S.dur(c.debut, c.fin, p);
        (days[c.jour] = days[c.jour] || []).push({ st, en: st + span * 60, h }); tot += h;
        if (mn && span > 4.5 && p < 30) add(k, 'pause de 30 min obligatoire après 4h30 (mineur) le ' + J, e.nom);
        else if (!mn && span - p / 60 >= 6 && p < 20) add(k, 'pause de 20 min obligatoire dès 6h de travail le ' + J, e.nom);
        const ab = absDe(sid, c.jour); if (ab) add(k, 'service prévu le ' + J + ' alors que « ' + ab.type.toLowerCase() + ' » est accepté', e.nom);
        if (pub && c.modifie_le > pub && !c.propose_par_ia) { const n = Math.round((S.pd(c.jour) - S.pd(c.modifie_le.slice(0, 10))) / 864e5); if (n >= 0 && n < 8) add(k, 'service du ' + J + ' modifié ' + (n < 1 ? 'le jour même' : n + ' j avant') + ' : délai de prévenance de 8 jours, accord du salarié nécessaire', e.nom); }
      });
      const keys = Object.keys(days).sort();
      keys.forEach((j, i) => {
        const h = days[j].reduce((a, x) => a + x.h, 0), J = S.JL[(S.pd(j).getDay() + 6) % 7];
        if (h > lim) add(sid + '|' + j, S.hf(h) + ' le ' + J + ' (max ' + S.hf(lim) + ')', e.nom);
        if (i && S.addD(keys[i - 1], 1) === j) { const end = Math.max(...days[keys[i - 1]].map(x => x.en)), st = Math.min(...days[j].map(x => x.st)); if (st - end < rest) add(sid + '|' + j, 'repos de ' + S.hf((st - end) / 60) + ' avant le ' + J + ' (min ' + S.hf(rest / 60) + ')', e.nom); }
      });
      if (keys.length >= 7) add(sid + '|week', 'aucun jour de repos dans la semaine', e.nom);
      if (tot > wmax) add(sid + '|week', S.hf(tot) + ' sur la semaine (max ' + wmax + 'h)', e.nom);
    });
    return { out, list };
  }

  const caPrevu = j => { let s = 0, n = 0; for (let k = 1; k <= 4; k++) { const v = C().caJour(S.addD(j, -7 * k), true); if (v) { s += v; n++; } } return n ? s / n : 0; };
  const caJourHT = j => j <= S.today() ? C().caJour(j, true) || (j === S.today() ? 0 : 0) : 0;

  function chip(c, al) {
    const e = db().get('salaries', c.salarie_id) || { couleur: '#5b6470' };
    const reel = c.reel_debut ? `réel ${c.reel_debut}–${c.reel_fin || '…'}` : (+c.pause_min ? 'pause ' + c.pause_min + ' min' + (c.pause_heure ? ' à ' + c.pause_heure : '') : 'sans pause');
    return `<button class="chip${al ? ' al' : ''}${c.propose_par_ia ? ' ia' : ''}" style="--c:${e.couleur}" data-c="${c.id}" title="${al ? S.esc(al.join(' · ')) : ''}">${c.debut}–${c.fin}<small>${S.esc(reel)}${c.propose_par_ia ? ' · proposé' : ''}</small></button>`;
  }

  // ---------- vue Planning ----------
  function vuePlanning(el, st) {
    const w = st.semaine, days = [...Array(7)].map((_, i) => S.addD(w, i)), cs = crx(w, days[6]), al = alertes(w), E = emps(), auj = S.today();
    const sem = db().all('semaines', { semaine: w })[0], propose = cs.some(c => c.propose_par_ia);
    const hT = cs.filter(c => !c.propose_par_ia).reduce((a, c) => a + S.dur(c.debut, c.fin, c.pause_min), 0);
    const coutT = cs.filter(c => !c.propose_par_ia).reduce((a, c) => a + C().coutCreneau(c), 0);
    const caT = days.reduce((a, j) => a + (j < auj ? C().caJour(j, true) : caPrevu(j)), 0);
    const mobile = innerWidth < 700 && st.mode !== 'semaine';
    el.innerHTML = `
      <div class="tools"><div class="g"><button class="btn" id="pPrev" aria-label="Semaine précédente">${S.icon('back')}</button><b style="font:700 22px 'Barlow Condensed',sans-serif;align-self:center;min-width:9em;text-align:center">Semaine du ${S.dd(w)}</b><button class="btn" id="pNext" aria-label="Semaine suivante">${S.icon('next')}</button><button class="btn" id="pAuj">Cette semaine</button></div>
      <div class="g"><button class="btn" id="pIA">${S.icon('ia')}Proposer la semaine</button><button class="btn main" id="pPub"${propose ? ' disabled' : ''}>${S.icon('send')}${sem && sem.publie_le ? 'Renvoyer à l’équipe' : 'Envoyer à l’équipe'}</button></div></div>
      ${S.figs([['Heures prévues', S.hf(hT)], ['Coût chargé', S.eur(coutT), '× ' + S.num(db().reglage('charges', 1.4), 2) + ' de charges'], ['CA HT (réel + prévu)', S.eur(caT)], ['Masse salariale / CA', S.pct(caT ? coutT / caT : NaN), '', caT && coutT / caT > db().reglage('alerte_masse_salariale', 38) / 100 ? 'over' : ''], ['Alertes HCR', al.list.length, sem && sem.publie_le ? 'envoyé le ' + S.dd(sem.publie_le) : 'pas encore envoyé', al.list.length ? 'over' : '']])}
      ${propose ? S.iaBloc('Planning proposé par l’assistant', `<p>D’après la semaine type, les congés validés et le CA prévu (${S.eur(caT)} HT). Les créneaux en pointillés bleus sont des propositions : modifiez-les si besoin, puis validez.</p>`, `<button class="btn" id="pIAno">Retirer la proposition</button><button class="btn main" id="pIAok">${S.icon('ok')}Valider le planning</button>`) : ''}
      ${S.alerte('Alertes de la semaine (convention HCR)', al.list.slice(0, 8))}
      ${mobile ? vueJour(st, days, cs, al) : `<div class="scroll"><table class="grid"><thead><tr><th>Équipe</th>${days.map(j => `<th class="${j === auj ? 'today' : ''}">${S.JOURS[(S.pd(j).getDay() + 6) % 7]} ${S.pd(j).getDate()}</th>`).join('')}<th>Total</th></tr></thead><tbody>
      ${E.map(e => { const mine = cs.filter(c => c.salarie_id === e.id), h = mine.reduce((a, c) => a + S.dur(c.debut, c.fin, c.pause_min), 0);
        return `<tr><td><div class="who" style="--c:${e.couleur}"><span class="dot"></span><div><b>${S.esc(e.nom)}</b><small>${S.esc(e.poste)} · ${e.contrat_heures}h</small></div></div></td>
        ${days.map(j => { const ab = absDe(e.id, j); return `<td>${ab ? `<div class="chip" style="--c:var(--line);cursor:default">${S.esc(ab.type)}</div>` : ''}${mine.filter(c => c.jour === j).sort((a, b) => S.tm(a.debut) - S.tm(b.debut)).map(c => chip(c, al.out[e.id + '|' + j])).join('')}<button class="add" data-add="${e.id}|${j}" aria-label="Ajouter un service à ${S.esc(e.nom)} le ${S.dd(j)}">+</button></td>`; }).join('')}
        <td><span class="tot ${h > e.contrat_heures ? 'over' : ''}">${S.hf(h)}<small>${h > e.contrat_heures ? '+' + S.hf(h - e.contrat_heures) : ''}</small></span></td></tr>`; }).join('')}
      </tbody><tfoot><tr><td>Coût / CA</td>${days.map(j => { const co = cs.filter(c => c.jour === j && !c.propose_par_ia).reduce((a, c) => a + C().coutCreneau(c), 0), ca = j < auj ? C().caJour(j, true) : j === auj ? Math.max(C().caJour(j, true), caPrevu(j)) : caPrevu(j); return `<td>${S.eur(co)}<br><span class="${ca && co / ca > db().reglage('alerte_masse_salariale', 38) / 100 ? 'over' : ''}">${ca ? S.pct(co / ca) : '—'}</span> ${j > auj ? '<small>(prévu)</small>' : ''}</td>`; }).join('')}<td></td></tr></tfoot></table></div>`}
      <p class="ex">Ratio calculé en direct avec le CA de la caisse (HT) ; jours à venir : moyenne des 4 mêmes jours précédents. Charges sociales : réglage « coefficient de charges » (Réglages › Établissement).</p>`;
    S.$('#pPrev').onclick = () => { st.semaine = S.addD(w, -7); S.rendre(); };
    S.$('#pNext').onclick = () => { st.semaine = S.addD(w, 7); S.rendre(); };
    S.$('#pAuj').onclick = () => { st.semaine = S.monday(auj); st.jour = auj; S.rendre(); };
    S.$('#pIA').onclick = () => proposer(w);
    S.$('#pPub').onclick = () => publier(w);
    if (propose) { S.$('#pIAok').onclick = () => validerProposition(w); S.$('#pIAno').onclick = () => { cs.filter(c => c.propose_par_ia).forEach(c => db().del('creneaux', c.id)); S.toast('Proposition retirée'); S.rendre(); }; }
    S.$$('[data-c]', el).forEach(b => b.onclick = () => editer(db().get('creneaux', b.dataset.c)));
    S.$$('[data-add]', el).forEach(b => b.onclick = () => { const [sid, j] = b.dataset.add.split('|'); editer({ salarie_id: sid, jour: j, debut: '10:00', fin: '15:00', pause_min: 30, pause_heure: '11:00' }); });
    S.$$('[data-jour]', el).forEach(b => b.onclick = () => { st.jour = b.dataset.jour; S.rendre(); });
  }
  function vueJour(st, days, cs, al) {
    if (!days.includes(st.jour)) st.jour = days.includes(S.today()) ? S.today() : days[0];
    const j = st.jour, du = cs.filter(c => c.jour === j).sort((a, b) => S.tm(a.debut) - S.tm(b.debut));
    return `<div class="days">${days.map(d => `<button data-jour="${d}" aria-pressed="${d === j}">${S.JOURS[(S.pd(d).getDay() + 6) % 7]}<b>${S.pd(d).getDate()}</b></button>`).join('')}</div>
      <ul class="list">${emps().map(e => { const m = du.filter(c => c.salarie_id === e.id), ab = absDe(e.id, j); return `<li style="grid-template-columns:minmax(0,130px) minmax(0,1fr)"><div class="who" style="--c:${e.couleur}"><span class="dot"></span><div><b>${S.esc(e.nom)}</b><small>${S.esc(e.poste)}</small></div></div><div>${ab ? `<div class="chip" style="--c:var(--line)">${S.esc(ab.type)}</div>` : ''}${m.map(c => chip(c, al.out[e.id + '|' + j])).join('')}<button class="add" data-add="${e.id}|${j}" aria-label="Ajouter un service à ${S.esc(e.nom)}">+</button></div></li>`; }).join('')}</ul>`;
  }

  function editer(c) {
    const neuf = !c.id, e = db().get('salaries', c.salarie_id) || {};
    const sh = S.ouvrir(`<h2 id="sheet-t">${neuf ? 'Nouveau service' : 'Service'} · ${S.esc(e.nom || '')}</h2>
      <p class="lead">${S.dLong(c.jour)}${c.propose_par_ia ? ' · <span class="v-ia">proposé par l’assistant</span>' : ''}</p>
      <div class="pre">${PRESETS.map(p => `<button type="button" data-p="${p.join('|')}">${p[0]} ${p[1]}–${p[2]}</button>`).join('')}</div>
      <form id="fC"><div class="g2">${S.champ('Salarié', 'salarie_id', c.salarie_id, { select: emps().map(x => [x.id, x.nom]) })}${S.champ('Jour', 'jour', c.jour, { type: 'date' })}</div>
      <div class="g2">${S.champ('Début', 'debut', c.debut, { type: 'time' })}${S.champ('Fin', 'fin', c.fin, { type: 'time' })}</div>
      <div class="g2">${S.champ('Pause (min)', 'pause_min', c.pause_min, { type: 'number' })}${S.champ('Heure de la pause', 'pause_heure', c.pause_heure || '', { type: 'time' })}</div>
      <div class="g2">${S.champ('Arrivée réelle', 'reel_debut', c.reel_debut || '', { type: 'time' })}${S.champ('Départ réel', 'reel_fin', c.reel_fin || '', { type: 'time' })}</div>
      ${S.champ('Note', 'note', c.note || '')}
      <div class="acts">${neuf ? '<button type="button" class="btn" data-fermer>Annuler</button>' : '<button type="button" class="btn warn" id="cDel">Supprimer</button>'}<div class="g"><button class="btn main">Enregistrer</button></div></div></form>`);
    sh.querySelector('.pre').onclick = ev => { const b = ev.target.closest('[data-p]'); if (!b) return; const [, d, f, p, ph] = b.dataset.p.split('|'); Object.entries({ debut: d, fin: f, pause_min: p, pause_heure: ph }).forEach(([k, v]) => sh.querySelector(`[name=${k}]`).value = v); };
    sh.querySelector('#fC').onsubmit = ev => { ev.preventDefault(); const v = S.lireForm(sh); ['reel_debut', 'reel_fin', 'pause_heure'].forEach(k => v[k] = v[k] || null); v.pause_min = +v.pause_min || 0; if (neuf) db().add('creneaux', v); else db().upd('creneaux', c.id, v); S.fermer(); S.toast('Service enregistré'); S.rendre(); };
    const del = sh.querySelector('#cDel'); if (del) del.onclick = () => { db().del('creneaux', c.id); S.fermer(); S.toast('Service supprimé'); S.rendre(); };
  }

  function proposer(w) {
    const st = db().reglage('semaine_type', []), cs = crx(w, S.addD(w, 6));
    if (cs.some(c => !c.propose_par_ia)) { S.toast('La semaine a déjà des services : l’assistant ne remplace rien'); return; }
    cs.forEach(c => db().del('creneaux', c.id));
    let n = 0;
    st.forEach(x => { const j = S.addD(w, x.jour_semaine); if (absDe(x.salarie_id, j) || !db().get('salaries', x.salarie_id)) return; db().add('creneaux', { salarie_id: x.salarie_id, jour: j, debut: x.debut, fin: x.fin, pause_min: x.pause_min, pause_heure: x.pause_heure, propose_par_ia: true }); n++; });
    S.toast(n + ' services proposés'); S.rendre();
  }
  function validerProposition(w) {
    crx(w, S.addD(w, 6)).filter(c => c.propose_par_ia).forEach(c => db().upd('creneaux', c.id, { propose_par_ia: false }));
    db().all('a_valider', x => x.module === 'planning' && x.statut === 'en_attente' && x.charge && x.charge.semaine === w).forEach(x => db().upd('a_valider', x.id, { statut: 'valide', valide_le: new Date().toISOString() }));
    S.toast('Planning validé'); S.rendre();
  }
  async function publier(w) {
    const al = alertes(w).list.length;
    if (al && !(await S.confirmer('Envoyer malgré les alertes ?', `${al} alerte${al > 1 ? 's' : ''} HCR sur cette semaine. Vous pouvez envoyer quand même, l’équipe verra le planning tel quel.`, 'Envoyer'))) return;
    const s = db().all('semaines', { semaine: w })[0], now = new Date().toISOString();
    if (s) db().upd('semaines', s.id, { publie_le: now }); else db().add('semaines', { semaine: w, publie_le: now });
    S.toast('Planning envoyé à l’équipe (envoi simulé tant que les notifications ne sont pas branchées)'); S.rendre();
  }
  S.validateurs.planning = x => { if (x.charge && x.charge.semaine) { const st = S.etatMod.planning; st.semaine = x.charge.semaine; st.vue = 'planning'; proposer(x.charge.semaine); S.aller('planning'); } return true; };

  // ---------- Pointage (tablette) : code salarié. Ni biométrie, ni géolocalisation. ----------
  function vuePointage(el) {
    const auj = S.today(), E = emps();
    const etatDe = e => { const p = db().all('pointages', x => x.salarie_id === e.id && x.horodatage.slice(0, 10) === auj).sort((a, b) => (a.horodatage || '').localeCompare(b.horodatage || '')); return p.length ? p[p.length - 1].sens : null; };
    const tick = () => { const n = new Date(); const b = S.$('#horloge'); if (b) b.textContent = S.pad(n.getHours()) + ':' + S.pad(n.getMinutes()); };
    el.innerHTML = `<div class="clock"><b id="horloge"></b><span>${S.dLong(auj)}</span></div>
      <div class="bgrid">${E.map(e => { const s = etatDe(e), c = db().all('creneaux', x => x.salarie_id === e.id && x.jour === auj && !x.propose_par_ia)[0]; return `<button style="--c:${e.couleur}" class="${s === 'arrivee' || s === 'pause_fin' ? 'in' : ''}" data-e="${e.id}"><b>${S.esc(e.nom)}</b><small>${s === 'arrivee' || s === 'pause_fin' ? 'En service' : s === 'pause_debut' ? 'En pause' : s === 'depart' ? 'Parti' : c ? 'Prévu ' + c.debut + '–' + c.fin : 'Pas de service prévu'}</small></button>`; }).join('')}</div>
      <p class="ex">${S.icon('lock')} Pointage par code personnel à 4 chiffres. Aucune donnée biométrique ni géolocalisation n’est collectée. Le code se choisit dans Équipe › fiche du salarié.</p>`;
    tick(); clearInterval(vuePointage.t); vuePointage.t = setInterval(tick, 15000);
    S.$$('[data-e]', el).forEach(b => b.onclick = () => clavier(db().get('salaries', b.dataset.e), etatDe(db().get('salaries', b.dataset.e))));
  }
  function clavier(e, etat) {
    let code = '';
    const sh = S.ouvrir(`<h2 id="sheet-t">${S.esc(e.nom)}</h2><p class="lead">${e.code_pointage_hash ? 'Tapez votre code' : 'Aucun code défini : le manager valide ce pointage.'}</p>
      ${e.code_pointage_hash ? `<div class="dots" id="dots">${'<i></i>'.repeat(4)}</div><div class="pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-n="${n}">${n}</button>`).join('')}<button class="sm" data-n="x">Effacer</button><button data-n="0">0</button><button class="sm" data-fermer>Annuler</button></div>` : `<div class="acts"><button class="btn" data-fermer>Annuler</button><div class="g"><button class="btn main" id="mgr">Valider (manager)</button></div></div>`}`);
    const go = methode => {
      const now = new Date(), hhmm = S.pad(now.getHours()) + ':' + S.pad(now.getMinutes()), auj = S.today();
      const sens = !etat || etat === 'depart' ? 'arrivee' : etat === 'pause_debut' ? 'pause_fin' : 'depart';
      db().add('pointages', { salarie_id: e.id, sens, methode, horodatage: now.toISOString() });
      let c = db().all('creneaux', x => x.salarie_id === e.id && x.jour === auj && !x.propose_par_ia).sort((a, b) => Math.abs(S.tm(a.debut) - S.tm(hhmm)) - Math.abs(S.tm(b.debut) - S.tm(hhmm)))[0];
      if (!c && sens === 'arrivee') c = db().add('creneaux', { salarie_id: e.id, jour: auj, debut: hhmm, fin: S.pad((now.getHours() + 4) % 24) + ':' + S.pad(now.getMinutes()), pause_min: 0, imprevu: true, note: 'Non prévu' });
      if (c) db().upd('creneaux', c.id, sens === 'arrivee' ? { reel_debut: hhmm } : sens === 'depart' ? { reel_fin: hhmm } : {});
      S.fermer(); S.toast((sens === 'arrivee' ? 'Bonjour ' : sens === 'depart' ? 'Bonne soirée ' : 'Retour de pause, ') + e.nom.split(' ')[0] + ' · ' + hhmm); S.rendre();
    };
    const m = sh.querySelector('#mgr'); if (m) m.onclick = () => go('manager');
    const pad = sh.querySelector('.pad');
    if (pad) pad.onclick = async ev => {
      const b = ev.target.closest('[data-n]'); if (!b) return;
      if (b.dataset.n === 'x') code = code.slice(0, -1); else if (code.length < 4) code += b.dataset.n;
      S.$$('#dots i', sh).forEach((i, k) => i.classList.toggle('on', k < code.length));
      if (code.length === 4) { if (await hashCode(code) === e.code_pointage_hash) go('code'); else { const d = sh.querySelector('#dots'); d.classList.add('shake'); setTimeout(() => d.classList.remove('shake'), 350); code = ''; S.$$('#dots i', sh).forEach(i => i.classList.remove('on')); S.toast('Code incorrect'); } }
    };
  }

  // ---------- Demandes ----------
  function vueDemandes(el) {
    const L = db().all('demandes').sort((a, b) => (a.statut === 'en_attente' ? -1 : 1) - (b.statut === 'en_attente' ? -1 : 1) || (b.du || '').localeCompare(a.du || ''));
    el.innerHTML = `<div class="tools"><h2 class="sec" style="margin:0">Congés et absences</h2><button class="btn main" id="dN">${S.icon('plus')}Nouvelle demande</button></div>
      <ul class="list">${L.length ? L.map(x => { const e = db().get('salaries', x.salarie_id) || {}; return `<li data-id="${x.id}"><div><span class="t">${S.esc(e.nom)} · ${S.esc(x.type)}</span><small>du ${S.dd(x.du)}${x.au && x.au !== x.du ? ' au ' + S.dd(x.au) : ''}${x.commentaire ? ' · ' + S.esc(x.commentaire) : ''}</small></div>
        <div class="b">${x.statut === 'en_attente' ? `<button class="btn" data-r>Refuser</button><button class="btn main" data-a>Accepter</button>` : `<span class="tag ${x.statut === 'refusee' ? 'warn' : ''}">${x.statut === 'acceptee' ? 'Acceptée' : 'Refusée'}</span>`}</div></li>`; }).join('') : S.vide('Aucune demande.')}</ul>
      <p class="ex">${S.icon('lock')} Justificatifs d’absence : pas de diagnostic médical, seulement l’arrêt ou l’attestation ; consultables par le gérant seul.</p>`;
    S.$$('[data-a]', el).forEach(b => b.onclick = () => { db().upd('demandes', b.closest('li').dataset.id, { statut: 'acceptee' }); S.toast('Demande acceptée'); S.rendre(); });
    S.$$('[data-r]', el).forEach(b => b.onclick = () => { db().upd('demandes', b.closest('li').dataset.id, { statut: 'refusee' }); S.toast('Demande refusée'); S.rendre(); });
    S.$('#dN').onclick = () => { const sh = S.ouvrir(`<h2 id="sheet-t">Nouvelle demande</h2><form id="fD">${S.champ('Salarié', 'salarie_id', '', { select: emps().map(x => [x.id, x.nom]) })}${S.champ('Type', 'type', DTYPES[0], { select: DTYPES })}<div class="g2">${S.champ('Du', 'du', S.today(), { type: 'date' })}${S.champ('Au', 'au', S.today(), { type: 'date' })}</div>${S.champ('Commentaire', 'commentaire', '')}<div class="acts"><button type="button" class="btn" data-fermer>Annuler</button><div class="g"><button class="btn main">Enregistrer</button></div></div></form>`); sh.querySelector('#fD').onsubmit = ev => { ev.preventDefault(); db().add('demandes', Object.assign(S.lireForm(sh), { statut: 'en_attente' })); S.fermer(); S.rendre(); }; };
  }

  // ---------- Heures ----------
  function vueHeures(el, st) {
    const w = st.semaine, cs = crx(w, S.addD(w, 6)).filter(c => !c.propose_par_ia);
    el.innerHTML = `<h2 class="sec">Heures de la semaine du ${S.dd(w)}</h2><div class="scroll"><table class="rec"><thead><tr><th>Salarié</th><th>Contrat</th><th>Prévues</th><th>Réalisées</th><th>Écart</th><th>Coût chargé</th></tr></thead><tbody>
      ${emps().map(e => { const m = cs.filter(c => c.salarie_id === e.id), p = m.reduce((a, c) => a + S.dur(c.debut, c.fin, c.pause_min), 0), r = m.filter(c => c.reel_debut && c.reel_fin).reduce((a, c) => a + S.dur(c.reel_debut, c.reel_fin, c.pause_min), 0); return `<tr><td>${S.esc(e.nom)}</td><td>${e.contrat_heures}h</td><td>${S.hf(p)}</td><td>${r ? S.hf(r) : '—'}</td><td class="${p - e.contrat_heures > 0 ? 'over' : ''}">${S.hf(p - e.contrat_heures)}</td><td>${S.eur(m.reduce((a, c) => a + C().coutCreneau(c), 0))}</td></tr>`; }).join('')}
      </tbody></table></div><p class="ex">Les variables de paie du mois partent au cabinet avec l’envoi mensuel (Compta).</p>`;
  }

  // ---------- Équipe ----------
  function vueEquipe(el) {
    el.innerHTML = `<div class="tools"><h2 class="sec" style="margin:0">Équipe</h2><div class="g"><button class="btn" id="eP">${S.icon('photo')}Contrat par photo</button><button class="btn main" id="eN">${S.icon('plus')}Nouveau salarié</button></div></div>
      <ul class="list">${db().all('salaries').sort((a, b) => pi(a.poste) - pi(b.poste)).map(e => `<li data-id="${e.id}" style="${e.actif === false ? 'opacity:.55' : ''}"><div class="who" style="--c:${e.couleur}"><span class="dot"></span><div><b>${S.esc(e.nom)}</b><small>${S.esc(e.poste)} · ${e.contrat_heures}h · ${S.eur2(e.taux_horaire)}/h${e.exemple ? ' · exemple' : ''}${e.code_pointage_hash ? '' : ' · pas de code de pointage'}</small></div></div><div class="b"><button class="btn" data-m>Modifier</button></div></li>`).join('')}</ul>`;
    S.$$('[data-m]', el).forEach(b => b.onclick = () => fiche(db().get('salaries', b.closest('li').dataset.id)));
    S.$('#eN').onclick = () => fiche({ nom: '', poste: 'Salle', couleur: S.COLS[db().all('salaries').length % 10], contrat_heures: 35, taux_horaire: 12.5, actif: true });
    S.$('#eP').onclick = () => S.ia.prendre('contrat');
  }
  function fiche(e, ia = {}) {
    const neuf = !e.id, f = k => ia[k] !== undefined;
    const sh = S.ouvrir(`<h2 id="sheet-t">${neuf ? 'Nouveau salarié' : S.esc(e.nom)}</h2>${S.ia.avertissementExemple(ia._r)}
      <form id="fE">${S.champ('Nom', 'nom', e.nom, { req: true, ia: f('nom') })}<div class="g2">${S.champ('Poste', 'poste', e.poste, { select: POSTES, ia: f('poste') })}${S.champ('Type de contrat', 'type_contrat', e.type_contrat || 'CDI', { select: ['CDI', 'CDD', 'Extra', 'Apprentissage'], ia: f('type_contrat') })}</div>
      <div class="g3">${S.champ('Heures / semaine', 'contrat_heures', e.contrat_heures, { type: 'number', ia: f('contrat_heures') })}${S.champ('Taux horaire brut', 'taux_horaire', e.taux_horaire, { type: 'number', step: '0.01', ia: f('taux_horaire') })}${S.champ('Entrée le', 'entree_le', e.entree_le || '', { type: 'date', ia: f('entree_le') })}</div>
      <label>Couleur</label><div class="sw">${S.COLS.map(c => `<button type="button" style="--c:${c}" data-col="${c}" aria-label="Couleur ${c}" aria-pressed="${c === e.couleur}"></button>`).join('')}</div>
      <div class="g2">${S.champ('Nouveau code de pointage (4 chiffres)', 'code', '', { type: 'password', inputmode: 'numeric', ph: e.code_pointage_hash ? 'défini · laisser vide' : 'non défini' })}<div><label>Situation</label><label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" name="mineur"${e.mineur ? ' checked' : ''}> Mineur</label><label style="display:flex;gap:8px;align-items:center;color:var(--ink)"><input type="checkbox" name="actif"${e.actif !== false ? ' checked' : ''}> Actif</label></div></div>
      <div class="acts"><button type="button" class="btn" data-fermer>Annuler</button><div class="g"><button class="btn main">Enregistrer</button></div></div></form>`);
    let col = e.couleur;
    sh.querySelector('.sw').onclick = ev => { const b = ev.target.closest('[data-col]'); if (!b) return; col = b.dataset.col; S.$$('[data-col]', sh).forEach(x => x.setAttribute('aria-pressed', x === b)); };
    sh.querySelector('#fE').onsubmit = async ev => {
      ev.preventDefault(); const v = S.lireForm(sh), code = v.code; delete v.code; v.couleur = col; v.entree_le = v.entree_le || null;
      if (code) { if (!/^\d{4}$/.test(code)) { S.toast('Le code fait 4 chiffres'); return; } v.code_pointage_hash = await hashCode(code); }
      if (neuf) db().add('salaries', v); else db().upd('salaries', e.id, v);
      S.fermer(); S.toast('Fiche enregistrée'); S.rendre();
    };
  }
  S.ia.formulaires.contrat = r => { S.aller('planning', { vue: 'equipe' }); fiche({ nom: '', couleur: S.COLS[db().all('salaries').length % 10], actif: true, ...r }, Object.assign({ _r: r }, r)); };

  S.module({
    id: 'planning', etat: { vue: 'planning', semaine: S.monday(S.today()), jour: S.today() },
    sous: 'Plannings, pointage, congés et heures de l’équipe',
    rendre(el, st) {
      const att = db().all('demandes', { statut: 'en_attente' }).length;
      el.innerHTML = `<div class="tools">${S.seg('vue', [['planning', 'Planning'], ['pointage', 'Pointage'], ['demandes', 'Demandes' + (att ? ' (' + att + ')' : '')], ['heures', 'Heures'], ['equipe', 'Équipe']], st.vue)}${st.vue === 'planning' && innerWidth < 700 ? S.seg('mode', [['jour', 'Jour'], ['semaine', 'Semaine']], st.mode || 'jour') : ''}</div><div id="pv"></div>`;
      ({ planning: vuePlanning, pointage: vuePointage, demandes: vueDemandes, heures: vueHeures, equipe: vueEquipe })[st.vue](S.$('#pv'), st);
    },
  });
})();
