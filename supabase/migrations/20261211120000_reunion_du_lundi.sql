-- =============================================================================
-- LYFTT — La réunion de production du lundi 9 h
--
-- Une ligne par semaine ISO, remplie par une seule personne pour le groupe :
-- Théo anime, l'équipe parle, la réunion s'écrit une fois. Il n'y a donc
-- volontairement AUCUNE table par personne ici — c'est une décision du
-- propriétaire, pas un raccourci d'implémentation.
--
-- Trois étapes, et la troisième est une couture : « la semaine passée », « les
-- sujets de la semaine », « les shootings de la semaine ». La dernière n'est
-- aujourd'hui qu'une liste en lecture ; les briefs de shooting et leur PDF
-- viendront s'y poser au lot suivant, sans qu'aucune de ces tables n'ait à
-- changer de forme — la règle de clôture consulte déjà une seule fonction
-- (`shootingsBlockingClosure`, weekly-meeting.ts) faite pour être remplie là.
--
-- CE QUI N'EST PAS ICI, ET POURQUOI
--
--   • Les sujets. Écrire un sujet dans la réunion écrit `weekly_sheets.topic`,
--     le même champ que le planning édite (`setSheetTopic`). Une colonne
--     « sujet » sur la réunion aurait donné deux consignes à la production
--     pour la même semaine, et c'est la seconde qu'elle n'aurait pas lue.
--   • Les mesures de la semaine passée. Aucune n'est stockée : elles se
--     recalculent par les modules qui les possèdent déjà — l'historique client
--     pour ce qui a accroché, les publications en retard pour les cases non
--     cochées, l'heure limite du vendredi pour « fiche partie à temps ». La
--     réunion ne garde que ce qu'elle produit : un verdict, une phrase, une
--     action, une note d'équipe.
--   • Aucun montant, nulle part. La table des shootings n'est pas touchée et
--     aucune colonne de prix n'est lue par cette fonctionnalité.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. La réunion de la semaine
-- -----------------------------------------------------------------------------
create table weekly_meetings (
  id                 uuid primary key default gen_random_uuid(),
  iso_year           smallint not null,
  iso_week           smallint not null check (iso_week between 1 and 53),
  -- Lundi civil, heure de Paris : c'est le jour de la réunion. Lu dans la base
  -- de fuseaux et jamais calculé à la main — le lundi à 0 h 30 à Paris, il est
  -- encore dimanche en UTC.
  week_start         date not null,
  /*
   * « À remplir » tant que personne n'y a touché, « en cours » dès la première
   * saisie, « clôturée » quand l'animateur a tranché. Seule la clôture éteint
   * l'alerte : une réunion commencée et abandonnée à 9 h 10 est exactement le
   * cas que l'escalade de 14 h doit rattraper.
   */
  status             text not null default 'a_remplir'
                       check (status in ('a_remplir', 'en_cours', 'cloturee')),
  created_by         uuid references profiles(id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  -- Qui a clôturé, et quand. Les absents doivent pouvoir le demander à la
  -- ligne, pas à la mémoire de quelqu'un.
  closed_by          uuid references profiles(id) on delete set null,
  closed_at          timestamptz,
  -- Le compte rendu parti à l'équipe : destinataires servis, identifiant de
  -- l'envoi, instant. Même trace que les autres envois de l'application.
  minutes_recipients text[] not null default '{}',
  minutes_resend_id  text,
  minutes_sent_at    timestamptz,
  /*
   * Une réunion clôturée porte toujours son instant de clôture. La contrainte
   * est en base et non dans le code : « clôturer enregistre qui et quand » est
   * une promesse faite au propriétaire, elle ne doit pas dépendre d'un chemin
   * d'écriture qui aurait oublié une colonne.
   */
  constraint weekly_meetings_closed_stamp
    check (status <> 'cloturee' or closed_at is not null),
  -- Une seule réunion par semaine ISO : c'est elle qui rend la création
  -- idempotente, qu'elle vienne de l'onglet ou de la tâche planifiée.
  unique (iso_year, iso_week)
);

comment on table weekly_meetings is
  'Réunion de production du lundi 9 h : une ligne par semaine ISO, remplie par l''animateur pour le groupe. Aucun montant.';

comment on column weekly_meetings.week_start is
  'Lundi civil parisien de la semaine. La réunion passe en revue la semaine précédente et prépare les sujets de la suivante.';

-- L'historique se lit du plus récent au plus ancien ; la clé d'unicité couvre
-- déjà la recherche par semaine.
create index weekly_meetings_week_idx on weekly_meetings (week_start desc);

create trigger weekly_meetings_set_updated_at
  before update on weekly_meetings
  for each row execute function set_updated_at();

alter table weekly_meetings enable row level security;

-- TRUNCATE échappe à la RLS : il se retire comme partout ailleurs.
revoke all on weekly_meetings from anon;
/*
 * Une réunion ne se supprime pas : c'est une trace. L'insertion et la mise à
 * jour restent, parce que la ligne naît à l'ouverture de l'onglet et se remplit
 * sous la session de l'animateur — aucun client à privilèges n'est nécessaire,
 * la table ne porte ni montant ni donnée hors périmètre.
 */
revoke delete, truncate, trigger, references on weekly_meetings from authenticated;

/*
 * Les trois rôles qui produisent, et eux seuls — la même liste que
 * EDITORIAL_ROLES côté application. Le commercial n'y est dans aucune
 * politique : il ne produit rien, sa navigation ne propose que la carte et les
 * fiches clients, et `denyCommercial()` le renvoie ailleurs. Il est donc hors
 * de portée par construction, et pas seulement par politesse de l'interface.
 *
 * La table est à l'échelle de l'agence : pas de client_id, donc rien que
 * `can_access_client` puisse borner. Le partage est au niveau de la ligne — et
 * il n'y a rien à borner dedans : ni montant, ni nom de client.
 */
create policy weekly_meetings_select on weekly_meetings
  for select to authenticated
  using (current_role_is(array['super_admin', 'production_manager', 'community_manager']::app_role[]));

create policy weekly_meetings_insert on weekly_meetings
  for insert to authenticated
  with check (
    current_role_is(array['super_admin', 'production_manager', 'community_manager']::app_role[])
    and is_active_profile()
  );

create policy weekly_meetings_update on weekly_meetings
  for update to authenticated
  using (current_role_is(array['super_admin', 'production_manager', 'community_manager']::app_role[]))
  with check (current_role_is(array['super_admin', 'production_manager', 'community_manager']::app_role[]));

-- -----------------------------------------------------------------------------
-- 2. Étape 1 — le verdict posé sur un client
--
-- Les faits sont préremplis par l'application, et ne sont pas stockés. Ce que
-- la réunion produit, en revanche, ne se déduit d'aucune donnée : un verdict,
-- et au plus une phrase. C'est la seule chose que cette table garde.
-- -----------------------------------------------------------------------------
create table weekly_meeting_client_reviews (
  id         uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references weekly_meetings(id) on delete cascade,
  client_id  uuid not null references clients(id) on delete cascade,
  verdict    text not null check (verdict in ('ca_roule', 'a_surveiller', 'probleme')),
  -- Une phrase, pas un compte rendu : le plafond est tenu aux trois étages —
  -- champ du formulaire, schéma de l'action serveur, et ici.
  note       text check (note is null or length(note) <= 500),
  updated_by uuid references profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  -- Un verdict par client et par réunion : c'est ce qui rend la saisie
  -- rejouable sans précaution, et ce qui empêche deux verdicts contradictoires.
  unique (meeting_id, client_id)
);

comment on table weekly_meeting_client_reviews is
  'Verdict de la réunion sur un client — ça roule, à surveiller, problème — et au plus une phrase. Les chiffres de la semaine ne sont pas stockés : ils se recalculent.';

create index weekly_meeting_client_reviews_meeting_idx
  on weekly_meeting_client_reviews (meeting_id);

create trigger weekly_meeting_client_reviews_set_updated_at
  before update on weekly_meeting_client_reviews
  for each row execute function set_updated_at();

alter table weekly_meeting_client_reviews enable row level security;

revoke all on weekly_meeting_client_reviews from anon;
revoke truncate, trigger, references on weekly_meeting_client_reviews from authenticated;

/*
 * Le verdict porte un client : `can_access_client` le borne, comme partout.
 * Un community manager ne pose donc de verdict que sur ses dossiers, et n'en
 * lit pas d'autres — ce qui est exactement le périmètre que l'étape 1 lui
 * montre. L'encadrement voit tout, par la même fonction.
 *
 * `delete` reste permis : un verdict posé sur le mauvais dossier doit pouvoir
 * être retiré pendant la réunion, et la clôture, elle, exige un verdict par
 * client passé en revue.
 */
create policy weekly_meeting_client_reviews_all on weekly_meeting_client_reviews
  for all to authenticated
  using (
    current_role_is(array['super_admin', 'production_manager', 'community_manager']::app_role[])
    and can_access_client(client_id)
  )
  with check (
    current_role_is(array['super_admin', 'production_manager', 'community_manager']::app_role[])
    and can_access_client(client_id)
  );

-- -----------------------------------------------------------------------------
-- 3. Étape 1 — la section encadrement
--
-- Une ligne par membre actif de l'équipe, avec une note libre : charge,
-- retards, ce qui a bloqué. C'est la moitié de la revue que le propriétaire a
-- demandée — « client par client ET du côté équipe/management ».
--
-- La note est écrite PAR l'animateur AU SUJET DE quelqu'un : ce n'est pas un
-- formulaire par personne, et la ligne n'appartient pas à la personne qu'elle
-- nomme. Elle n'est donc pas lisible « par soi-même » mais par les trois rôles
-- qui tiennent la réunion.
-- -----------------------------------------------------------------------------
create table weekly_meeting_team_notes (
  meeting_id uuid not null references weekly_meetings(id) on delete cascade,
  profile_id uuid not null references profiles(id) on delete cascade,
  note       text check (note is null or length(note) <= 1000),
  updated_by uuid references profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (meeting_id, profile_id)
);

comment on table weekly_meeting_team_notes is
  'Note de la réunion sur un membre de l''équipe : charge, retards, ce qui a bloqué. Écrite par l''animateur pour le groupe.';

create trigger weekly_meeting_team_notes_set_updated_at
  before update on weekly_meeting_team_notes
  for each row execute function set_updated_at();

alter table weekly_meeting_team_notes enable row level security;

revoke all on weekly_meeting_team_notes from anon;
revoke truncate, trigger, references on weekly_meeting_team_notes from authenticated;

create policy weekly_meeting_team_notes_all on weekly_meeting_team_notes
  for all to authenticated
  using (current_role_is(array['super_admin', 'production_manager', 'community_manager']::app_role[]))
  with check (current_role_is(array['super_admin', 'production_manager', 'community_manager']::app_role[]));

-- -----------------------------------------------------------------------------
-- 4. Les actions — la boucle du rituel
--
-- Un problème constaté un lundi est rouvert le lundi suivant avec son
-- responsable, ou il n'a jamais existé. L'action est donc rattachée à la
-- réunion qui l'a décidée (`meeting_id`) : c'est ce rattachement, et non une
-- fenêtre de dates, qui permet au lundi suivant d'ouvrir sur les actions de la
-- semaine passée et de les pointer.
--
-- Le responsable est un PROFIL, jamais un nom libre : une action confiée à un
-- texte ne se retrouve pas, et ne survit pas à une homonymie.
-- -----------------------------------------------------------------------------
create table weekly_meeting_actions (
  id         uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references weekly_meetings(id) on delete cascade,
  -- Dossier concerné, quand l'action naît d'un verdict « problème ». Nul pour
  -- une action d'organisation interne.
  client_id  uuid references clients(id) on delete cascade,
  title      text not null check (length(btrim(title)) between 1 and 300),
  owner_id   uuid references profiles(id) on delete set null,
  due_on     date,
  status     text not null default 'a_faire' check (status in ('a_faire', 'faite')),
  done_by    uuid references profiles(id) on delete set null,
  done_at    timestamptz,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Une action faite porte toujours son instant : même argument que la clôture.
  constraint weekly_meeting_actions_done_stamp
    check (status <> 'faite' or done_at is not null)
);

comment on table weekly_meeting_actions is
  'Action décidée en réunion : un titre, un responsable, une échéance. Rattachée à la réunion qui l''a décidée, pour être pointée à la suivante.';

create index weekly_meeting_actions_meeting_idx on weekly_meeting_actions (meeting_id);

-- Ce qui reste ouvert : la réunion suivante et le compte rendu ne lisent que ça.
create index weekly_meeting_actions_ouvertes_idx
  on weekly_meeting_actions (due_on)
  where status = 'a_faire';

create trigger weekly_meeting_actions_set_updated_at
  before update on weekly_meeting_actions
  for each row execute function set_updated_at();

alter table weekly_meeting_actions enable row level security;

revoke all on weekly_meeting_actions from anon;
revoke truncate, trigger, references on weekly_meeting_actions from authenticated;

/*
 * Même périmètre que les verdicts : les trois rôles, et le dossier dans le
 * périmètre de celui qui écrit quand l'action en porte un. Une action
 * d'organisation (`client_id is null`) reste ouverte aux trois rôles.
 *
 * `delete` est permis : une action mal saisie se retire pendant la réunion.
 * Une action faite, elle, se pointe — elle ne s'efface pas.
 */
create policy weekly_meeting_actions_all on weekly_meeting_actions
  for all to authenticated
  using (
    current_role_is(array['super_admin', 'production_manager', 'community_manager']::app_role[])
    and (client_id is null or can_access_client(client_id))
  )
  with check (
    current_role_is(array['super_admin', 'production_manager', 'community_manager']::app_role[])
    and (client_id is null or can_access_client(client_id))
  );

-- -----------------------------------------------------------------------------
-- 5. L'escalade du lundi 14 h — la trace qui garantit un seul e-mail
--
-- Une ligne par lundi, posée AVANT l'envoi. C'est l'unicité qui garantit UN
-- seul message : la tâche est planifiée à deux heures UTC pour couvrir l'heure
-- d'été (12 h et 13 h UTC valent 14 h à Paris, été puis hiver), et un rejeu ou
-- un appel à la main ne doit pas faire sonner deux fois le téléphone des
-- dirigeants. `sent_at` vide signifie « réservé, issue inconnue » : on ne
-- réessaie pas, mieux vaut une alerte manquée qu'un doublon.
--
-- Même motif, à la lettre, que `weekly_sheet_send_alerts`.
-- -----------------------------------------------------------------------------
create table weekly_meeting_escalations (
  id           uuid primary key default gen_random_uuid(),
  -- Lundi civil, heure de Paris. Clé d'unicité : une escalade par lundi.
  alert_date   date not null,
  meeting_id   uuid references weekly_meetings(id) on delete set null,
  week_start   date not null,
  -- Ce que l'ordre du jour annonçait : nombre de clients à passer en revue,
  -- de shootings, d'actions reportées. Pour relire une escalade sans rejouer
  -- un calcul sur des données qui ont bougé depuis.
  summary      jsonb not null default '{}'::jsonb,
  recipients   text[] not null default '{}',
  resend_id    text,
  sent_at      timestamptz,
  created_at   timestamptz not null default now(),
  unique (alert_date)
);

comment on table weekly_meeting_escalations is
  'Escalade du lundi 14 h quand la réunion n''est pas clôturée : une ligne par lundi. Écrite par la tâche planifiée seule.';

alter table weekly_meeting_escalations enable row level security;

-- Écriture réservée à la tâche planifiée (clé service). TRUNCATE échappe à la RLS.
revoke all on weekly_meeting_escalations from anon;
revoke insert, update, delete, truncate, trigger, references on weekly_meeting_escalations from authenticated;

-- La table est à l'échelle de l'agence : la lecture revient à l'encadrement,
-- ce qui tient le commercial à l'écart par construction.
create policy weekly_meeting_escalations_select on weekly_meeting_escalations
  for select to authenticated
  using (is_staff_lead());
