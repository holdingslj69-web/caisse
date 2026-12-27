-- Lecture seule, à lancer dans l'ANCIEN projet « fideles-du-seze ». Contient des données personnelles : ne jamais enregistrer le résultat dans un fichier.
select json_build_object(
  'reglages', (select to_json(r) from public.reglages r where id = 1),
  'statuts', (select coalesce(json_agg(t order by seuil), '[]') from public.statuts t), 'cadeaux', (select coalesce(json_agg(t), '[]') from public.cadeaux t),
  'clients', (select coalesce(json_agg(t), '[]') from public.clients t), 'mouvements_points', (select coalesce(json_agg(t), '[]') from public.mouvements_points t),
  'abonnements', (select coalesce(json_agg(t), '[]') from public.abonnements t), 'cafes_abonnement', (select coalesce(json_agg(t), '[]') from public.cafes_abonnement t),
  'changements_statut', (select coalesce(json_agg(t), '[]') from public.changements_statut t), 'annonces', (select coalesce(json_agg(t), '[]') from public.annonces t),
  'pre_inscriptions', (select coalesce(json_agg(t), '[]') from public.pre_inscriptions t), 'bons_ticket', (select coalesce(json_agg(t), '[]') from public.bons_ticket t))::text as export;
