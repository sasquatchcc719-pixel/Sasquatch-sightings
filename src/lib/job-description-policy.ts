/** Old records sometimes stored the finished AI copy as the original note. */
export function originalJobNotes(
  raw: string | null | undefined,
  published: string | null | undefined,
): string {
  const note = raw?.trim() || ''
  return note === published?.trim() ? '' : note
}
