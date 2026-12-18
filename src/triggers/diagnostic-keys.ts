// Pure logic for "which problems are new?", kept free of the vscode module so it can be unit tested
// with plain node (npm test).

export type Problem = {
  file: string; // the document's URI as a string
  source?: string;
  code?: string | number;
  message: string;
};

/**
 * Identity of a problem across snapshots. Deliberately has no line number: inserting or deleting a
 * line above an existing error moves it without making it a new problem.
 */
export const problemKey = (p: Problem): string =>
  [p.file, p.source ?? "", p.code ?? "", p.message].join("|");

/**
 * Keys every problem. Identical problems in one file (same message, source and code) are told apart
 * by an occurrence index, so a second copy of an error still counts as new.
 */
export const keyProblems = <T extends Problem>(problems: Iterable<T>): Map<string, T> => {
  const seen = new Map<string, number>();
  const keyed = new Map<string, T>();
  for (const p of problems) {
    const base = problemKey(p);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    keyed.set(`${base}#${n}`, p);
  }
  return keyed;
};

/**
 * Remembers the problems of the previous check and reports the new ones.
 *
 * The first problems of a file we haven't looked at yet are seeded (remembered without being
 * reported) while `seedUnseenFiles` is true. That is the startup window: language servers report
 * their existing problems after activation, and those must not boom on the first save.
 */
export const createTracker = <T extends Problem>() => {
  let known = new Set<string>();
  const files = new Set<string>();
  return {
    /** Records the current problems as already known, and their files as observed. */
    seed: (problems: Iterable<T>): void => {
      const keyed = keyProblems(problems);
      known = new Set(keyed.keys());
      for (const p of keyed.values()) files.add(p.file);
    },
    /** Returns the problems that weren't there at the previous check, then remembers the current ones. */
    update: (problems: Iterable<T>, { seedUnseenFiles = false }: { seedUnseenFiles?: boolean } = {}): T[] => {
      const keyed = keyProblems(problems);
      const fresh: T[] = [];
      for (const [key, p] of keyed) {
        if (known.has(key)) continue;
        if (seedUnseenFiles && !files.has(p.file)) continue;
        fresh.push(p);
      }
      known = new Set(keyed.keys());
      for (const p of keyed.values()) files.add(p.file);
      return fresh;
    },
  };
};
