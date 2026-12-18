-- Le point mensuel d'un client : proposé, réservé, honoré, annulé.
--
-- L'agence propose chaque mois un rendez-vous de suivi avec Théo, par e-mail,
-- avec un lien de réservation. Jusqu'ici l'affaire s'arrêtait là : le clic
-- partait chez l'agenda et rien ne revenait. Personne ne pouvait dire quels
-- clients avaient pris leur point, ni lesquels étaient muets depuis trois mois
-- — qui est précisément le signal qu'un dossier s'en va.
--
-- Une ligne par client et par mois. La période est le premier jour du mois :
-- deux réservations le même mois ne font pas deux points, et c'est cette clé
-- qui rend la tâche d'envoi et le webhook idempotents tous les deux.

create table client_monthly_points (
  client_id uuid not null references clients(id) on delete cascade,
  -- Premier jour du mois concerné. La contrainte l'exige : une période au 15
  -- ferait deux lignes pour le même mois, et le compteur de silence mentirait.
  period date not null,
  state text not null default 'propose'
    check (state in ('propose', 'reserve', 'honore', 'annule')),
  -- Le créneau réservé, quand il y en a un.
  scheduled_for timestamptz,
  booked_at timestamptz,
  -- L'identifiant de la réservation chez l'agenda : un même webhook rejoué ne
  -- doit pas produire deux histoires.
  booking_uid text,
  source text not null default 'manuel' check (source in ('agenda', 'manuel')),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (client_id, period),
  constraint client_monthly_points_period_is_month_start check (extract(day from period) = 1),
  constraint client_monthly_points_note_len check (note is null or char_length(note) <= 500)
);

comment on table client_monthly_points is
  'Point mensuel de suivi par client et par mois : proposé le 5, réservé par le client, honoré ou annulé.';

create index client_monthly_points_period_idx on client_monthly_points (period desc);

alter table client_monthly_points enable row level security;

-- Lecture : l'encadrement et ceux qui suivent le client. Le commercial voit le
-- portefeuille en lecture, et un point mensuel n'est pas un montant.
create policy client_monthly_points_select on client_monthly_points
  for select to authenticated
  using (can_access_client(client_id) or is_commercial());

-- Écriture : l'encadrement seul. C'est Théo qui tient ces rendez-vous, et le
-- webhook de l'agenda passe par la clé de service, hors RLS.
create policy client_monthly_points_write on client_monthly_points
  for all to authenticated
  using (is_staff_lead())
  with check (is_staff_lead());

create trigger client_monthly_points_set_updated_at
  before update on client_monthly_points
  for each row execute function set_updated_at();

revoke all on table client_monthly_points from anon;
revoke truncate on table client_monthly_points from authenticated;
