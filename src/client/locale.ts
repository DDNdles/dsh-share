export function flattenDictionary(
  source: Record<string, unknown>,
  prefix = '',
  target: Record<string, string> = {},
): Record<string, string> {
  for (const [key, value] of Object.entries(source)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') {
      target[fullKey] = value;
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      flattenDictionary(value as Record<string, unknown>, fullKey, target);
    }
  }
  return target;
}
