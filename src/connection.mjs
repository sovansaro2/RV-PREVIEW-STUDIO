export function connectionMessage(state) {
  switch (state) {
    case 'checking': return 'Checking connection…';
    case 'opening': return 'Opening preview…';
    case 'reachable': return 'Local server reachable · page not verified';
    case 'unchecked': return 'External URL · connection not verified';
    case 'native': return 'Native window opened · page not verified';
    case 'error': return 'Connection or preview error';
    default: return 'Demo preview';
  }
}
export function connectionError(error) {
  const message = String(error instanceof Error ? error.message : error);
  return /Local server is not reachable/i.test(message) ? message + ' Use Retry after starting the server.' : message;
}
