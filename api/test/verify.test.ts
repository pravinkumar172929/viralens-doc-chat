import { describe, expect, test } from 'vitest';
import type { Passage } from '../src/chat/retrieve.js';
import { checkClaim, locate, numbersIn } from '../src/chat/verify.js';

const passage = (over: Partial<Passage>): Passage => ({
  id: 'c1', versionId: 'v1', documentId: 'd1', documentName: 'Agreement.pdf', versionNo: 1,
  kind: 'text', heading: '2. Fees', context: '', content: '', pages: [], ...over,
});
const text = passage({
  content: 'Either party may end it early by giving 90 days written notice.\nInvoices are due within 30 days.',
  pages: [{ offset: 0, page: 3 }, { offset: 64, page: 4 }],
});
const table = passage({
  kind: 'table',
  context: 'Table 1. Fees in 2026\nColumns: Plan | Monthly fee | Uptime',
  content: 'Plan: Standard | Monthly fee: $1,200 | Uptime: 99.5%\nPlan: Enterprise | Monthly fee: $8,750 | Uptime: 99.95%',
  pages: [{ offset: 0, page: 7 }],
});
const check = (claim: string, quote: string, p = text, question = '') =>
  checkClaim({ text: claim, evidence: [{ source: 'S1', quote }] }, new Map([['S1', p]]), question);

describe('quotes', () => {
  test('an exact quote is found, with the page it is on', () => {
    expect(locate('Invoices are due within 30 days.', text)).toMatchObject({ page: 4, quote: 'Invoices are due within 30 days.' });
    expect(locate('giving  90 days\nwritten notice', text)).toMatchObject({ page: 3, quote: 'giving 90 days written notice' });
  });
  test('an invented or altered quote is not', () => {
    expect(locate('giving 60 days written notice', text)).toBeNull();
    expect(locate('Either party may end it at any time', text)).toBeNull();
    expect(locate('30', text)).toBeNull();
  });
  test('a number cannot be cut in half', () => {
    expect(locate('Monthly fee: $8,75', table)).toBeNull();
    expect(locate('Uptime: 99.9', table)).toBeNull();
  });
  test('table cells must come from one row', () => {
    expect(locate('Plan: Enterprise | Uptime: 99.95%', table)).toMatchObject({
      page: 7,
      quote: 'Plan: Enterprise | Monthly fee: $8,750 | Uptime: 99.95%',
    });
    expect(locate('Plan: Standard | Uptime: 99.95%', table)).toBeNull();
  });
});

describe('claims', () => {
  test('supported claims pass', () => {
    expect(check('You must give 90 days notice.', 'giving 90 days written notice')).not.toBeNull();
    expect(check('In 2026 the Enterprise fee is $8750.', 'Plan: Enterprise | Monthly fee: $8,750', table)).not.toBeNull();
  });
  test('a number that is not in the quote fails, even with a genuine quote', () => {
    expect(check('You must give 60 days notice.', 'giving 90 days written notice')).toBeNull();
    // The right row, but the figure is from a cell the quote does not show.
    expect(check('The Enterprise fee is $8,750.', 'Plan: Enterprise | Uptime: 99.95%', table)).toBeNull();
  });
  test('a number from the question may be repeated', () => {
    expect(check('No, it is 90 days, not 60.', 'giving 90 days written notice', text, 'Is notice 60 days?')).not.toBeNull();
  });
  test('claims with no evidence or an unknown source fail', () => {
    expect(checkClaim({ text: 'Trust me.', evidence: [] }, new Map(), '')).toBeNull();
    expect(checkClaim({ text: 'Trust me.', evidence: [{ source: 'S9', quote: 'anything at all' }] }, new Map(), '')).toBeNull();
  });
});

test('numbers are compared by value, not by spelling', () => {
  expect(numbersIn('1,200 and 1200.00 and 01200')).toEqual(new Set(['1200']));
  expect(numbersIn('₹1,20,000')).toEqual(new Set(['120000']));
  expect(numbersIn('3.5% on 1 March 2026.')).toEqual(new Set(['3.5', '1', '2026']));
});
