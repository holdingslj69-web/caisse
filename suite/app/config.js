// Configuration publique de l'appli. AUCUNE clé secrète ici (ce fichier est servi au navigateur).
// Laisser vide = pilote local : copie des données du Bistrot, enregistrée dans ce navigateur.
// Pour brancher un projet Supabase DE TEST (région UE) : URL du projet + clé « anon » (publique).
// Ne jamais y mettre l'URL du projet de production tant que les migrations n'y ont pas été relues et appliquées.
window.SUITE_CONFIG = {
  supabaseUrl: '',
  supabaseAnonKey: '',
  stripePublishableKey: '',   // pk_test_… uniquement (mode test)
};
