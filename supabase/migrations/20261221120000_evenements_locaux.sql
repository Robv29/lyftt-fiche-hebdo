/*
 * Les événements locaux du calendrier éditorial.
 *
 * Les dix-neuf événements nationaux se calculent : Pâques sort d'un algorithme,
 * la fête des mères est le dernier dimanche de mai. Un marché de Noël à
 * Montauban ne se calcule pas — il faut que quelqu'un sache la date. C'est ce
 * que cette table garde : une liste tenue à la main, relue chaque mois, que la
 * veille croise ensuite avec la ville de chaque dossier.
 *
 * Une ligne par édition, pas par événement récurrent : la brocante de mai 2027
 * n'est pas celle de mai 2026, et personne ne peut promettre sa date un an à
 * l'avance.
 */

create table if not exists public.editorial_local_events (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  /* La ville telle qu'on l'écrit, pour l'afficher. */
  city text not null,
  /* La même, normalisée, pour la comparer : « Saint-Étienne » et « saint etienne ». */
  city_key text not null,
  event_date date not null,
  /* « c'est l'occasion de … » : toujours un verbe à l'infinitif. */
  angle text not null,
  /*
   * Typologies concernées, vide = tous les dossiers de la ville.
   *
   * Un marché de Noël parle aux commerces et aux restaurants, pas au garage.
   * Prévenir tout le monde pour chaque brocante, c'est apprendre à l'équipe à
   * ne plus lire les alertes.
   */
  types text[] not null default '{}',
  /* Date annoncée mais pas encore confirmée : « autour du 7 juin ». */
  approximate boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),

  constraint editorial_local_events_label_check
    check (char_length(btrim(label)) between 3 and 90),
  constraint editorial_local_events_city_check
    check (char_length(btrim(city)) between 2 and 60),
  constraint editorial_local_events_angle_check
    check (char_length(btrim(angle)) between 3 and 160),
  constraint editorial_local_events_city_key_check
    check (city_key = btrim(lower(city_key)) and char_length(city_key) >= 2),
  /* La même fête, la même ville, le même jour : une seule ligne. */
  constraint editorial_local_events_unique unique (city_key, event_date, label)
);

create index if not exists editorial_local_events_date_idx
  on public.editorial_local_events (event_date);

alter table public.editorial_local_events enable row level security;

/* Tout le monde en interne la lit : elle alimente l'écran d'accueil. */
create policy editorial_local_events_select on public.editorial_local_events
  for select using (
    current_role_is(array['super_admin', 'production_manager', 'community_manager']::app_role[])
  );

/* Seuls ceux qui pilotent la production l'écrivent. */
create policy editorial_local_events_insert on public.editorial_local_events
  for insert with check (
    current_role_is(array['super_admin', 'production_manager']::app_role[])
  );

create policy editorial_local_events_update on public.editorial_local_events
  for update using (
    current_role_is(array['super_admin', 'production_manager']::app_role[])
  ) with check (
    current_role_is(array['super_admin', 'production_manager']::app_role[])
  );

create policy editorial_local_events_delete on public.editorial_local_events
  for delete using (
    current_role_is(array['super_admin', 'production_manager']::app_role[])
  );
