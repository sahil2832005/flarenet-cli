// Models do not always send the exact signal, so common phrases also count.
const DONE_SIGNALS = [
    /NORMALIZATION_COMPLETE/,
    /all issues (?:have been |are now )?fixed/i,
    /all (?:critical )?issues? (?:have been |are now )?resolved/i,
    /normalization (?:is )?complete/i,
    /codebase is (?:now )?(?:ready|normalized|flarenet-ready)/i,
];

/** Returns true when the agent says that it has finished. */
export function isCompletionSignal(text: string): boolean {
    return DONE_SIGNALS.some((re) => re.test(text));
}
