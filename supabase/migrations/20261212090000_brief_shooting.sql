-- =============================================================================
-- LYFTT — Le brief d'un shooting
--
-- Le propriétaire a dicté le problème : « on a un onglet shooting où on peut
-- créer plein d'informations, mais personne ne les rentre jamais. Là il
-- faudrait qu'on oblige à ce que ces informations-là soient rentrées pour tous
-- les shootings qui arrivent dans la semaine. »
--
-- Cette table est donc la **feuille de route d'un tournage** : où, à quelle
-- heure, comment on entre, qui est sur place et à quel numéro, ce qui contraint,
-- combien de photos et de vidéos doivent sortir, pour quand, et les thèmes —
-- des plans à ramener pour un lieu qui raconte, un thème écrit avec son hook
-- pour chaque vidéo sinon.
--
-- POURQUOI UNE TABLE, ET PAS DES COLONNES SUR `shootings`
--
-- `shootings` est la fiche d'après-tournage : durée réelle, assets livrés, date
-- de livraison, annulation. Elle répond à « qu'est-ce qui s'est passé ? ».
-- Le brief répond à « qu'est-ce qu'on va tourner, et comment ? », il se remplit
-- avant, il se tire en PDF, et il bloque la clôture de la réunion du lundi.
-- Quinze colonnes de plus sur `shootings` auraient mélangé les deux moments, et
-- surtout : une fiche de shooting existe pour tout tournage passé, un brief
-- n'existe que pour un tournage préparé. Leur absence ne dit pas la même chose.
--
-- Comme `shootings`, le brief est greffé sur la ligne de budget, une pour une :
-- `client_budget_lines.performed_on` EST la date du shooting, et elle n'est pas
-- recopiée ici. Supprimer la ligne emporte le brief, ce qui est correct — sans
-- date, il n'y a pas de tournage à briefer.
--
-- AUCUN MONTANT, NULLE PART. Le brief ne porte ni prix, ni forfait, ni budget,
-- et le PDF du cadreur n'a donc aucun champ d'où en tirer un. La seule table de
-- prix (`client_budget_lines`) n'est touchée que par sa clé.
-- =============================================================================

create table shooting_briefs (
  id               uuid primary key default gen_random_uuid(),
  -- Le shooting, c'est la ligne de budget : un brief par tournage.
  budget_line_id   uuid not null unique references client_budget_lines(id) on delete cascade,
  /*
   * Redondant avec la ligne, et indispensable pour la même raison que sur
   * `shootings` : la RLS et les requêtes filtrent par client sans joindre le
   * budget, table réservée à la direction. Sans cette colonne, `can_access_client`
   * n'aurait rien à borner ici.
   */
  client_id        uuid not null references clients(id) on delete cascade,
  /*
   * La famille du brief : « lieu & récit » (on couvre un lieu qui raconte déjà)
   * ou « thème & hook » (rien ne se trouve sur place, chaque vidéo s'écrit).
   * Elle est proposée par la typologie du client, et rangée ici parce qu'elle
   * est modifiable au cas par cas : un restaurant qui lance une prise de parole
   * de son chef relève du second chemin, et c'est l'équipe qui le sait.
   */
  family           text not null default 'theme_hook'
                     check (family in ('lieu_recit', 'theme_hook')),

  -- Sur place. L'heure d'arrivée n'est pas l'heure du rendez-vous client : le
  -- cadreur arrive avant, et c'est cette heure-là qu'il lit sur son PDF.
  arrival_time     time,
  address          text check (address is null or length(address) <= 400),
  -- Parking, étage, code, interphone : comment on entre, écrit pour quelqu'un
  -- qui n'y est jamais allé.
  access_notes     text check (access_notes is null or length(access_notes) <= 600),
  contact_name     text check (contact_name is null or length(contact_name) <= 120),
  -- Texte, et pas un format contraint : un numéro de portable, un fixe, une
  -- note (« demander Karim au bar ») — l'important est de pouvoir appeler.
  contact_phone    text check (contact_phone is null or length(contact_phone) <= 40),

  -- Horaires de service, zones interdites, bruit, personnes à ne pas filmer.
  -- Ce champ bloque la complétude : cela ne se découvre pas sur place.
  constraints      text check (constraints is null or length(constraints) <= 1500),
  -- Ce que le client ne veut pas voir sortir. Ne bloque pas : souvent vide
  -- pour de bonnes raisons.
  avoid            text check (avoid is null or length(avoid) <= 1000),
  gear_notes       text check (gear_notes is null or length(gear_notes) <= 1000),

  -- Ce qui doit sortir. Zéro est une réponse : un tournage vidéo seule livre
  -- zéro photo, et c'est différent de « on ne sait pas ».
  photos_expected  integer check (photos_expected is null or photos_expected between 0 and 2000),
  videos_expected  integer check (videos_expected is null or videos_expected between 0 and 200),
  delivery_on      date,

  /*
   * Les thèmes, ou les plans : un tableau JSON ordonné.
   *
   * Une table fille aurait été le réflexe, et c'est un mauvais réflexe ici :
   * l'ordre porte du sens (c'est l'ordre du tournage), il se réordonne par
   * glissement, le nombre varie de six à vingt selon ce qui doit sortir, et les
   * deux familles n'ont pas la même forme de ligne — un plan coché porte une
   * consigne, un thème porte un hook, un angle et une promesse. Surtout, le
   * brief s'enregistre d'un seul geste depuis un seul écran : une table fille
   * aurait demandé un second chemin d'écriture (insert, update, delete,
   * position) pour un gain nul — rien ne requête un thème isolément.
   *
   * La forme est tenue par le schéma Zod de l'action serveur et par le module
   * pur qui la lit (`domain/shooting-brief.ts`), pas par la base : une
   * contrainte SQL sur du JSON se contourne et ne sait pas dire *ce qui*
   * manque, ce que la règle de complétude, elle, doit dire en français.
   */
  themes           jsonb not null default '[]'::jsonb,
  notes            text check (notes is null or length(notes) <= 2000),

  /*
   * Qui a touché au brief en dernier, et quand. Pas de `created_by` : le brief
   * se remplit à plusieurs mains le lundi matin, il n'est pas une trace mais un
   * document vivant jusqu'au départ en tournage — et une colonne que
   * l'enregistrement par upsert écraserait à chaque passage mentirait.
   */
  updated_by       uuid references profiles(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  -- Un tableau, jamais un objet : la lecture indexe, elle ne devine pas.
  constraint shooting_briefs_themes_array check (jsonb_typeof(themes) = 'array')
);

comment on table shooting_briefs is
  'Brief d''un shooting : où, quand, avec qui, sous quelles contraintes, ce qui doit sortir et les thèmes. La date reste dans client_budget_lines.performed_on. Aucun montant.';

comment on column shooting_briefs.family is
  'lieu_recit : liste de plans à cocher pour un lieu qui raconte. theme_hook : un thème écrit, avec hook, angle et promesse, par vidéo.';

comment on column shooting_briefs.themes is
  'Tableau ordonné de thèmes (ou de plans). L''ordre est l''ordre du tournage. Forme tenue par l''action serveur et par domain/shooting-brief.ts.';

-- Les briefs d'un client : lus pour ne pas répéter un thème déjà tourné.
create index shooting_briefs_client_idx on shooting_briefs (client_id);

create trigger shooting_briefs_set_updated_at
  before update on shooting_briefs
  for each row execute function set_updated_at();

alter table shooting_briefs enable row level security;

-- TRUNCATE échappe à la RLS : il se retire comme partout ailleurs.
revoke all on shooting_briefs from anon;
revoke truncate, trigger, references on shooting_briefs from authenticated;

/*
 * Les trois rôles qui produisent, et le dossier dans leur périmètre.
 *
 * La même liste qu'`EDITORIAL_ROLES` côté application et que les politiques de
 * la réunion du lundi : un community manager briefe les tournages de ses
 * dossiers, l'encadrement les voit tous. Le commercial n'est dans aucune
 * politique — il ne produit rien, et un brief est un document de production.
 * Il est donc hors de portée par construction, et pas seulement parce que la
 * navigation ne lui propose pas l'écran.
 *
 * `delete` reste permis : un brief ouvert sur le mauvais tournage doit pouvoir
 * être retiré. Le supprimer ne contourne rien — un shooting sans brief est
 * incomplet, et retient la clôture de la réunion exactement comme un brief
 * laissé à moitié.
 */
create policy shooting_briefs_all on shooting_briefs
  for all to authenticated
  using (
    current_role_is(array['super_admin', 'production_manager', 'community_manager']::app_role[])
    and can_access_client(client_id)
  )
  with check (
    current_role_is(array['super_admin', 'production_manager', 'community_manager']::app_role[])
    and can_access_client(client_id)
  );
