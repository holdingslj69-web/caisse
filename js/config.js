// Paramètres de la caisse. Même projet Supabase que Schedule : l'équipe et ses codes sont partagés.
export const CONFIG = {
  logiciel: 'Caisse du Bistrot',
  version: '16.43',   // racine majeure 16 = mécanismes fiscaux de caisse_v27.sql (signature ECDSA hors base, n° de caisse dans l'empreinte) ; 16.x = évolutions sans effet sur l'inaltérabilité, la sécurisation, la conservation et l'archivage
  supabaseUrl: 'https://hgxpvmviywaudtrhosdl.supabase.co',
  // Clé publique : faite pour être dans le navigateur, la sécurité est assurée par les règles de la base.
  supabaseKey: 'sb_publishable_sA5e3dexYC4CpD461MWGPQ_NGA6YTee',
  // Lecture des photos de Brigade : Worker Cloudflare (gratuit, voir worker/brigade-ia.js) ; null = fonction Supabase brigade-ia
  iaUrl: 'https://brigade-ia.holding-slj-69.workers.dev',
  // Appli Les Fidèles du Bistrot : page où le client crée sa carte (QR affiché par la caisse)
  fideliteSite: 'https://fideles-du-seze.pages.dev/',
  // Fonctions serveur de l'appli fidélité (page points.html : points d'un ticket par QR code)
  fideliteFonctions: 'https://aypsqrhjmobxduqogqvh.supabase.co/functions/v1/',
  // Relais des sondes Wi-Fi de l'appli Hygiène (Worker Cloudflare worker/sondes.js) ; null = pas encore installé
  sondesUrl: null,
  scheduleUrl: location.origin + '/schedule/',   // même site que la caisse (Cloudflare, ou GitHub en secours)
};
