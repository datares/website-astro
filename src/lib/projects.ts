// Demo day project archive. One JSON file per quarter lives in
// src/data/projects/, written by `npm run import-projects`.

export interface Project {
  id: string;
  createdAt: number;
  title: string;
  team: string;
  members: string;
  division: string;
  description: string;
  link: string;
  github: string;
  deck: string;
  thumbnail: string;
}

export interface Term {
  term: string; // "Fall 2026"
  slug: string; // "fall-2026"
  projects: Project[];
}

export const DIVISIONS = ["Blog", "Consulting", "Learn", "Research"] as const;

const QUARTER_ORDER = ["Winter", "Spring", "Summer", "Fall"];

const termKey = (term: string) => {
  const [quarter, year] = term.split(" ");
  return Number(year) * 10 + QUARTER_ORDER.indexOf(quarter);
};

/** All quarters, newest first. */
export function loadTerms(): Term[] {
  const files = import.meta.glob<{ default: { term: string; projects: Project[] } }>(
    "../data/projects/*.json",
    { eager: true },
  );
  return Object.entries(files)
    .map(([path, mod]) => ({
      term: mod.default.term,
      slug: path.split("/").pop()!.replace(/\.json$/, ""),
      projects: mod.default.projects,
    }))
    .sort((a, b) => termKey(b.term) - termKey(a.term));
}

// Card colours per division (from tailwind.config.cjs).
export const DIVISION_STYLES: Record<string, { panel: string; chip: string }> = {
  Blog: { panel: "bg-secondary text-slate-900", chip: "bg-secondary/25 text-secondary-dark" },
  Consulting: { panel: "bg-primary text-white", chip: "bg-primary/15 text-primary-dark" },
  Learn: { panel: "bg-tertiary text-white", chip: "bg-tertiary/25 text-tertiary-dark" },
  Research: { panel: "bg-quaternary text-slate-900", chip: "bg-quaternary/25 text-quaternary-dark" },
};

export const FALLBACK_STYLE = { panel: "bg-slate-700 text-white", chip: "bg-slate-100 text-slate-700" };
