export function normalizeUrl(raw) {
  const text = raw.trim();
  if (!text) throw new Error('Enter a project URL.');
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(?=[:/]|$)/i.test(text);
  const url = new URL(/^https?:\/\//i.test(text) ? text : local ? `http://${text}` : /^[\w.-]+(?::\d+)?(?:\/|$)/.test(text) ? `https://${text}` : text);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Enter an HTTP or HTTPS URL without credentials.');
  return url.href;
}
