import { TICKET_SLA_HOURS, type TicketSlaSummary } from "./ticket-sla";
import type { MeetingReviewStats } from "./weekly-meeting";

/**
 * Les mesures de la semaine passée, une par une, chacune avec sa lecture.
 *
 * Le propriétaire a demandé qu'on « passe les stats de la semaine dernière une
 * par une avec commentaire », et il a tranché qui commente : **l'application**.
 * Le lundi est déjà occupé ; demander à l'équipe d'écrire un mot sous chacun
 * des sept chiffres aurait produit sept champs vides et un écran qui ment sur
 * son propre avancement.
 *
 * Donc chaque carte dit trois choses, et pas une de plus :
 *
 * 1. **le chiffre**, en grand, tel qu'on le prononce ;
 * 2. **ce qu'il veut dire**, en une phrase, qui ne répète jamais le chiffre ;
 * 3. **ce qu'on en fait**, quand il y a quelque chose à faire — et rien quand
 *    tout va bien, parce qu'une consigne inventée pour remplir la ligne apprend
 *    à l'équipe à ne plus lire les lignes.
 *
 * L'ordre n'est pas décoratif : on commence par ce qu'on doit au client (le
 * délai de réponse, ce qui se répète), puis ce qu'on a produit (fiches,
 * publications, motifs), puis qui a porté quoi, et on finit par la seule parole
 * du client — la satisfaction. Finir là-dessus est délibéré : c'est le chiffre
 * qu'on emporte en sortant de la salle.
 *
 * Ce module est pur et testé. L'écran ne décide rien : il affiche.
 */

export type ReviewCardKey =
  | "fiches"
  | "publications"
  | "reponse"
  | "motifs"
  | "charge"
  | "satisfaction";

/**
 * L'ordre dans lequel on les passe, et il a été revu.
 *
 * **On ouvre sur la couverture de production**, pas sur un pourcentage. La
 * première version commençait par le délai de réponse aux retours clients : sur
 * les volumes réels de l'agence — deux corrections sur la semaine passée — cette
 * carte dit presque toujours « aucune correction jugeable ». Ouvrir une réunion
 * sur une mesure vide, c'est apprendre à l'équipe à passer les écrans sans les
 * lire. Les fiches, elles, ont toujours quelque chose à dire, et elles disent la
 * vérité de la semaine : sur trente-sept clients actifs, vingt-deux n'ont reçu
 * aucune fiche. C'est le fait qui se traite en réunion, et il était en
 * troisième position.
 *
 * **« Ce qui revient » a fusionné avec les motifs** : c'étaient les deux faces
 * de la même donnée, affichées sur deux écrans. Les clients chez qui un motif se
 * répète ouvrent désormais la carte des motifs, parce que c'est la partie
 * nominative, celle qui appelle une décision.
 */
export const REVIEW_CARD_ORDER: readonly ReviewCardKey[] = [
  "fiches",
  "publications",
  "reponse",
  "motifs",
  "charge",
  "satisfaction",
];

/** Le nom de chaque mesure, pour la phrase qui résume les muettes. */
export const REVIEW_CARD_TITLES: Record<ReviewCardKey, string> = {
  fiches: "les fiches",
  publications: "les publications",
  reponse: "le délai de réponse",
  motifs: "les retours clients",
  charge: "la charge de l’équipe",
  satisfaction: "la satisfaction",
};

export interface ReviewCardReading {
  /** Ce que le chiffre veut dire. Jamais une répétition du chiffre. */
  reading: string;
  /** Ce qu'on en fait. Vide quand il n'y a rien à décider. */
  todo: string;
}

export interface ReviewWalkInput {
  review: MeetingReviewStats;
  response: TicketSlaSummary;
}

function plural(count: number, one: string, many: string): string {
  return count > 1 ? many : one;
}

function capitalizeFirst(text: string): string {
  return text.length === 0 ? text : text[0]!.toUpperCase() + text.slice(1);
}

/**
 * La lecture d'une mesure.
 *
 * Chaque branche part du cas « rien à mesurer », parce que c'est le cas réel le
 * plus fréquent sur les volumes de l'agence — vingt-deux clients sur
 * trente-sept sans aucune fiche la semaine passée — et qu'un zéro présenté
 * comme un résultat se lit comme un échec.
 */
export function reviewCardReading(key: ReviewCardKey, input: ReviewWalkInput): ReviewCardReading {
  const { review, response } = input;

  switch (key) {
    case "reponse": {
      if (response.measured === 0) {
        return {
          reading: `Aucune correction n'est jugeable : rien n'est parti chez un client, rien n'a dépassé les ${TICKET_SLA_HOURS} h ouvrées.`,
          todo: "",
        };
      }
      if (response.late === 0) {
        return {
          reading: `Tous les retours clients sont repartis dans les ${TICKET_SLA_HOURS} h ouvrées.`,
          todo: "",
        };
      }
      const worst = response.worstLateHours === null
        ? ""
        : ` Le pire a attendu ${Math.round(response.worstLateHours)} h ouvrées.`;
      return {
        reading: `${response.late} ${plural(response.late, "retour est resté", "retours sont restés")} au-delà des ${TICKET_SLA_HOURS} h ouvrées.${worst}`,
        todo: "Dire qui reprend ces retours en premier cette semaine, avant toute nouvelle production.",
      };
    }

    case "fiches": {
      const total = review.sheetsOnTime + review.sheetsLate + review.sheetsMissing;
      if (total === 0) {
        return { reading: "Aucun client n'avait de fiche à recevoir la semaine passée.", todo: "" };
      }
      const served = review.sheetsOnTime + review.sheetsLate;
      if (review.sheetsMissing === 0 && review.sheetsLate === 0) {
        return { reading: "Toutes les fiches sont parties chez le client avant le vendredi 16 h.", todo: "" };
      }
      const behind: string[] = [];
      if (review.sheetsMissing > 0) {
        behind.push(`${review.sheetsMissing} ${plural(review.sheetsMissing, "n'a rien reçu", "n'ont rien reçu")}`);
      }
      if (review.sheetsLate > 0) {
        behind.push(`${review.sheetsLate} ${plural(review.sheetsLate, "a reçu sa fiche en retard", "ont reçu leur fiche en retard")}`);
      }
      /*
       * La couverture d'abord, en toutes lettres. « 4 fiches en retard » se lit
       * comme un incident ; « 15 clients sur 37 ont reçu quelque chose » dit
       * l'état réel de la production, et c'est la seule phrase de l'écran dont
       * on ne peut pas sortir en se disant que la semaine s'est bien passée.
       */
      return {
        reading: `${served} client${served > 1 ? "s" : ""} sur ${total} ${plural(served, "a reçu sa fiche", "ont reçu leur fiche")}. `
          + `${capitalizeFirst(behind.join(", et "))}.`,
        todo: review.sheetsMissing > 0
          ? "Une semaine sans fiche est une semaine que le client n'a pas vue : dire, client par client, ce qu'on lui envoie et quand."
          : "Regarder ce qui a retardé l'envoi : c'est presque toujours la même étape qui coince.",
      };
    }

    case "publications": {
      const planned = review.publicationsConfirmed + review.publicationsUnconfirmed
        + review.publicationsAwaiting + review.publicationsNotSent;
      if (planned === 0) {
        return { reading: "Aucune publication n'était prévue la semaine passée.", todo: "" };
      }
      if (review.publicationsUnconfirmed === 0 && review.publicationsNotSent === 0) {
        return {
          reading: "Tout ce qui était prévu est sorti, ou attend encore la validation du client.",
          todo: "",
        };
      }
      const parts: string[] = [];
      if (review.publicationsUnconfirmed > 0) {
        parts.push(`${review.publicationsUnconfirmed} ${plural(review.publicationsUnconfirmed, "n'a pas été cochée", "n'ont pas été cochées")} de notre côté`);
      }
      if (review.publicationsNotSent > 0) {
        parts.push(`${review.publicationsNotSent} ${plural(review.publicationsNotSent, "était prévue", "étaient prévues")} sur une fiche jamais partie`);
      }
      return {
        reading: `Sur ${planned} ${plural(planned, "publication prévue", "publications prévues")}, ${parts.join(", et ")}.`,
        todo: review.publicationsUnconfirmed > 0
          ? "Une publication non cochée n'est pas forcément manquée : la vérifier avant d'en tirer une conclusion."
          : "Ces publications attendent la fiche, pas le community manager.",
      };
    }

    case "motifs": {
      /*
       * Ce qui se répète chez un même client passe devant le classement des
       * motifs : c'est la partie nominative, la seule qui appelle une décision.
       * Les deux vivaient sur deux écrans — c'était la même donnée vue deux
       * fois, et la question se tranchait sur le premier.
       */
      if (review.repeats.length > 0) {
        const names = review.repeats.map((entry) => entry.clientName).join(", ");
        return {
          reading: `${names} : le même motif revient d'une semaine sur l'autre. Une correction isolée est un incident ; la même deux fois est une consigne qui n'est pas passée.`,
          todo: "Changer la consigne de ce client, ou dire qui lui en parle. Recorriger à l'identique ramènera le même ticket.",
        };
      }
      if (review.motifs.length === 0) {
        return {
          reading: `Aucune correction demandée sur les ${review.motifWeeks} dernières semaines.`,
          todo: "",
        };
      }
      const first = review.motifs[0];
      const thin = review.correctionsTotal <= 2;
      return {
        reading: `Aucun motif ne se répète chez un même client. Le plus fréquent est « ${first.label} » : ${first.now} fois la semaine passée, ${first.before} celle d'avant.`,
        todo: thin
          ? `Sur ${review.correctionsTotal} ${plural(review.correctionsTotal, "correction", "corrections")} en tout, c'est une anecdote, pas une tendance : à regarder, pas à trancher.`
          : "Si ce motif se tient en tête semaine après semaine, c'est un point à régler en amont, pas à corriger à chaque fiche.",
      };
    }

    case "charge": {
      if (review.load.length === 0) {
        return {
          reading: "Aucune commande de production n'était due la semaine passée, et aucune action n'est restée ouverte.",
          todo: "",
        };
      }
      const behind = review.load.filter((person) => person.overdue + person.overdueActions > 0);
      const late = review.load.filter((person) => person.late > 0);
      if (behind.length === 0 && late.length === 0) {
        return {
          reading: `Les ${review.load.length} personnes ont rendu ce qui leur était dû, et rien ne traîne.`,
          todo: "",
        };
      }
      const said: string[] = [];
      if (behind.length > 0) {
        said.push(`${behind.map((person) => person.name).join(", ")} ${plural(behind.length, "a", "ont")} encore du retard en cours`);
      }
      if (late.length > 0) {
        said.push(`${late.map((person) => person.name).join(", ")} ${plural(late.length, "a rendu", "ont rendu")} en retard`);
      }
      return {
        reading: `${said.join(" ; ")}.`,
        todo: "C'est la ligne qui dit à qui on peut confier la suite — pas celle qui dit qui travaille mal.",
      };
    }

    case "satisfaction": {
      const { satisfaction } = review;
      if (satisfaction.answers === 0) {
        return {
          reading: satisfaction.eligible === 0
            ? "Aucune fiche n'a été validée la semaine passée : personne n'a eu l'occasion de noter."
            : `Aucun des ${satisfaction.eligible} ${plural(satisfaction.eligible, "client qui a validé sa fiche", "clients qui ont validé leur fiche")} n'a laissé de note.`,
          todo: satisfaction.eligible === 0
            ? ""
            : "Sans réponse, on ne sait rien de ce qu'ils en pensent — ni en bien, ni en mal.",
        };
      }
      const thin = satisfaction.answers < 3;
      const base = `${satisfaction.answers} ${plural(satisfaction.answers, "client a répondu", "clients ont répondu")} sur ${satisfaction.eligible} ${plural(satisfaction.eligible, "qui a validé sa fiche", "qui ont validé leur fiche")}.`;
      if (satisfaction.unhappyClients.length > 0) {
        return {
          reading: `${base} ${satisfaction.unhappyClients.map((entry) => entry.clientName).join(", ")} ${plural(satisfaction.unhappyClients.length, "a mis la note la plus basse", "ont mis la note la plus basse")}.`,
          todo: "Lire ce qu'ils ont écrit et décider qui les rappelle cette semaine. Une note basse se traite par un appel, pas par une moyenne.",
        };
      }
      return {
        reading: thin
          ? `${base} C'est trop peu pour que la moyenne veuille dire quelque chose.`
          : `${base} Personne n'a mis la note la plus basse.`,
        todo: thin ? "À lire comme un avis, pas comme une mesure." : "",
      };
    }
  }
}

/**
 * La mesure a-t-elle quelque chose à dire ?
 *
 * **C'est la règle qui raccourcit la réunion.** Sur les volumes réels de
 * l'agence, quatre des six mesures disent couramment « rien à mesurer » : aucune
 * correction jugeable, aucune publication prévue, personne en retard, aucune
 * note reçue. Les afficher quand même, c'est faire défiler quatre écrans vides
 * avant d'arriver à ce qui compte — et c'est le plus sûr moyen d'apprendre à
 * passer les écrans sans les lire. Une mesure muette ne disparaît pas pour
 * autant : elle est nommée dans la phrase qui ferme le moment.
 *
 * Parle une mesure qui **a une consigne** (il y a quelque chose à décider) ou qui
 * **a mesuré quelque chose** (il y a un chiffre à regarder, même bon : « toutes
 * les fiches sont parties » est une nouvelle, et c'est celle qu'on veut lire).
 */
export function reviewCardSpeaks(card: ReviewCardKey, input: ReviewWalkInput): boolean {
  if (reviewCardReading(card, input).todo !== "") return true;
  const { review, response } = input;
  switch (card) {
    case "fiches":
      return review.sheetsOnTime + review.sheetsLate + review.sheetsMissing > 0;
    case "publications":
      return review.publicationsConfirmed + review.publicationsUnconfirmed
        + review.publicationsAwaiting + review.publicationsNotSent > 0;
    case "reponse":
      return response.measured > 0;
    case "motifs":
      return review.motifs.length > 0;
    case "charge":
      return review.load.length > 0;
    case "satisfaction":
      return review.satisfaction.answers > 0;
  }
}

export interface ReviewWalk {
  /** Les mesures à passer, dans l'ordre. Jamais vide. */
  cards: ReviewCardKey[];
  /** Celles qui n'avaient rien à dire, nommées pour la phrase de fin. */
  quiet: ReviewCardKey[];
}

/**
 * Le parcours des mesures, muettes retirées.
 *
 * `cards` n'est jamais vide : une semaine où rien n'a été mesuré garde la
 * première mesure à l'écran, avec sa phrase. Un moment qui s'ouvre sur du vide
 * laisserait croire à une panne.
 */
export function reviewWalk(input: ReviewWalkInput): ReviewWalk {
  const cards = REVIEW_CARD_ORDER.filter((card) => reviewCardSpeaks(card, input));
  const quiet = REVIEW_CARD_ORDER.filter((card) => !reviewCardSpeaks(card, input));
  if (cards.length === 0) {
    return { cards: [REVIEW_CARD_ORDER[0]!], quiet: quiet.filter((card) => card !== REVIEW_CARD_ORDER[0]) };
  }
  return { cards: [...cards], quiet };
}

/**
 * « Rien à signaler sur les publications, la charge de l'équipe et la
 * satisfaction. » — la phrase qui ferme le moment.
 *
 * Elle existe pour que rien ne soit caché : une mesure retirée du parcours est
 * une mesure dont on dit, noir sur blanc, qu'elle n'avait rien à dire.
 */
export function quietMeasuresLine(quiet: readonly ReviewCardKey[]): string {
  if (quiet.length === 0) return "";
  const names = quiet.map((card) => REVIEW_CARD_TITLES[card]);
  const last = names.pop()!;
  return names.length === 0
    ? `Rien à signaler sur ${last}.`
    : `Rien à signaler sur ${names.join(", ")} et ${last}.`;
}
