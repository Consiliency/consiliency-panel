/**
 * A page URL that is safe to write to GitHub or an intake event: scheme, host and path only, or just
 * the path of a relative one. Query, fragment and credentials can carry reset tokens and session ids.
 * Empty for anything else, because what cannot be parsed cannot be shown to be free of them.
 */
export function sanitizePageUrl(raw: unknown): string {
  if (typeof raw !== "string") return "";
  try {
    if (raw.startsWith("/")) {
      const { host, pathname } = new URL(raw, "http://relative.invalid");
      return host === "relative.invalid" ? pathname : `//${host}${pathname}`;
    }
    const { protocol, host, pathname } = new URL(raw);
    return host ? `${protocol}//${host}${pathname}` : "";
  } catch {
    return "";
  }
}

/**
 * The same for the URLs of a stored `Title (url) -> Title (url)` navigation summary. Titles are free
 * text, so where a URL begins is a guess: everything from the first `?` or `#` in a parenthesis to the
 * end of that entry is cut, which may shorten a title but leaves no query or fragment behind.
 */
export function sanitizeUrlsInText(text: string): string {
  return text
    .replace(/(\((?:(?!\) -> )[^?#])*)[?#][\s\S]*?(\)(?= -> |$)|$)/g, "$1$2")
    .replace(/(?:[a-z][a-z0-9+.-]*:)?\/\/\S+/gi, (match) =>
      match.endsWith(")") ? `${sanitizePageUrl(match.slice(0, -1))})` : sanitizePageUrl(match),
    );
}
