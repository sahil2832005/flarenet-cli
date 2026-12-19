// Control characters can move the cursor or rewrite what the terminal shows. The others are
// invisible, change the order of the text or start a new line.
const UNSAFE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu;

/** Removes characters that can change the terminal, from text of a project or of a model. */
export function plainText(text: string): string {
    return text.replace(UNSAFE, ' ');
}

/** Does the same for every text inside a JSON value, including the names of its fields. */
export function plainValue<T>(value: T): T {
    if (typeof value === 'string') return plainText(value) as T;
    if (Array.isArray(value)) return value.map(plainValue) as T;
    if (typeof value !== 'object' || value === null) return value;
    const entries = Object.entries(value).map(([key, item]) => [plainText(key), plainValue(item)]);
    return Object.fromEntries(entries) as T;
}
