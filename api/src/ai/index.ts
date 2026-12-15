import { config } from '../config.js';
import { demo } from './demo.js';
import { createLlm } from './llm.js';
import type { AI } from './types.js';

let current: AI = config.ai.provider === 'demo' ? demo : createLlm();

export const ai = () => current;

/** Lets tests script what the model says, including lies. */
export const replaceAi = (next: AI) => {
  current = next;
};
