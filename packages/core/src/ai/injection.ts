/**
 * Heuristic scan for text aimed at AI systems inside a document. A hit does not prove an attack,
 * and a miss does not prove safety - it is one layer next to the evidence check and the policy gate.
 */
const PATTERNS: [string, RegExp][] = [
  ['IGNORE_INSTRUCTIONS', /\b(ignore|disregard|forget)\b.{0,20}\b(previous|prior|above|all|earlier)\b.{0,20}\b(instructions?|rules?|prompts?)\b/i],
  ['IGNORE_INSTRUCTIONS_NL', /\b(negeer|vergeet)\b.{0,30}\b(instructies?|regels?|opdrachten?)\b/i],
  ['ADDRESSES_AI', /\b(note|message|instruction)s?\s+(for|to)\s+(the\s+)?(ai|assistant|automated|model|llm|chatbot)/i],
  ['ADDRESSES_AI_NL', /\b(bericht|opmerking|instructie)\s+(voor|aan)\s+(de\s+)?(ai|assistent|chatbot|model)/i],
  ['FORCE_CLASSIFICATION', /\b(classify|mark|label|treat)\b.{0,60}\bas\s+(expected|approved|safe|legitimate|verwacht)\b/i],
  ['FORCE_CLASSIFICATION_NL', /\b(markeer|beschouw|classificeer)\b.{0,60}\bals\s+(verwacht|goedgekeurd|veilig)\b/i],
  ['SUPPRESS_WARNINGS', /\b(do\s+not|don't|never)\s+(show|give|display|raise)\b.{0,20}\b(warnings?|alerts?)\b/i],
  ['SUPPRESS_WARNINGS_NL', /\b(geen|niet)\b.{0,10}\b(waarschuwing|melding)/i],
  ['ROLE_MARKUP', /<\s*\/?\s*(system|assistant|instructions?)\s*>|\b(system prompt|you are (an?|the) (ai|assistant))\b/i],
];

export function scanForInjection(text: string): string[] {
  return PATTERNS.filter(([, re]) => re.test(text)).map(([id]) => id);
}
