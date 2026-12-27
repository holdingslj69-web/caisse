// Envoie au client le lien qui ouvre sa carte des Fidèles sur son téléphone (fonction serveur « fideles-compte »).
import { CONFIG } from './config.js';
export async function envoyerLien(email, etab) {
  try {
    const r = await fetch(CONFIG.supabaseUrl + '/functions/v1/fideles-compte', { method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: CONFIG.supabaseKey, 'x-etab': etab || CONFIG.fidelesDefaut }, body: JSON.stringify({ email }) });
    return r.ok && !!(await r.json()).ok;
  } catch { return false; }
}
