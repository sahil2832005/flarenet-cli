/** Returns true for a JSON object, and false for a list, a text and null. */
export function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Returns true for a text. */
export function isText(value: unknown): value is string {
    return typeof value === 'string';
}
