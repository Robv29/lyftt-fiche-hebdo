"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  activeNavEntry,
  activeSectionKey,
  groupNavEntries,
  isNavEntryActive,
  navShortLabel,
  sectionSummary,
  type NavAlert,
  type NavEntry,
  type NavSection,
} from "@/lib/domain/internal-nav";
import { Icon } from "./Icon";
import { BrandLogo } from "./BrandLogo";

/**
 * La coquille interne, et sa navigation **en sections repliables**.
 *
 * Quatorze entrées à plat, dont deux paires d'icônes identiques, demandaient
 * de relire la liste à chaque fois. Le regroupement et son ordre vivent dans
 * un module pur (`domain/internal-nav.ts`) : ce composant rend, il ne décide
 * pas. Le filtrage par rôle, lui, reste dans la coquille serveur et passe
 * **avant** — aucun droit ne change, et une section vide n'apparaît pas.
 *
 * Trois choses méritent d'être dites, parce qu'elles ont chacune une raison.
 *
 * - **Rien ne se cache derrière un repli.** Le titre d'une section repliée
 *   porte la somme des compteurs de ses entrées et l'alerte la plus grave,
 *   avec le nom de l'entrée d'origine dans l'étiquette lue à voix haute. Une
 *   pastille avalée par un repli ne sert plus à rien.
 * - **La section de l'écran courant s'ouvre d'elle-même**, quel que soit l'état
 *   mémorisé : on ne doit jamais se retrouver sur un écran dont l'entrée est
 *   invisible.
 * - **L'état plié/déplié se retient d'une visite à l'autre**, dans
 *   `localStorage` et sous `try/catch` : c'est le premier usage de ce stockage
 *   dans le dépôt, il peut être vide, plein, désactivé par le navigateur ou
 *   lever en navigation privée. Il est lu **après** le montage, pour que le
 *   premier rendu soit identique à celui du serveur ; ce qui est mémorisé est
 *   la liste des sections **repliées**, de sorte qu'une section ajoutée plus
 *   tard apparaisse ouverte.
 *
 * Un bouton `aria-expanded` plutôt que `<details>/<summary>` : l'idiome replié
 * de la maison est bien `<details>`, mais il vit dans les écrans de contenu.
 * Ici l'état est contrôlé par React — ouverture forcée de la section courante,
 * mémorisation — et un `<details>` contrôlé se bat avec son propre état
 * interne.
 */

const COLLAPSED_KEY = "lyftt.nav.collapsed";

function readCollapsed(): string[] {
  try {
    const raw = window.localStorage.getItem(COLLAPSED_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === "string") : [];
  } catch {
    // Stockage indisponible, illisible ou corrompu : tout reste ouvert.
    return [];
  }
}

function writeCollapsed(keys: readonly string[]): void {
  try {
    window.localStorage.setItem(COLLAPSED_KEY, JSON.stringify(keys));
  } catch {
    // Mémoriser est un confort : son échec ne doit pas empêcher de replier.
  }
}

/**
 * La pastille d'alerte : un point, ou le chiffre dans le point.
 *
 * Robin, pour les publications en retard : « avec le chiffre sur le point
 * rouge ». Rendre un point **et** un compteur côte à côte aurait fait deux
 * pastilles pour un seul travail ; le chiffre s'écrit donc dedans, et la
 * pastille garde sa teinte, son `role="img"` et son étiquette — celle-ci dit
 * toujours de quoi il s'agit, là où un nombre seul se lit « problème » sans
 * dire lequel.
 *
 * La version chiffrée emprunte la forme du compteur de l'entrée (`.nav-item b`),
 * pour qu'un 2 sur Publications et un 2 sur Tickets clients se ressemblent. Son
 * ton n'est pas perdu pour autant : `nav-count-deadline` la ramène au rouge
 * sourd quand c'est une échéance qui approche, et non un geste attendu.
 */
function AlertDot({ alert, title = true }: { alert: NavAlert; title?: boolean }) {
  const label = alert.label;
  const hint = title ? label : undefined;

  if (alert.count && alert.count > 0) {
    return (
      <b
        className={alert.tone === "decision" ? undefined : "nav-count-deadline"}
        role="img"
        aria-label={label}
        title={hint}
      >
        {alert.count}
      </b>
    );
  }

  return (
    <i
      className={alert.tone === "decision" ? "nav-dot nav-dot-decision" : "nav-dot"}
      role="img"
      aria-label={label}
      title={hint}
    />
  );
}

export function InternalShell({
  children,
  profile,
  links,
}: {
  children: React.ReactNode;
  profile: { name: string; role: string };
  links: NavEntry[];
}) {
  const pathname = usePathname();
  const sections = groupNavEntries(links);
  const currentSectionKey = activeSectionKey(sections, pathname);
  /*
   * Le titre de la barre du haut et la cloche des tickets travaillent sur la
   * liste **à plat** : avec des sections, les chercher dans l'arbre aurait
   * affiché un titre de section ou perdu la cloche.
   */
  const currentSection = activeNavEntry(links, pathname)?.label ?? "LYFTT";
  const ticketLink = links.find((link) => link.href === "/retours");

  const [collapsed, setCollapsed] = useState<readonly string[]>([]);
  /*
   * La section qui porte l'écran s'ouvre **à l'arrivée** sur cet écran, puis se
   * replie si on le demande : la forcer ouverte en permanence faisait un bouton
   * mort, qui mémorisait un repli invisible.
   */
  useEffect(() => {
    setCollapsed(readCollapsed().filter((key) => key !== currentSectionKey));
  }, [currentSectionKey]);

  /*
   * Une seule section ne se replie pas : le commercial a deux entrées, la
   * production une seule. Un repli sur une liste qui tient en une ligne
   * n'ajoute qu'un clic.
   */
  const foldable = sections.length > 1;
  const isOpen = (section: NavSection) => !foldable || !collapsed.includes(section.key);

  const toggle = (key: string) => {
    const next = collapsed.includes(key)
      ? collapsed.filter((entry) => entry !== key)
      : [...collapsed, key];
    setCollapsed(next);
    writeCollapsed(next);
  };

  const initials = profile.name.split(" ").filter(Boolean).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
  const today = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Paris" }).format(new Date());

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-head">
          <Link href="/" className="brand" aria-label="LYFTT, accueil"><BrandLogo className="w-[88px]" priority /></Link>
          <p>Production sociale</p>
        </div>
        <nav className="side-nav" aria-label="Navigation principale">
          {sections.map((section) => {
            const open = isOpen(section);
            const summary = sectionSummary(section);
            const current = section.key === currentSectionKey;
            return (
              <div key={section.key} className="nav-section">
                {foldable && (
                  <button
                    type="button"
                    className={open ? "nav-section-title open" : "nav-section-title"}
                    aria-expanded={open}
                    aria-controls={`nav-${section.key}`}
                    onClick={() => toggle(section.key)}
                  >
                    <span>{section.label}</span>
                    {/*
                      Repliée, la section porte ce que ses entrées portaient :
                      l'alerte la plus grave et la somme des compteurs. Dépliée,
                      les entrées les portent elles-mêmes — les montrer deux
                      fois ferait croire à deux choses à faire.
                    */}
                    {!open && summary.alert && <AlertDot alert={summary.alert}/>}
                    {!open && summary.badge > 0 && <b>{summary.badge}</b>}
                    <Icon name="arrow" className="nav-section-arrow"/>
                  </button>
                )}
                <div id={`nav-${section.key}`} className="nav-section-items" hidden={!open}>
                  {section.entries.map((link) => {
                    const active = isNavEntryActive(link, pathname);
                    return (
                      <Link
                        key={link.href}
                        href={link.href}
                        className={active ? "nav-item active" : "nav-item"}
                        aria-current={active ? "page" : undefined}
                      >
                        <Icon name={link.icon} className="nav-icon"/>
                        <span>{link.label}</span>
                        {link.alert && <AlertDot alert={link.alert}/>}
                        {Boolean(link.badge) && <b>{link.badge}</b>}
                      </Link>
                    );
                  })}
                </div>
                {/* Repliée alors qu'elle porte l'écran courant : on le dit à voix haute. */}
                {foldable && !open && current && <span className="sr-only">Section de l’écran courant</span>}
              </div>
            );
          })}
        </nav>
        <div className="profile-chip"><span>{initials}</span><div><strong>{profile.name}</strong><small>{profile.role}</small></div><Icon name="arrow" className="profile-arrow"/></div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <div className="topbar-context"><BrandLogo variant="ink" className="topbar-mobile-logo"/><span>{currentSection}</span><small>{today}</small></div>
          <div className="topbar-actions">
            {ticketLink && <Link href="/retours" className="topbar-icon" aria-label={`${ticketLink.badge ?? 0} ticket(s) client à traiter`}><Icon name="bell"/>{Boolean(ticketLink.badge) && <b>{ticketLink.badge}</b>}</Link>}
            <div className="topbar-profile"><span>{initials}</span><div><strong>{profile.name}</strong><small>{profile.role}</small></div></div>
          </div>
        </header>
        <main className="main-content">{children}</main>
      </div>
      {/*
        La barre mobile défile horizontalement plutôt que de tronquer la liste.
        Les sections y sont des pastilles cliquables, et les entrées restent
        des `<a>` **enfants directs** de la barre : toute imbrication aurait
        cassé les sélecteurs d'enfant direct de `globals.css` — largeur,
        alignement du compteur, accrochage du défilement — qui sont la partie
        la plus réglée des deux barres.
      */}
      <nav className="mobile-nav" aria-label="Navigation mobile">
        {sections.map((section) => {
          const open = isOpen(section);
          const summary = sectionSummary(section);
          return [
            foldable ? (
              <button
                key={`g-${section.key}`}
                type="button"
                className={open ? "mobile-group open" : "mobile-group"}
                aria-expanded={open}
                onClick={() => toggle(section.key)}
              >
                <span>{section.label}</span>
                {!open && summary.alert && <AlertDot alert={summary.alert} title={false}/>}
                {!open && summary.badge > 0 && <b>{summary.badge}</b>}
              </button>
            ) : null,
            ...(open
              ? section.entries.map((link) => {
                  const active = isNavEntryActive(link, pathname);
                  return (
                    <Link
                      key={link.href}
                      href={link.href}
                      className={active ? "active" : ""}
                      aria-current={active ? "page" : undefined}
                    >
                      <Icon name={link.icon}/>
                      <span>{navShortLabel(link)}</span>
                      {link.alert && <AlertDot alert={link.alert} title={false}/>}
                      {Boolean(link.badge) && <b>{link.badge}</b>}
                    </Link>
                  );
                })
              : []),
          ];
        })}
      </nav>
    </div>
  );
}
