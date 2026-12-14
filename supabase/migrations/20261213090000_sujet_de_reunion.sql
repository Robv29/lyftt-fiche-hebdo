-- =============================================================================
-- LYFTT — Le sujet de la semaine, écrit pendant la réunion
--
-- CE QUE CETTE TABLE CORRIGE
--
-- L'étape 2 de la réunion demandait le sujet de la semaine préparée, et
-- l'écrivait dans `weekly_sheets.topic` — le même champ que le planning. Mais
-- quand la fiche de cette semaine-là n'existe pas encore, il n'y a aucune
-- ligne où écrire : l'écran renvoyait vers le planning, et le sujet dicté à
-- 9 h 05 était perdu. Ce n'est pas un cas rare — sur la semaine préparée du
-- prochain lundi, AUCUNE fiche n'existe : c'était 100 % des clients de
-- l'étape 2. Le champ « sujet » a d'ailleurs cessé d'être rempli (20/20 en
-- S44, 0/9 en S51), ce que le propriétaire résume par « sinon c'est trop
-- compliqué ».
--
-- La réunion garde donc sa propre consigne, et une seule règle dit laquelle
-- fait foi : `meetingTopicState` (src/lib/domain/weekly-meeting.ts).
--
--   1. La FICHE fait foi dès qu'elle existe : c'est elle que la production lit
--      avant de produire. Écrire à l'écran écrit alors sur la fiche, par
--      l'action que le planning utilise déjà (`setSheetTopic`).
--   2. Tant qu'elle n'existe pas, la RÉUNION fait foi, et son texte est
--      reporté dans `weekly_sheets.topic` à la création de la fiche
--      (`createSheet`).
--   3. Fiche refusée ou périmée : plus rien ne s'écrit — même frontière que
--      l'édition du contenu.
--
-- Il n'y a donc jamais deux consignes concurrentes pour la même semaine : il y
-- a une consigne, et un endroit où elle attend que la fiche naisse.
--
-- CE QUI N'EST PAS ICI
--
--   • Aucun montant, aucune mesure. La table ne garde qu'un texte dicté.
--   • Aucune colonne « semaine » : la semaine se déduit de la réunion — la
--     fiche de N+1 se décide à la réunion de N (`subjectWeek`, et son inverse
--     `meetingWeekPreparing`). Une semaine recopiée ici aurait pu désigner une
--     autre que celle de l'onglet.
-- =============================================================================

create table weekly_meeting_topics (
  meeting_id uuid not null references weekly_meetings(id) on delete cascade,
  client_id  uuid not null references clients(id) on delete cascade,
  -- Le même plafond que `weekly_sheets.topic`, tenu aux trois étages : champ,
  -- schéma de l'action serveur, et ici. Le texte part tel quel sur la fiche.
  topic      text check (topic is null or length(topic) <= 300),
  updated_by uuid references profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  -- Un sujet par client et par réunion : c'est ce qui rend la saisie rejouable
  -- sans précaution, et ce qui empêche deux consignes pour la même semaine.
  primary key (meeting_id, client_id)
);

comment on table weekly_meeting_topics is
  'Sujet de la semaine dicté en réunion, pour les clients dont la fiche n''existe pas encore. Reporté dans weekly_sheets.topic à la création de la fiche ; la fiche fait foi dès qu''elle existe. Aucun montant.';

comment on column weekly_meeting_topics.topic is
  'Consigne que la production lira. Vide ou nulle : rien n''a été dicté pour ce client cette semaine-là.';

create trigger weekly_meeting_topics_set_updated_at
  before update on weekly_meeting_topics
  for each row execute function set_updated_at();

alter table weekly_meeting_topics enable row level security;

-- TRUNCATE échappe à la RLS : il se retire comme partout ailleurs.
revoke all on weekly_meeting_topics from anon;
/*
 * `delete` reste permis : un sujet dicté sur le mauvais dossier se retire
 * pendant la réunion. La table n'est pas une trace — c'est une consigne en
 * attente —, et un sujet effacé n'a rien à laisser derrière lui.
 */
revoke truncate, trigger, references on weekly_meeting_topics from authenticated;

/*
 * Même périmètre que les verdicts de la réunion, à la lettre : les trois rôles
 * qui produisent, et le dossier dans le périmètre de celui qui écrit. Un
 * community manager dicte donc un sujet sur ses dossiers, et n'en lit pas
 * d'autres — exactement ce que l'étape 2 lui montre. Le commercial n'est dans
 * aucune politique : il ne produit rien et l'onglet lui est fermé.
 */
create policy weekly_meeting_topics_all on weekly_meeting_topics
  for all to authenticated
  using (
    current_role_is(array['super_admin', 'production_manager', 'community_manager']::app_role[])
    and can_access_client(client_id)
  )
  with check (
    current_role_is(array['super_admin', 'production_manager', 'community_manager']::app_role[])
    and can_access_client(client_id)
  );
