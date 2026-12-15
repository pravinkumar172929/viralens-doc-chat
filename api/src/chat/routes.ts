import { Router } from 'express';
import { z } from 'zod';
import { currentUser } from '../auth/sessions.js';
import { config } from '../config.js';
import { perUser } from '../lib/limits.js';
import * as store from './store.js';

const Question = z.object({
  question: z
    .string()
    .trim()
    .min(1, 'Type a question first.')
    .max(config.limits.questionChars, `Keep the question under ${config.limits.questionChars} characters.`),
  conversationId: z.uuid().optional(),
  documentIds: z.array(z.uuid()).max(config.limits.documentsPerUser).optional(),
});
const Id = z.uuid('Not found.');

export const chatRoutes = Router();

chatRoutes.post('/ask', perUser(60, 15), async (req, res) => {
  res.json(await store.ask(currentUser(res).id, Question.parse(req.body)));
});
chatRoutes.get('/', async (_req, res) => {
  res.json(await store.listConversations(currentUser(res).id));
});
chatRoutes.get('/:id', async (req, res) => {
  res.json(await store.readMessages(currentUser(res).id, Id.parse(req.params.id)));
});
chatRoutes.delete('/:id', async (req, res) => {
  await store.deleteConversation(currentUser(res).id, Id.parse(req.params.id));
  res.status(204).end();
});
