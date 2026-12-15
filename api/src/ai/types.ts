/** A passage as the model sees it. */
export interface Source {
  id: string; // "S1"
  document: string;
  heading: string;
  context: string;
  content: string;
}

export interface Plan {
  /** The question rewritten to stand alone, with "it" and "that plan" filled in from the chat. */
  question: string;
  searches: string[];
  /** "overview" = about a document as a whole (summaries), where searching for passages fails. */
  mode: 'lookup' | 'overview';
}

export interface DraftClaim {
  text: string;
  evidence: { source: string; quote: string }[];
}

export interface Draft {
  claims: DraftClaim[];
  coverage: 'full' | 'partial' | 'none';
}

export interface Turn {
  role: 'user' | 'assistant';
  text: string;
}

export interface AI {
  embeddingModel: string;
  embed(texts: string[]): Promise<number[][]>;
  plan(question: string, history: Turn[], documents: string[]): Promise<Plan>;
  answer(question: string, sources: Source[], mode: Plan['mode']): Promise<Draft>;
  /** For each claim: does its evidence really say this? */
  verify(claims: { text: string; evidence: string[] }[]): Promise<boolean[]>;
}
