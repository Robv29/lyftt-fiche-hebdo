-- Propositions d'événement envoyées aux clients.
--
-- L'accueil annonce un mois à l'avance les rendez-vous du calendrier
-- commercial — Saint-Valentin, fête des mères, Black Friday — et propose, pour
-- chaque client concerné, un message à copier. Avec onze restaurants au
-- portefeuille, savoir à qui on a déjà écrit n'est pas un confort : sans cette
-- trace, on écrit deux fois au même et jamais à l'autre.
--
-- La trace se pose au moment où le message est copié. Ce n'est pas une preuve
-- d'envoi — personne ne peut savoir si le message est vraiment parti — et la
-- colonne le dit.

create table client_event_proposals (
  client_id uuid not null references clients(id) on delete cascade,
  -- Identifiant de l'événement dans le calendrier du code (« saint-valentin »).
  event_id text not null,
  -- La date de l'édition concernée : le même événement revient chaque année.
  event_date date not null,
  copied_at timestamptz not null default now(),
  copied_by uuid references profiles(id) on delete set null,
  primary key (client_id, event_id, event_date),
  constraint client_event_proposals_event_id_len check (char_length(event_id) between 1 and 60)
);

comment on table client_event_proposals is
  'Message d''événement copié pour un client : trace de ce qui a été proposé, pas preuve d''envoi.';

create index client_event_proposals_event_idx on client_event_proposals (event_date desc, event_id);

alter table client_event_proposals enable row level security;

-- Toute l'équipe qui suit le client : c'est elle qui écrit aux clients.
create policy client_event_proposals_select on client_event_proposals
  for select to authenticated
  using (can_access_client(client_id) or is_commercial());

create policy client_event_proposals_insert on client_event_proposals
  for insert to authenticated
  with check (can_access_client(client_id) and not is_commercial());

-- Retirer une trace posée par erreur reste possible, à ceux qui l'ont posée.
create policy client_event_proposals_delete on client_event_proposals
  for delete to authenticated
  using (can_access_client(client_id) and not is_commercial());

revoke all on table client_event_proposals from anon;
revoke update, truncate on table client_event_proposals from authenticated;
