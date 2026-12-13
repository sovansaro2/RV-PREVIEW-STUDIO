export function refreshSummary(web, count) {
  if (!web && count === 0) return 'No open preview to refresh';
  return `Refresh requested · ${web ? 'web preview + ' : ''}${count} native window(s) · page not verified`;
}
