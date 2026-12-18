export function searchId(query: string): number | undefined {
  const match = /^(?:id\s*:?\s*)?[#№]?\s*(\d+)$/i.exec(query.trim());
  if (!match) return undefined;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) ? id : undefined;
}
