/*
 * Une décision prise une fois tient, quoi qu'il y ait déjà sur la ligne.
 *
 * Jusqu'ici, écarter un client passait par un `insert ... on conflict do
 * nothing` : la trace s'inscrivait **si et seulement si** la ligne n'existait
 * pas encore. Pour un client déjà copié, le clic ne faisait rien — et ne disait
 * rien non plus, l'action répondait « enregistré ». Même chose pour « remettre
 * dans la liste », qui ne supprimait que les lignes jamais copiées.
 *
 * Il manquait le droit de corriger une ligne. On l'ouvre, sous la même
 * condition que l'insertion : l'équipe qui suit le client, jamais le
 * commercial, qui lit la liste sans y décider.
 */

-- Sans ça, une ligne insérée pour écarter un client se verrait datée comme une
-- copie : `copied_at` prendrait `now()` par défaut, et la décision « ne pas
-- envoyer » s'afficherait « proposé le 31 décembre ».
alter table client_event_proposals
  alter column copied_at drop default;

grant update on table client_event_proposals to authenticated;

drop policy if exists client_event_proposals_update on client_event_proposals;

create policy client_event_proposals_update on client_event_proposals
  for update to authenticated
  using (can_access_client(client_id) and not is_commercial())
  with check (can_access_client(client_id) and not is_commercial());
