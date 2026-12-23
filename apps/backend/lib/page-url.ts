/**
 * A page URL that is safe to write to GitHub or an intake event: scheme, host and path only. Query,
 * fragment and credentials can carry reset tokens and session ids. Empty when the value is not a URL
 * with a host, because what cannot be parsed cannot be shown to be free of them.
 */
export function sanitizePageUrl(raw: unknown): string {
  if (typeof raw !== "string") return "";
  try {
    const { protocol, host, pathname } = new URL(raw);
    return host ? `${protocol}//${host}${pathname}` : "";
  } catch {
    return "";
  }
}

/** The same for every URL inside a stored `Title (url) -> Title (url)` navigation summary. */
export function sanitizeUrlsInText(text: string): string {
  return text.replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, (match) =>
    match.endsWith(")") ? `${sanitizePageUrl(match.slice(0, -1))})` : sanitizePageUrl(match),
  );
}
