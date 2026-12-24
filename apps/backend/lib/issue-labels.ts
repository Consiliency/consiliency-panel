/** Label families the process route sets itself; a formatter may not add to or contradict them. */
const CONTRACT_FAMILIES = ["source:", "target:", "pipeline-intake:"];

/**
 * The proposed labels that exist in the target repo, in the repo's own spelling. GitHub creates any
 * unknown label it is given, so a label a model made up must never reach `issues.create`.
 */
export function keepRepoLabels(proposed: readonly string[], repoLabels: readonly string[]): string[] {
  const known = new Map(repoLabels.map((name) => [name.toLowerCase(), name]));
  const kept = proposed
    .map((name) => known.get(name.trim().toLowerCase()))
    .filter((name): name is string => name !== undefined)
    .filter((name) => !CONTRACT_FAMILIES.some((family) => name.toLowerCase().startsWith(family)));
  return Array.from(new Set(kept));
}
