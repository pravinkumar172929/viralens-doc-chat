import { createHash } from 'node:crypto';
import { EMBEDDING_DIMENSIONS } from '../config.js';
import { addressesAi } from '../ingest/instructions.js';
import type { AI } from './types.js';

/**
 * Runs the whole app without an AI key. It matches words and copies sentences: it does not
 * understand anything. Used by the tests and for a first look. The UI says so in a banner.
 */
export const demo: AI = {
  embeddingModel: 'demo-hash-v1',

  async embed(texts) {
    return texts.map((text) => {
      const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
      for (const word of keywords(text)) {
        vector[createHash('md5').update(word).digest().readUInt32LE(0) % EMBEDDING_DIMENSIONS]! += 1;
      }
      const length = Math.hypot(...vector) || 1;
      return length === 1 && !vector.some(Boolean) ? vector.with(0, 1) : vector.map((v) => v / length);
    });
  },

  async plan(question, history) {
    const followUp = /\b(it|its|that|this|they|their|those|these)\b|^(and|what about|how about)\b/i.test(question);
    const before = history.findLast((t) => t.role === 'user')?.text;
    const overview = /\b(summar\w+|overview)\b|what('s| is) (in )?(this|the) (document|file|report)|about\?$/i.test(question);
    return {
      question,
      searches: [followUp && before ? `${before} ${question}` : question],
      mode: overview ? 'overview' : 'lookup',
    };
  },

  async answer(question, sources, mode) {
    const units = sources.flatMap((s) =>
      s.content
        .split(/\n|(?<=[.!?])\s+(?=[A-Z])/)
        .filter((text) => keywords(text).size > 2 && !addressesAi(text))
        .map((text) => ({ source: s.id, text, words: keywords(`${s.document} ${s.heading} ${s.context} ${text}`), own: keywords(text) })),
    );
    const claim = (u: (typeof units)[number]) => ({ text: u.text, evidence: [{ source: u.source, quote: u.text }] });
    if (mode === 'overview') return { claims: units.slice(0, 6).map(claim), coverage: units.length ? 'full' : 'none' };

    const wanted = [...keywords(question)];
    const rarity = new Map(wanted.map((w) => [w, Math.log(1 + units.length / (1 + units.filter((u) => u.own.has(w)).length))]));
    const total = wanted.reduce((sum, w) => sum + rarity.get(w)!, 0) || 1;
    const scored = units
      .map((u) => ({
        u,
        all: wanted.filter((w) => u.words.has(w)).reduce((s, w) => s + rarity.get(w)!, 0) / total,
        own: wanted.filter((w) => u.own.has(w)).reduce((s, w) => s + rarity.get(w)!, 0) / total,
      }))
      .filter((x) => x.all >= 0.7 && x.own >= 0.35)
      .sort((a, b) => b.all + b.own - a.all - a.own);
    const best = scored.filter((x) => x.all + x.own >= 0.95 * (scored[0]!.all + scored[0]!.own)).slice(0, 2);
    return { claims: best.map((x) => claim(x.u)), coverage: best.length ? 'full' : 'none' };
  },

  verify: async (claims) => claims.map(() => true), // every claim is already an exact copy
};

const COMMON = new Set(
  'the a an is are was were be been do does did of to in on at by for from with and or if what which who when where how why much many long can could may must should will would i we our my me you your it its this that these those there have has had not no as per any all about tell give show get us'.split(' '),
);

function keywords(text: string) {
  const words = text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}.,%-]*[\p{L}\p{N}%]|[\p{L}\p{N}]/gu) ?? [];
  return new Set(
    words.filter((w) => !COMMON.has(w)).map((w) => (w.length > 4 ? w.replace(/(ation|ing|ies|ed|es|s|e|y)$/, '') : w)),
  );
}
