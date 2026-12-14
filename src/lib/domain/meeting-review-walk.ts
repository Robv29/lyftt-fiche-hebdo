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
  | "reponse"
  | "revient"
  | "fiches"
  | "publications"
  | "motifs"
  | "charge"
  | "satisfaction";

/** L'ordre dans lequel on les passe en réunion. */
export const REVIEW_CARD_ORDER: readonly ReviewCardKey[] = [
  "reponse",
  "revient",
  "fiches",
  "publications",
  "motifs",
  "charge",
  "satisfaction",
];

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

    case "revient": {
      if (review.repeats.length === 0) {
        return {
          reading: "Aucun motif de correction ne revient chez un même client deux semaines de suite.",
          todo: "",
        };
      }
      return {
        reading: `Chez ${review.repeats.length} ${plural(review.repeats.length, "client", "clients")}, le même motif revient d'une semaine sur l'autre. Une correction isolée est un incident ; la même deux fois est une consigne qui n'est pas passée.`,
        todo: "Changer la consigne de ce client, ou dire qui lui en parle. Recorriger à l'identique ramènera le même ticket.",
      };
    }

    case "fiches": {
      const total = review.sheetsOnTime + review.sheetsLate + review.sheetsMissing;
      if (total === 0) {
        return { reading: "Aucun client n'avait de fiche à recevoir la semaine passée.", todo: "" };
      }
      if (review.sheetsMissing === 0 && review.sheetsLate === 0) {
        return { reading: "Toutes les fiches sont parties chez le client avant le vendredi 16 h.", todo: "" };
      }
      const behind: string[] = [];
      if (review.sheetsMissing > 0) {
        behind.push(`${review.sheetsMissing} ${plural(review.sheetsMissing, "n'est jamais partie", "ne sont jamais parties")}`);
      }
      if (review.sheetsLate > 0) {
        behind.push(`${review.sheetsLate} ${plural(review.sheetsLate, "est partie en retard", "sont parties en retard")}`);
      }
      return {
        reading: `Sur ${total} ${plural(total, "client", "clients")}, ${behind.join(" et ")}.`,
        todo: review.sheetsMissing > 0
          ? "Une fiche jamais partie, c'est une semaine que le client n'a pas vue : dire ce qu'on lui envoie, et quand."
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
      if (review.motifs.length === 0) {
        return {
          reading: `Aucune correction demandée sur les ${review.motifWeeks} dernières semaines.`,
          todo: "",
        };
      }
      const first = review.motifs[0];
      const thin = review.correctionsTotal <= 2;
      return {
        reading: `Le motif le plus fréquent est « ${first.label} » : ${first.now} ${plural(first.now, "fois", "fois")} la semaine passée, ${first.before} celle d'avant.`,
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
