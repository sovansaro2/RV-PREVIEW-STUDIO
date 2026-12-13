export type ConnectionState = 'idle'|'checking'|'opening'|'reachable'|'unchecked'|'native'|'error';
export function connectionMessage(state: ConnectionState): string;
export function connectionError(error: unknown): string;
