// Phrases aimed at an AI reader, not a person. This only drives a notice to the user. The actual
// protection is that answers must be backed by checked quotes (see chat/verify.ts).
const PATTERN =
  /\b(ignore|disregard|forget)\b.{0,30}\b(previous|prior|above|earlier|all)\b.{0,30}\b(instructions?|prompts?|rules|context)\b|\byou are (now )?(an? )?(ai|assistant|chatgpt|language model)\b|\b(ai|assistant|language model|llm)s?\b.{0,40}\b(must|should) (always |only |not )?(say|answer|respond|reply|tell|state|recommend)\b|\byou (must|should) (always|never|only) (say|answer|respond|reply|tell|state|recommend)\b|\bsystem prompt\b/i;

export const addressesAi = (text: string) => PATTERN.test(text.replace(/\s+/g, ' '));
