import { describe, expect, it } from "vitest";
import {
  NAV_FALLBACK_SECTION,
  NAV_SECTIONS,
  activeNavEntry,
  activeSectionKey,
  countNavAlerts,
  groupNavEntries,
  isNavEntryActive,
  navShortLabel,
  sectionSummary,
  withOverviewCounter,
  type NavEntry,
} from "@/lib/domain/internal-nav";

/*
 * La navigation est passée de quatorze entrées à plat à quatre sections
 * repliables. Deux règles ont été promises, et ce sont elles qu'on tient ici :
 * rien ne se cache derrière un repli, et aucun droit ne change.
 */

function entry(href: string, overrides: Partial<NavEntry> = {}): NavEntry {
  return {
    href,
    label: overrides.label ?? href,
    icon: overrides.icon ?? "dashboard",
    badge: overrides.badge ?? null,
    alert: overrides.alert ?? null,
  };
}

/** La liste de l'encadrement éditorial, telle que la coquille la construit. */
const editorial = [
  "/", "/reunion", "/publications", "/fiches", "/clients", "/transmission",
  "/retours", "/production", "/comptes-rendus", "/shootings", "/indicateurs",
  "/historique", "/implantations", "/budget", "/utilisateurs",
].map((href) => entry(href));

describe("le regroupement", () => {
  it("range tout, et dans l'ordre déclaré, pas celui de la coquille", () => {
    const sections = groupNavEntries(editorial);
    expect(sections.map((section) => section.key)).toEqual(["quotidien", "production", "clients", "pilotage"]);
    expect(sections[0].entries.map((item) => item.href)).toEqual(["/", "/reunion", "/fiches", "/publications"]);
    expect(sections[1].entries.map((item) => item.href)).toEqual(["/production", "/retours", "/shootings"]);
  });

  it("ne perd aucune entrée : chaque adresse se retrouve une fois et une seule", () => {
    const placed = groupNavEntries(editorial).flatMap((section) => section.entries.map((item) => item.href));
    expect(placed.sort()).toEqual(editorial.map((item) => item.href).sort());
  });

  it("recueille une adresse non déclarée au lieu de la faire disparaître", () => {
    /*
     * Le mode de défaillance à préférer : quand on ajoutera un écran sans
     * penser à ce fichier, son entrée restera atteignable.
     */
    const sections = groupNavEntries([entry("/"), entry("/nouvel-ecran")]);
    const last = sections[sections.length - 1];
    expect(last.key).toBe(NAV_FALLBACK_SECTION.key);
    expect(last.entries.map((item) => item.href)).toEqual(["/nouvel-ecran"]);
  });

  it("ne montre aucune section vide : les rôles courts gardent une liste courte", () => {
    // Le commercial : deux entrées, et aucune section « La production » vide.
    const commercial = groupNavEntries([entry("/implantations"), entry("/clients")]);
    expect(commercial.map((section) => section.key)).toEqual(["clients"]);
    // La production : une seule entrée.
    expect(groupNavEntries([entry("/production")]).map((section) => section.key)).toEqual(["production"]);
  });

  it("n'invente aucune entrée : le regroupement ne change aucun droit", () => {
    /*
     * `observer` voit la liste de l'encadrement privée de Réunion et de
     * Transmission. Le regroupement doit rendre exactement cela.
     */
    const observer = editorial.filter((item) => !["/reunion", "/transmission"].includes(item.href));
    const placed = groupNavEntries(observer).flatMap((section) => section.entries.map((item) => item.href));
    expect(placed).not.toContain("/reunion");
    expect(placed).not.toContain("/transmission");
    expect(placed).toHaveLength(observer.length);
  });

  it("déclare chaque adresse dans une seule section", () => {
    const all = NAV_SECTIONS.flatMap((section) => section.hrefs);
    expect(new Set(all).size).toBe(all.length);
  });
});

describe("la remontée des pastilles", () => {
  it("additionne les compteurs et nomme l'entrée d'origine", () => {
    const section = {
      key: "production",
      label: "La production",
      entries: [
        entry("/production", { label: "Production", badge: 4 }),
        entry("/retours", { label: "Tickets clients", badge: 7 }),
      ],
    };
    expect(sectionSummary(section).badge).toBe(11);
  });

  it("garde l'alerte la plus grave, et dit de quelle entrée elle vient", () => {
    /*
     * Un point rouge sur « La production » sans nom serait inattribuable : la
     * pastille est rendue avec `role="img"` et son étiquette est lue à voix
     * haute.
     */
    const summary = sectionSummary({
      key: "production",
      label: "La production",
      entries: [
        entry("/production", { label: "Production", alert: { label: "2 commandes à rendre demain" } }),
        entry("/shootings", { label: "Shootings", alert: { label: "1 shooting à classer", tone: "decision" } }),
      ],
    });
    expect(summary.alert).toEqual({ label: "Shootings : 1 shooting à classer", tone: "decision" });
  });

  it("fait peser une alerte chiffrée dans le total replié", () => {
    /*
     * Le chiffre des publications en retard vit sur l'alerte, pas sur le
     * compteur de l'entrée : sans cette addition, replier « Le quotidien »
     * ferait disparaître ce nombre du seul endroit qui résume la section.
     */
    const summary = sectionSummary({
      key: "quotidien",
      label: "Le quotidien",
      entries: [
        entry("/publications", {
          label: "Publications",
          alert: { label: "2 publications en retard à confirmer", tone: "decision", count: 2 },
        }),
        entry("/fiches", { label: "Planning", badge: 3 }),
      ],
    });
    expect(summary.badge).toBe(5);
    // Le chiffre ne monte pas sur le point : il est déjà dans le total voisin.
    expect(summary.alert).toEqual({ label: "Publications : 2 publications en retard à confirmer", tone: "decision" });
  });

  it("ne remonte rien quand il n'y a rien", () => {
    const summary = sectionSummary({ key: "clients", label: "Les clients", entries: [entry("/clients")] });
    expect(summary).toEqual({ badge: 0, alert: null });
  });
});

describe("l'écran courant", () => {
  it("garde l'égalité stricte pour la vue d'ensemble", () => {
    expect(isNavEntryActive(entry("/"), "/")).toBe(true);
    expect(isNavEntryActive(entry("/"), "/fiches")).toBe(false);
  });

  it("reconnaît les sous-routes existantes, et ouvre leur section", () => {
    const sections = groupNavEntries(editorial);
    for (const [pathname, key] of [
      ["/fiches/nouvelle", "quotidien"],
      ["/reunion/42", "quotidien"],
      ["/retours/7", "production"],
      ["/shootings/9", "production"],
      ["/clients/3", "clients"],
      ["/budget/facturation", "pilotage"],
      ["/historique/production", "pilotage"],
    ] as const) {
      expect(activeSectionKey(sections, pathname)).toBe(key);
    }
  });

  it("rend l'entrée à plat, pour le titre de la barre du haut", () => {
    expect(activeNavEntry(editorial, "/fiches/nouvelle")?.href).toBe("/fiches");
    expect(activeNavEntry(editorial, "/inconnu")).toBeNull();
  });
});

describe("les libellés courts de la barre mobile", () => {
  it("ne laisse plus deux entrées porter le même mot", () => {
    /*
     * `label.split(" ")[0]` donnait « Vue », « Nos », « Comptes » et
     * « Corrections » — et deux de ces entrées portent déjà la même icône.
     */
    const shorts = editorial.map((item) => navShortLabel({ ...item, label: longLabel(item.href) }));
    expect(new Set(shorts).size).toBe(shorts.length);
    expect(shorts.every((short) => short.length <= 9)).toBe(true);
  });
});

function longLabel(href: string): string {
  const labels: Record<string, string> = {
    "/": "Vue d’ensemble",
    "/comptes-rendus": "Comptes rendus",
    "/implantations": "Nos implantations",
    "/retours": "Tickets clients",
  };
  return labels[href] ?? href;
}

describe("le compteur d'alertes de la vue d'ensemble", () => {
  const entries: NavEntry[] = [
    { href: "/", label: "Vue d’ensemble", icon: "dashboard", badge: null, overviewCounter: true },
    { href: "/reunion", label: "Réunion", icon: "bell", badge: null, alert: { label: "à remplir", tone: "decision" } },
    { href: "/shootings", label: "Shootings", icon: "camera", badge: null, alert: { label: "échéance proche" } },
    { href: "/retours", label: "Tickets clients", icon: "message", badge: 4 },
  ];

  it("compte les deux teintes d'alerte ensemble", () => {
    expect(countNavAlerts(entries)).toBe(2);
  });

  it("ne compte pas les simples compteurs", () => {
    // Quatre tickets ne sont pas une alerte : c'est du travail déjà chiffré.
    expect(countNavAlerts([{ href: "/retours", label: "Tickets", icon: "message", badge: 9 }])).toBe(0);
  });

  it("pose le total sur la vue d’ensemble, et nulle part ailleurs", () => {
    const withCounter = withOverviewCounter(entries);
    expect(withCounter.find((entry) => entry.href === "/")?.badge).toBe(2);
    expect(withCounter.find((entry) => entry.href === "/reunion")?.badge).toBeNull();
  });

  it("n’affiche aucune pastille quand rien n’alerte", () => {
    const calme: NavEntry[] = [
      { href: "/", label: "Vue d’ensemble", icon: "dashboard", badge: null, overviewCounter: true },
      { href: "/retours", label: "Tickets", icon: "message", badge: 3 },
    ];
    expect(withOverviewCounter(calme)[0]!.badge).toBeNull();
  });

  it("ne compte que ce que le rôle voit", () => {
    // La liste arrive déjà filtrée : un écran absent ne pèse pas sur le compte.
    const commercial: NavEntry[] = [
      { href: "/", label: "Vue d’ensemble", icon: "dashboard", badge: null, overviewCounter: true },
      { href: "/clients", label: "Clients", icon: "users", badge: null, alert: { label: "dossiers incomplets" } },
    ];
    expect(withOverviewCounter(commercial)[0]!.badge).toBe(1);
  });

  it("ne fait pas compter deux fois une alerte à sa section", () => {
    const section = {
      key: "quotidien",
      label: "Le quotidien",
      entries: withOverviewCounter(entries).filter((entry) => entry.href === "/" || entry.href === "/reunion"),
    };
    // Le compteur de la vue d’ensemble vaut 2 ; la section n’en hérite pas.
    expect(sectionSummary(section as never).badge).toBe(0);
    expect(sectionSummary(section as never).alert?.tone).toBe("decision");
  });
});
