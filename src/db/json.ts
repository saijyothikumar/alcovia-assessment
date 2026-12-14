export function parseJsonColumn<T>(val: T | string): T {
  let current: unknown = val;
  for (let i = 0; i < 2; i++) {
    if (typeof current === 'string') {
      current = JSON.parse(current);
    } else {
      break;
    }
  }
  return current as T;
}
