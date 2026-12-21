/*
 * Un événement daté peut ne pas être local.
 *
 * Le Tournoi des Six Nations se joue au Stade de France : il concerne autant le
 * bar de Montauban que celui de Castres. Ses dates, pourtant, ne se calculent
 * pas plus qu'une brocante — elles sont annoncées un an avant, et changent
 * chaque année. Il n'a donc sa place ni dans le calendrier national du code,
 * qui ne contient que du calculable, ni dans une liste par ville.
 *
 * La ville devient facultative : sans elle, l'événement vaut partout, filtré
 * par typologie. C'est ce qui permet d'écrire « France–Galles, samedi 6 février,
 * 17 h 40 » une fois, pour les onze bars et restaurants du portefeuille.
 */

alter table public.editorial_local_events
  alter column city drop not null,
  alter column city_key drop not null;

alter table public.editorial_local_events
  drop constraint if exists editorial_local_events_city_check,
  drop constraint if exists editorial_local_events_city_key_check,
  drop constraint if exists editorial_local_events_unique;

alter table public.editorial_local_events
  add constraint editorial_local_events_city_check
    check (city is null or char_length(btrim(city)) between 2 and 60),
  add constraint editorial_local_events_city_key_check
    check (city_key is null or (city_key = btrim(lower(city_key)) and char_length(city_key) >= 2)),
  /* La ville et sa clé vont ensemble : l'une sans l'autre rendrait le croisement muet. */
  add constraint editorial_local_events_city_paire
    check ((city is null) = (city_key is null));

/* L'unicité doit aussi tenir pour les événements sans ville : NULL ne s'égale pas lui-même. */
create unique index if not exists editorial_local_events_unique_idx
  on public.editorial_local_events (coalesce(city_key, ''), event_date, label);
