import express from 'express';
import path from 'path';
import { webhookRouter } from './routes/webhooks';
import { apiRouter } from './routes/api';

export function createApp() {
  const app = express();

  // Twilio sends URL-encoded POST bodies for webhooks
  app.use('/webhooks', express.urlencoded({ extended: false }));

  // JSON for all API routes
  app.use('/api', express.json());

  // Static dashboard
  app.use(express.static(path.join(__dirname, '..', 'public')));

  // Routes
  app.use('/webhooks', webhookRouter);
  app.use('/api', apiRouter);

  // SPA fallback
  app.get('*', (_req, res) => {
    res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
  });

  return app;
}
