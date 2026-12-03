-- Réveil planifié, exécuté PAR Supabase lui-même (pg_cron + pg_net, inclus dans l'offre gratuite).
--
-- Deux problèmes réglés d'un coup :
-- 1. L'API sur Render (offre gratuite) s'endort après 15 min sans visite. GitHub Actions devait la
--    réveiller toutes les 14 min, mais ses tâches planifiées ne sont pas garanties : elles partent
--    souvent en retard, et le moindre trou de plus de 15 min laisse l'API s'endormir.
--    Ici, la base appelle l'API toutes les 10 min, de 8 h à 22 h (heure de Paris en hiver).
-- 2. Supabase met en pause un projet gratuit sans activité de base pendant 7 jours : ces tâches
--    tournent DANS la base, ce qui compte comme activité.
--
-- L'appel vise l'adresse publique « / » de l'API : aucun calcul, jamais d'appel à Claude, aucune donnée.
-- Rejouable sans erreur (Supabase → SQL Editor → Run). Pas une migration : les tests locaux n'ont pas pg_cron.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

select cron.unschedule(jobid) from cron.job where jobname = 'reveil-api';

select cron.schedule(
  'reveil-api',
  '*/10 7-20 * * *',  -- en UTC : de 8 h à 21 h 50 à Paris en hiver (9 h à 22 h 50 en été)
  $$
    select net.http_get(
      url := 'https://philo-metier-api.onrender.com/',
      headers := '{"User-Agent": "philo-metier-reveil"}'::jsonb,
      timeout_milliseconds := 60000
    );
  $$
);
