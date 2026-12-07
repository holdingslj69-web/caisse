// Brigade hors de Claude : l'appli a été conçue comme artefact et demande ses services par window.claude.use(nom).
// Ce petit script (classique, chargé avant l'appli) répond à ces demandes ; connexion.js les branche sur Supabase
// une fois le gérant connecté. En attendant, les demandes patientent.
(function () {
  let brancher;
  const pret = new Promise(r => { brancher = r; });
  window.__brigadeBrancher = rt => brancher(rt);
  window.claude = { use: nom => pret.then(rt => rt.use(nom)) };
})();
