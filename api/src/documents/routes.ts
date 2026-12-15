import { Router } from 'express';
import multer, { MulterError } from 'multer';
import { z } from 'zod';
import { currentUser } from '../auth/sessions.js';
import { config } from '../config.js';
import { UserError } from '../lib/errors.js';
import { perUser } from '../lib/limits.js';
import * as store from './store.js';

const megabytes = Math.round(config.limits.fileBytes / 1024 / 1024);
const receive = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.limits.fileBytes, files: 1, fields: 5 },
  defParamCharset: 'utf8',
}).single('file');

const Id = z.uuid('Not found.');
const UploadFields = z.object({
  replaces: z.uuid().optional(),
  separate: z.enum(['true', 'false']).optional(),
});

export const documentRoutes = Router();

documentRoutes.get('/', async (_req, res) => {
  res.json(await store.listDocuments(currentUser(res).id));
});

documentRoutes.post(
  '/',
  perUser(120, 60),
  (req, res, next) =>
    receive(req, res, (err: unknown) => {
      if (err instanceof MulterError && err.code === 'LIMIT_FILE_SIZE') {
        return next(new UserError(413, `This file is too large. The limit is ${megabytes} MB.`));
      }
      next(err);
    }),
  async (req, res) => {
    if (!req.file?.size) throw new UserError(400, 'Choose a file to upload.');
    const { replaces, separate } = UploadFields.parse(req.body);
    const filename = req.file.originalname.replace(/[\p{Cc}/\\]/gu, ' ').trim().slice(0, 200) || 'Untitled';
    try {
      const added = await store.addDocument(currentUser(res).id, {
        filename,
        data: req.file.buffer,
        replaces,
        separate: separate === 'true',
      });
      res.status(202).json(added);
    } catch (err) {
      if (!(err instanceof store.PossibleNewVersion)) throw err;
      res.status(409).json({ error: err.message, code: err.code, documentId: err.documentId, documentName: err.documentName });
    }
  },
);

documentRoutes.delete('/:id', async (req, res) => {
  await store.deleteDocument(currentUser(res).id, Id.parse(req.params.id));
  res.status(204).end();
});

documentRoutes.post('/:id/restore-previous', async (req, res) => {
  await store.restorePrevious(currentUser(res).id, Id.parse(req.params.id));
  res.status(204).end();
});

documentRoutes.post('/:id/merge', async (req, res) => {
  res.json(await store.mergeAsNewVersion(currentUser(res).id, Id.parse(req.params.id)));
});

documentRoutes.post('/:id/keep-separate', async (req, res) => {
  await store.keepSeparate(currentUser(res).id, Id.parse(req.params.id));
  res.status(204).end();
});

documentRoutes.get('/files/:versionId', async (req, res) => {
  const file = await store.readFile(currentUser(res).id, Id.parse(req.params.versionId));
  const viewable = file.mime.startsWith('application/pdf') || file.mime.startsWith('text/');
  res.set({
    // Markdown and text are always shown as plain text, never as a page that could run something.
    'Content-Type': file.mime.startsWith('text/') ? 'text/plain; charset=utf-8' : file.mime,
    'Content-Disposition': `${viewable ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
  });
  // The page policy breaks Chrome's PDF viewer, and it protects HTML, which is never sent here.
  res.removeHeader('Content-Security-Policy');
  res.send(file.data);
});

documentRoutes.get('/passages/:chunkId', async (req, res) => {
  res.json(await store.readPassage(currentUser(res).id, Id.parse(req.params.chunkId)));
});
