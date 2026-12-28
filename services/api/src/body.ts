/**
 * Prototype-pollution-safe JSON body helpers.
 *
 * `JSON.parse('{"__proto__": {...}}')` creates an own enumerable `"__proto__"`
 * property on the parsed object. Rejecting forbidden keys at the HTTP boundary
 * and reading properties strictly via `Object.hasOwn` guarantees inherited
 * `Object.prototype` members (`toString`, `constructor`, `valueOf`, etc.) are
 * never mistaken for caller-supplied fields.
 */
export const FORBIDDEN_BODY_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const MAX_INSPECTION_DEPTH = 12;

export function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function hasForbiddenBodyKeys(value: unknown, depth = 0): boolean {
  if (depth > MAX_INSPECTION_DEPTH || typeof value !== "object" || value === null) return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenBodyKeys(item, depth + 1));
  }
  if (!isPlainObject(value)) return false;
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_BODY_KEYS.has(key)) return true;
    if (hasForbiddenBodyKeys(value[key], depth + 1)) return true;
  }
  return false;
}

export function ownField(body: unknown, name: string): unknown {
  if (FORBIDDEN_BODY_KEYS.has(name) || !isPlainObject(body)) return undefined;
  return Object.hasOwn(body, name) ? body[name] : undefined;
}
