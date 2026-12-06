/** Short, friendly names for new agents. Ones already used by an agent or a staff member are left out. */
const POOL = ["Hana", "Alya", "Mira", "Dania", "Laila", "Aina", "Safiya", "Irdina", "Zara", "Maya", "Tiara", "Qaseh", "Suri", "Dahlia", "Melur", "Intan", "Damia", "Raisya", "Husna", "Kasih"];

export function suggestAgentNames(taken: string[], count = 6): string[] {
  const used = new Set(taken.flatMap((t) => t.toLowerCase().split(/\s+/)));
  return POOL.filter((n) => !used.has(n.toLowerCase())).slice(0, count);
}
