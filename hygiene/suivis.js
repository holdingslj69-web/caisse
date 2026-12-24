// Suivi des nuisibles et attestations de formation (base : supabase/hygiene_v5.sql)
import { sb, traduire, esc, toast, modale } from '../js/outils.js';
import { champFichier, deposer, retirer, ouvrir } from './fichiers.js';
const dateFr = d => d ? new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—';
const auj = () => new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris' }).format(new Date());
export const PASSAGES = { passage: 'Passage du prestataire', controle: 'Contrôle fait par l\'équipe', traces: 'Traces vues' };
const ESPECES = ['Souris, rats', 'Blattes', 'Mouches, moucherons', 'Mites alimentaires', 'Autre'];
export const DIPLOMES = { formation: 'Formation hygiène 14 h', diplome: 'Diplôme qui en dispense', experience: 'Expérience (3 ans et plus)', interne: 'Formation faite sur place' };
export const prochainPassage = D => D.nuisibles.filter(n => n.type === 'passage').sort((a, b) => b.fait_le.localeCompare(a.fait_le))[0]?.prochain_le || null;
export const passageEnRetard = D => { const p = prochainPassage(D); return !!p && p < auj(); };
export const attestationOk = D => D.formations.some(f => f.type !== 'interne' && f.fichier);
const absente = titre => `<h2>${titre}</h2><p class="muted">Cette partie arrive : la mise à jour de la base (hygiene_v5.sql) n'est pas encore installée.</p>`;
const voir = el => el.querySelectorAll('[data-voir]').forEach(b => b.onclick = () => ouvrir(b.dataset.voir).catch(x => toast(x.message, 'err')));

export function vueNuisibles(el, { D, moi, recharger }) {
  if (!D.v5) { el.innerHTML = absente('Nuisibles'); return; }
  const p = prochainPassage(D), dernier = D.nuisibles.find(n => n.type === 'passage'), pres = [...new Set(D.nuisibles.map(n => n.prestataire).filter(Boolean))];
  el.innerHTML = `<div class="titre-ligne"><h2>Nuisibles</h2></div>
    <div class="chiffres deux-ch"><div class="${dernier ? 'ok' : 'a-faire'}"><small>Dernier passage</small><b>${dernier ? dateFr(dernier.fait_le) : 'Aucun'}</b></div><div class="${passageEnRetard(D) ? 'alerte' : p ? 'ok' : 'a-faire'}"><small>Prochain passage</small><b>${p ? dateFr(p) : 'À prévoir'}</b></div></div>
    <div class="actions gauche"><button class="btn primary" data-n="passage">Noter un passage</button><button class="btn danger" data-n="traces">J'ai vu des traces</button><button class="btn" data-n="controle">Contrôle : rien à signaler</button></div>
    <h3>Suivi</h3><div class="liste">${D.nuisibles.map(n => `<div class="element ${n.type === 'traces' ? 'ko' : ''}"><div><b>${PASSAGES[n.type]}${n.prestataire ? ' · ' + esc(n.prestataire) : ''}</b><small>${dateFr(n.fait_le)}${n.especes ? ' · ' + esc(n.especes) : ''}${n.constat ? ' · ' + esc(n.constat) : ''}${n.action ? ' · fait : ' + esc(n.action) : ''}${n.produits ? ' · produits : ' + esc(n.produits) : ''}${n.prochain_le ? ' · prochain le ' + dateFr(n.prochain_le) : ''} · ${esc(n.par_nom || '')}</small></div>${n.fichier ? `<button class="btn petit" data-voir="${esc(n.fichier)}">Rapport</button>` : ''}</div>`).join('') || '<p class="vide">Rien pour l\'instant. Note le premier passage, avec une photo du rapport.</p>'}</div>
    <p class="small muted">Le jour d'un contrôle, on te demande le contrat, le plan des appâts et les rapports de passage. Une trace vue ouvre une non-conformité : elle se referme quand tu notes ce qui a été fait.</p>`;
  voir(el);
  el.querySelectorAll('[data-n]').forEach(b => b.onclick = () => { const t = b.dataset.n, passage = t === 'passage';
    const m = modale(`<form><h2>${PASSAGES[t]}</h2><label>Date<input name="d" type="date" max="${auj()}" value="${auj()}" required></label>
      ${passage ? `<label>Prestataire<input name="pr" maxlength="120" required list="pres" value="${esc(pres[0] || D.pms?.contenu?.nuis_presta || '')}"></label><datalist id="pres">${pres.map(x => `<option value="${esc(x)}">`).join('')}</datalist>` : ''}
      ${t === 'controle' ? '' : `<p class="et-l">${passage ? 'Contre quoi ?' : 'Qu\'as-tu vu ?'}</p><div class="puces">${ESPECES.map(x => `<button type="button" class="puce" data-e="${x}">${x}</button>`).join('')}</div>`}
      <label>${passage ? 'Résultat du passage' : t === 'traces' ? 'Où, et quoi exactement' : 'Ce qui a été regardé'}<textarea name="c" rows="2" maxlength="1000" ${t === 'traces' ? 'required' : ''} placeholder="${passage ? 'Ex. : appâts non touchés, RAS' : t === 'traces' ? 'Ex. : crottes sous l\'évier de la plonge' : 'Ex. : pièges, réserve, local poubelles'}"></textarea></label>
      ${t === 'traces' ? '<label>Déjà fait (facultatif)<textarea name="a" rows="2" maxlength="1000" placeholder="Ex. : zone nettoyée, produits jetés, prestataire appelé"></textarea></label>' : ''}
      ${passage ? `<label>Produits utilisés (facultatif)<input name="po" maxlength="300"></label><label>Prochain passage<input name="px" type="date" min="${auj()}"></label>` : ''}
      ${champFichier('f', passage ? 'Rapport de passage (photo ou PDF)' : 'Photo (facultatif)')}
      <p class="erreur" role="alert"></p><div class="actions"><button type="button" class="btn" data-fermer>Annuler</button><button class="btn primary">Enregistrer</button></div></form>`), f = m.querySelector('form'), esp = new Set();
    m.querySelectorAll('[data-e]').forEach(x => x.onclick = () => { esp.has(x.dataset.e) ? esp.delete(x.dataset.e) : esp.add(x.dataset.e); x.classList.toggle('actif'); });
    f.onsubmit = async e => { e.preventDefault(); const ok = f.querySelector('.primary'); ok.disabled = true; try { const fichier = await deposer(moi.etablissement, 'registre', f.f.files[0]); const { error } = await sb.from('hyg_nuisibles').insert({ type: t, fait_le: f.d.value, especes: [...esp].join(', '), prestataire: f.pr?.value.trim() || '', constat: f.c.value.trim(), action: f.a?.value.trim() || '', produits: f.po?.value.trim() || '', prochain_le: f.px?.value || null, fichier }); if (error) throw new Error(traduire(error.message)); m.fermer(); toast(t === 'traces' ? 'Noté : une non-conformité est ouverte' : 'Noté'); await recharger(); } catch (x) { ok.disabled = false; f.querySelector('.erreur').textContent = x.message; } };
  });
}

export function vueFormations(el, { D, moi, recharger }) {
  if (!D.v5) { el.innerHTML = absente('Attestations'); return; }
  if (!moi.regler) { el.innerHTML = '<h2>Attestations</h2><p class="muted">Les attestations sont gardées par le gérant et les responsables.</p>'; return; }
  el.innerHTML = `<div class="titre-ligne"><h2>Attestations de formation</h2><button class="btn primary" data-plus>＋ Ajouter</button></div>
    ${attestationOk(D) ? '<div class="bandeau-ok">Au moins une personne formée ou dispensée : c\'est ce que la loi demande.</div>' : '<div class="bandeau-alerte doux"><b>Il manque une attestation, avec son justificatif</b><p>Un restaurant doit compter au moins une personne formée 14 heures à l\'hygiène, ou dispensée par un diplôme ou au moins 3 ans d\'expérience comme gérant ou exploitant dans l\'alimentaire. Pour l\'expérience, joins un extrait Kbis ou des contrats.</p></div>'}
    <div class="liste">${D.formations.map(f => { const v = f.a_refaire_le && f.a_refaire_le < auj(); return `<div class="element ${v ? 'ko' : ''}"><div><b>${esc(f.personne)}</b><small>${DIPLOMES[f.type]}${f.intitule ? ' · ' + esc(f.intitule) : ''}${f.organisme ? ' · ' + esc(f.organisme) : ''}${f.obtenu_le ? ' · le ' + dateFr(f.obtenu_le) : ''}${f.a_refaire_le ? (v ? ' · à refaire depuis le ' : ' · à refaire le ') + dateFr(f.a_refaire_le) : ''}${f.fichier ? '' : ' · sans justificatif'}</small></div><span class="et-deux">${f.fichier ? `<button class="btn petit" data-voir="${esc(f.fichier)}">Voir</button>` : ''}<button class="btn petit" data-ed="${f.id}">Modifier</button></span></div>`; }).join('') || '<p class="vide">Aucune attestation.</p>'}</div>
    <p class="small muted">Visible du gérant et des responsables seulement. Quand quelqu'un part, retire son attestation si tu n'en as plus besoin.</p>`;
  voir(el); el.querySelector('[data-plus]').onclick = () => fiche(null); el.querySelectorAll('[data-ed]').forEach(b => b.onclick = () => fiche(D.formations.find(f => f.id === b.dataset.ed)));
  function fiche(x) {
    const m = modale(`<form><h2>${x ? 'Modifier' : 'Ajouter une attestation'}</h2><label>Prénom et nom<input name="p" maxlength="120" required list="gens" value="${esc(x?.personne || '')}"></label><datalist id="gens">${D.equipe.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
      <label>Type<select name="t">${Object.entries(DIPLOMES).map(([k, v]) => `<option value="${k}" ${x?.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label><label>Précision (facultatif)<input name="i" maxlength="200" value="${esc(x?.intitule || '')}" placeholder="Ex. : CAP cuisine, gérant de restaurant 2010-2026"></label>
      <div class="deux"><label>Organisme<input name="o" maxlength="160" value="${esc(x?.organisme || '')}"></label><label>Date<input name="d" type="date" max="${auj()}" value="${x?.obtenu_le || ''}"></label></div><label>À refaire le (facultatif)<input name="r" type="date" value="${x?.a_refaire_le || ''}"></label>
      ${champFichier('f', x?.fichier ? 'Remplacer le justificatif' : 'Justificatif (photo ou PDF)')}<p class="erreur" role="alert"></p>
      <div class="actions">${x ? '<button type="button" class="btn danger" data-suppr>Supprimer</button>' : ''}<button type="button" class="btn" data-fermer>Annuler</button><button class="btn primary">Enregistrer</button></div></form>`), f = m.querySelector('form'), err = f.querySelector('.erreur');
    f.onsubmit = async e => { e.preventDefault(); const ok = f.querySelector('.primary'); ok.disabled = true; try { const neuf = await deposer(moi.etablissement, 'personnel', f.f.files[0]), v = { personne: f.p.value.trim(), type: f.t.value, intitule: f.i.value.trim(), organisme: f.o.value.trim(), obtenu_le: f.d.value || null, a_refaire_le: f.r.value || null, fichier: neuf || x?.fichier || null }; const { error } = x ? await sb.from('hyg_formations').update(v).eq('id', x.id) : await sb.from('hyg_formations').insert(v); if (error) { await retirer(neuf); throw new Error(traduire(error.message)); } if (neuf && x?.fichier) await retirer(x.fichier); m.fermer(); toast('Enregistré'); await recharger(); } catch (z) { ok.disabled = false; err.textContent = z.message; } };
    m.querySelector('[data-suppr]')?.addEventListener('click', async e => { const b = e.target; if (b.dataset.ok !== '1') { b.dataset.ok = '1'; b.textContent = 'Confirmer la suppression'; return; } const { error } = await sb.from('hyg_formations').delete().eq('id', x.id); if (error) return void (err.textContent = traduire(error.message)); await retirer(x.fichier); m.fermer(); toast('Supprimée'); await recharger(); });
  }
}
