export function normalizeUrl(raw) {
  const text = raw.trim();
  if (!text) throw new Error('Enter a project URL.');
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(?=[:/]|$)/i.test(text);
  let url;
  try { url = new URL(/^https?:\/\//i.test(text) ? text : local ? `http://${text}` : /^[\w.-]+(?::\d+)?(?:\/|$)/.test(text) ? `https://${text}` : text); } catch { throw new Error('Enter a valid HTTP or HTTPS URL, including a valid port.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Enter an HTTP or HTTPS URL without credentials.');
  return url.href;
}
