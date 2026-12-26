/**
 * #660: the letter a group's badge shows.
 *
 * The badge is one character, and it used to be `group_name.charAt(0).toUpperCase()`. For a name that
 * starts with a tag that is the tag's punctuation: `[AUDIT] UI audit 2026-12-12` produced a lone `[`,
 * and a lone `[` in an RTL paragraph is a mirrored character, so the badge painted `]` - a stray
 * bracket at the row's edge that reads as a rendering fault rather than as an initial.
 *
 * This is a decision, not a bug fix with one right answer. The rule: a leading bracketed prefix is a
 * tag rather than the name, so `[AUDIT] UI audit` shows `U`; then the first letter or digit, skipping
 * punctuation and whitespace; and if the name carries none of those, its first character, so the badge
 * is never empty for a name that is not empty.
 */
export function groupBadgeLetter(name: string | null | undefined): string {
  const value = (name ?? "").trim();
  if (!value) return "";

  // Strip leading bracketed prefixes, repeatedly, so `[A] (B) Name` also lands on `N`.
  let rest = value;
  for (;;) {
    const stripped = rest.replace(/^[^\p{L}\p{N}]*[([{][^)\]}]*(?:[)\]}])\s*/u, "");
    if (stripped === rest || !stripped) break;
    rest = stripped;
  }

  const firstLetter = (text: string) => [...text].find((character) => /[\p{L}\p{N}]/u.test(character));
  // A name that is only a tag still needs a badge: fall back to the tag's own first letter, then to the
  // first character of the name as written.
  const chosen = firstLetter(rest) ?? firstLetter(value) ?? rest.charAt(0) ?? value.charAt(0);
  return (chosen ?? "").toUpperCase();
}
