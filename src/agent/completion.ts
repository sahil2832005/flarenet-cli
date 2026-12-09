// Shared completion detection used by all providers.
// The system prompt asks for NORMALIZATION_COMPLETE but LLMs don't always
// follow that exactly — these fallbacks catch natural language equivalents.

const DONE_SIGNALS = [
  /NORMALIZATION_COMPLETE/,
  /all issues (?:have been |are now )?fixed/i,
  /all (?:critical )?issues? (?:have been |are now )?resolved/i,
  /normalization (?:is )?complete/i,
  /codebase is (?:now )?(?:ready|normalized|flarenet-ready)/i,
  // "all changes made/applied/completed" — excluded: too broad, matches negations like
  // "not all changes have been applied yet". The patterns above cover real completion signals.
];

export function isCompletionSignal(text: string): boolean {
  return DONE_SIGNALS.some(re => re.test(text));
}
