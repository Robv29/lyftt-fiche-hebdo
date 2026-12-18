-- Veille du calendrier éditorial : trace des envois, pour ne pas doubler.
--
-- La tâche part le 1er et le 16. Une seconde exécution — un rejeu de la
-- plateforme, un appel à la main pour vérifier — ne doit pas envoyer deux fois
-- le même récapitulatif à l'équipe. Comme pour l'alerte des fiches non
-- envoyées, l'unicité en base est la garantie, pas l'horloge.

create table editorial_watch_runs (
  run_date date primary key,
  events_count integer not null default 0,
  waiting_count integer not null default 0,
  recipients text[] not null default '{}',
  sent_at timestamptz,
  created_at timestamptz not null default now()
);

comment on table editorial_watch_runs is
  'Veille du calendrier éditorial envoyée à l''équipe : une ligne par exécution, le 1er et le 16.';

alter table editorial_watch_runs enable row level security;

-- Aucune politique de lecture : cette table ne sert qu'à la tâche planifiée,
-- qui passe par la clé de service et échappe à la RLS. Rien à montrer dans
-- l'app, donc rien à ouvrir.
revoke all on table editorial_watch_runs from anon, authenticated;
