-- ---------------------------------------------------------------------
-- Le menu du client, atteignable depuis la fiche de transmission.
--
-- Demande de Robin : « met aussi le lien vers le menu du client si ça vient
-- de la pipe formation sur la fiche de la transmission client. »
--
-- La fiche porte déjà le menu en texte (`fiche_mission`), recopié par le CRM
-- au moment de la signature. Ce texte est figé : si le client retouche son
-- menu, ou si l'on veut voir la page telle qu'il l'a remplie, il faut
-- rouvrir le CRM. Le lien évite cet aller-retour.
--
-- Deux colonnes, et pas une de plus :
--
--   * `menu_url` — l'adresse publique du menu composé. Elle porte un jeton
--     par dossier, que seul le CRM connaît : la fiche ne peut pas la
--     reconstituer à partir de `crm_prospect_id`, le CRM doit l'envoyer.
--
--   * `origine` — de quelle branche vient le dossier. « formation » pour un
--     dossier passé par la formation financée, « direct » pour la branche
--     devis, qui reste interne. Le lien ne s'affiche que pour la première :
--     c'est ce qui a été demandé, et un dossier direct n'a pas de menu
--     composé par le client à montrer.
--
-- Les deux restent nullables sans valeur par défaut : les fiches déjà
-- transmises n'ont ni l'une ni l'autre, et leur inventer une origine serait
-- affirmer ce qu'on ignore. L'écran traite l'absence comme une absence.
-- ---------------------------------------------------------------------

alter table client_transmissions
  add column if not exists menu_url text,
  add column if not exists origine  text;

alter table client_transmissions
  drop constraint if exists client_transmissions_origine_connue;

alter table client_transmissions
  add constraint client_transmissions_origine_connue
    check (origine is null or origine in ('formation', 'direct'));

-- Une adresse qui n'est pas en https n'est pas un lien qu'on affiche : un
-- `javascript:` recopié dans un href s'exécuterait dans la session de qui
-- relit la fiche. La route vérifie déjà, la base le redit — c'est la
-- dernière barrière, et c'est celle qui survit à une erreur de code.
alter table client_transmissions
  drop constraint if exists client_transmissions_menu_url_https;

alter table client_transmissions
  add constraint client_transmissions_menu_url_https
    check (menu_url is null or menu_url like 'https://%');

comment on column client_transmissions.menu_url is
  'Adresse publique du menu composé par le client, envoyée par le CRM (jeton par dossier).';
comment on column client_transmissions.origine is
  'Branche d''origine : formation (financée) ou direct (branche devis).';
