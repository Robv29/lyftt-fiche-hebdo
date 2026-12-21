/*
 * « Pas ce client, pas cette fois. »
 *
 * L'écran propose un message par client concerné, et garde la trace de ceux
 * qui ont été copiés. Mais il manquait l'autre réponse, la plus fréquente :
 * celle qu'on donne en lisant la ligne — ce client ferme en août, celui-là
 * déteste Halloween, cet autre vient de recevoir trois messages cette semaine.
 *
 * Sans elle, la ligne restait « à proposer » indéfiniment : on relisait chaque
 * semaine la même décision déjà prise. Une liste qui redemande ce qu'on lui a
 * déjà répondu est une liste qu'on cesse de lire.
 *
 * Une ligne de cette table dit donc maintenant l'une des deux choses : le
 * message a été copié, ou il a été écarté. Jamais rien.
 */

alter table client_event_proposals
  alter column copied_at drop not null,
  add column if not exists dismissed_at timestamptz,
  add column if not exists dismissed_by uuid references profiles(id) on delete set null;

alter table client_event_proposals
  drop constraint if exists client_event_proposals_etat;

alter table client_event_proposals
  add constraint client_event_proposals_etat
  check (copied_at is not null or dismissed_at is not null);

comment on column client_event_proposals.dismissed_at is
  'Message écarté pour ce client : décision prise, à ne plus reproposer pour cette édition.';
