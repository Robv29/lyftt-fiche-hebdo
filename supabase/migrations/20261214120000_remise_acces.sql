-- Le rythme des remises d'accès.
--
-- Le formulaire « mot de passe oublié » est public : sans trace du dernier
-- envoi, n'importe qui connaissant l'adresse d'un membre peut en faire un
-- robinet à courrier dans sa boîte. Cette table ne sert qu'à ça.
--
-- Elle ne porte pas l'adresse : la demande est rattachée au profil déjà
-- résolu, donc aucune adresse n'est recopiée ici. Une demande pour une adresse
-- inconnue n'écrit rien — il n'y a rien eu à espacer, puisque rien n'est parti.

create table password_reset_requests (
  profile_id   uuid primary key references profiles(id) on delete cascade,
  requested_at timestamptz not null default now(),
  sent_count   integer not null default 1 check (sent_count > 0)
);

comment on table password_reset_requests is
  'Dernier envoi de remise d''accès par profil, pour espacer les envois. Écrite uniquement par la clé de service : aucune politique, donc invisible à tout rôle connecté.';

alter table password_reset_requests enable row level security;

-- Aucune politique n'est créée : avec la RLS active, cela ferme la table à
-- tout rôle connecté. Seule la clé de service y écrit, depuis l'action
-- serveur, et personne ne peut lire qui a demandé une remise d'accès.
revoke all on password_reset_requests from anon, authenticated;
