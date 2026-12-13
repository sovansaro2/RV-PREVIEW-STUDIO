export function projectName(path) { return path.split(/[\\/]+/).filter(Boolean).at(-1) || path; }
