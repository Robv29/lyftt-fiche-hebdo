# Brancher l’agenda Cal.com sur l’application — guide pour Théo

## Ce que ça change

Aujourd’hui, quand un client clique sur le lien de réservation reçu par e-mail,
il prend rendez-vous dans ton agenda — et l’application n’en sait rien. Personne
ne peut dire, un lundi matin, quels clients ont pris leur point du mois, ni
lesquels n’en ont pas pris depuis trois mois. C’est pourtant le signal le plus
clair d’un client qui décroche.

Une fois ce branchement fait, chaque réservation remonte toute seule : la fiche
du client affiche « Réservé ce mois-ci », et l’écran Clients signale ceux qu’on
n’a pas vus depuis trois mois.

**Durée : cinq minutes.** Une seule fois, pas à refaire.

---

## Avant de commencer

Il te faut deux choses :

1. L’accès à ton compte **Cal.com**.
2. Un **mot de passe technique** que Robin aura posé dans Vercel. Ce n’est pas un
   mot de passe de connexion : c’est une signature que Cal.com et l’application
   partagent pour que l’application sache qu’un message vient bien de Cal.com et
   pas de quelqu’un d’autre. Robin te le transmet au moment de faire la
   manipulation — demande-le-lui, ne l’invente pas.

> Si Robin n’a pas encore posé ce mot de passe, tu peux quand même faire le
> branchement : l’application accepte les réservations en attendant. Mais ne
> reste pas dans cet état plus de quelques jours — tant que la signature n’est
> pas en place, n’importe qui connaissant l’adresse pourrait écrire de faux
> rendez-vous dans l’application.

---

## Les étapes dans Cal.com

1. Connecte-toi sur **cal.com**.
2. Ouvre les **réglages** (l’icône en haut à droite), puis la section
   **Webhooks**. Selon la version, elle se trouve dans « Settings » →
   « Developer » → « Webhooks », ou directement dans le menu de gauche.
3. Clique sur **New** (ou « Nouveau webhook »).
4. Remplis les trois champs qui comptent :

   - **Subscriber URL** (l’adresse à prévenir) — recopie exactement :

     ```
     https://lyftt-fiche-hebdo.vercel.app/api/rendez-vous/cal
     ```

   - **Event triggers** (les événements à envoyer) — coche ces trois-là,
     et seulement ceux-là :
     - *Booking created* — une réservation est prise
     - *Booking rescheduled* — le client déplace son rendez-vous
     - *Booking cancelled* — le client annule

   - **Secret** — colle le mot de passe technique donné par Robin, sans espace
     avant ni après.

5. Vérifie que l’interrupteur **Enabled** est bien actif.
6. **Enregistre.**

C’est fini. Rien d’autre à configurer, et rien à refaire chaque mois.

---

## Vérifier que ça marche

Cal.com propose en général un bouton **Ping test** sur le webhook. S’il répond
en succès (un code `200`), l’adresse est bonne et la signature est acceptée.

Pour une vérification complète, le plus simple est d’attendre la première vraie
réservation : elle apparaîtra sur la fiche du client, dans « Point mensuel ».

**Ne teste pas en réservant à la place d’un client avec son adresse à lui** : le
rendez-vous partirait dans ton agenda et le client recevrait une confirmation
d’un rendez-vous qu’il n’a pas demandé.

---

## Ce que l’application ne peut pas deviner

Le rapprochement se fait **par l’adresse e-mail**. L’application retrouve le
client dont un contact porte l’adresse utilisée pour réserver.

Conséquence : si un client réserve avec une autre adresse que celle inscrite sur
sa fiche — son adresse personnelle, celle d’un associé —, la réservation ne sera
rattachée à personne. Elle n’est pas perdue pour autant : elle reste dans ton
agenda, et la direction peut cocher « Réservé » ou « Fait » à la main sur la
fiche du client, dans l’écran Clients.

Si le cas revient souvent chez le même client, le mieux est d’ajouter sa seconde
adresse comme contact sur sa fiche : tout rentre dans l’ordre pour les fois
suivantes.

---

## Si quelque chose ne va pas

- **Cal.com affiche une erreur `401` au test** : la signature ne correspond pas.
  Le mot de passe technique collé dans Cal.com n’est pas exactement celui posé
  dans Vercel — un espace en trop suffit. Reprends-le avec Robin.
- **Cal.com affiche une erreur `404`** : l’adresse est mal recopiée. Elle se
  termine par `/api/rendez-vous/cal`, sans barre oblique à la fin.
- **Tout répond en succès mais rien n’apparaît dans l’application** : c’est
  presque toujours l’adresse e-mail qui ne correspond à aucun contact de fiche.
  Voir le paragraphe ci-dessus.

En cas de doute, préviens Robin plutôt que de multiplier les webhooks : deux
webhooks sur la même adresse écriraient deux fois le même rendez-vous.

---

## Pour Robin — la partie Vercel

À faire **avant** de transmettre le mot de passe à Théo :

1. Génère une chaîne au hasard, longue, sans accent ni espace (lettres et
   chiffres). Un gestionnaire de mots de passe en produit une en un clic.
2. Dans Vercel → le projet `lyftt-fiche-hebdo` → **Settings** → **Environment
   Variables**, ajoute :

   - Nom : `CAL_WEBHOOK_SECRET`
   - Valeur : la chaîne générée
   - Environnements : **Production** (et Preview si tu veux tester avant)

3. **Redéploie** : une variable d’environnement n’est lue qu’au déploiement
   suivant. Un `git push` quelconque suffit, ou le bouton « Redeploy » sur le
   dernier déploiement.
4. Transmets la chaîne à Théo par un canal privé — pas dans un groupe WhatsApp
   client.

Tant que la variable est absente, l’application accepte les webhooks sans
vérifier leur signature et l’écrit dans ses journaux. C’est volontaire : un
webhook refusé dès sa création est un webhook que l’agenda désactive aussitôt,
et personne ne s’en aperçoit avant plusieurs semaines. Ce n’est pas un état dans
lequel rester.
