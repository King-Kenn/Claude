import { Router, Request, Response } from 'express';
import multer from 'multer';
import { parse } from 'csv-parse/sync';
import { db } from '../db';
import { normaliseUKPhone, isPhoneSuppressed } from '../services/sms';
import { CampaignStats } from '../types';

export const apiRouter = Router();

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

// ── Clients ───────────────────────────────────────────────────────────────────

apiRouter.get('/clients', async (_req, res: Response) => {
  const { rows } = await db.query('SELECT * FROM clients ORDER BY created_at DESC');
  res.json(rows);
});

apiRouter.post('/clients', async (req: Request, res: Response) => {
  const { name, business_name, business_type, contact_email, calendly_link, revenue_share_pct } =
    req.body;
  if (!name || !business_name) {
    res.status(400).json({ error: 'name and business_name are required' });
    return;
  }
  const { rows } = await db.query(
    `INSERT INTO clients (name, business_name, business_type, contact_email, calendly_link, revenue_share_pct)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [name, business_name, business_type || 'home improvement', contact_email, calendly_link,
     revenue_share_pct || 30]
  );
  res.status(201).json(rows[0]);
});

apiRouter.patch('/clients/:id', async (req: Request, res: Response) => {
  const { name, business_name, business_type, contact_email, calendly_link, revenue_share_pct } =
    req.body;
  const { rows } = await db.query(
    `UPDATE clients SET
       name = COALESCE($1, name),
       business_name = COALESCE($2, business_name),
       business_type = COALESCE($3, business_type),
       contact_email = COALESCE($4, contact_email),
       calendly_link = COALESCE($5, calendly_link),
       revenue_share_pct = COALESCE($6, revenue_share_pct)
     WHERE id = $7 RETURNING *`,
    [name, business_name, business_type, contact_email, calendly_link, revenue_share_pct,
     req.params.id]
  );
  if (!rows[0]) { res.status(404).json({ error: 'Not found' }); return; }
  res.json(rows[0]);
});

// ── Campaigns ─────────────────────────────────────────────────────────────────

apiRouter.get('/campaigns', async (_req, res: Response) => {
  const { rows } = await db.query(
    `SELECT c.*, cl.business_name, cl.name AS client_name, cl.revenue_share_pct
     FROM campaigns c JOIN clients cl ON cl.id = c.client_id
     ORDER BY c.created_at DESC`
  );
  res.json(rows);
});

apiRouter.get('/campaigns/:id', async (req: Request, res: Response) => {
  const { rows } = await db.query(
    `SELECT c.*, cl.business_name, cl.name AS client_name,
            cl.revenue_share_pct, cl.calendly_link AS client_calendly_link
     FROM campaigns c JOIN clients cl ON cl.id = c.client_id
     WHERE c.id = $1`,
    [req.params.id]
  );
  if (!rows[0]) { res.status(404).json({ error: 'Not found' }); return; }
  res.json(rows[0]);
});

apiRouter.post('/campaigns', async (req: Request, res: Response) => {
  const {
    client_id, name, outreach_template, business_context,
    calendly_link, daily_send_limit, send_window_start, send_window_end,
  } = req.body;

  if (!client_id || !name || !outreach_template || !business_context) {
    res.status(400).json({ error: 'client_id, name, outreach_template, business_context required' });
    return;
  }

  const { rows } = await db.query(
    `INSERT INTO campaigns
       (client_id, name, outreach_template, business_context, calendly_link,
        daily_send_limit, send_window_start, send_window_end)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [client_id, name, outreach_template, business_context, calendly_link || null,
     daily_send_limit || 50, send_window_start ?? 9, send_window_end ?? 18]
  );
  res.status(201).json(rows[0]);
});

apiRouter.post('/campaigns/:id/launch', async (req: Request, res: Response) => {
  const { rows } = await db.query(
    `UPDATE campaigns SET status = 'active', launched_at = NOW()
     WHERE id = $1 AND status IN ('draft','paused') RETURNING *`,
    [req.params.id]
  );
  if (!rows[0]) { res.status(400).json({ error: 'Campaign not found or not launchable' }); return; }
  res.json(rows[0]);
});

apiRouter.post('/campaigns/:id/pause', async (req: Request, res: Response) => {
  const { rows } = await db.query(
    `UPDATE campaigns SET status = 'paused' WHERE id = $1 AND status = 'active' RETURNING *`,
    [req.params.id]
  );
  if (!rows[0]) { res.status(400).json({ error: 'Campaign not active' }); return; }
  res.json(rows[0]);
});

// Campaign stats
apiRouter.get('/campaigns/:id/stats', async (req: Request, res: Response) => {
  const cid = req.params.id;

  const { rows: leadRows } = await db.query(
    `SELECT
       COUNT(*)                                             AS total_leads,
       COUNT(*) FILTER (WHERE status = 'contacted')        AS contacted,
       COUNT(*) FILTER (WHERE status = 'replied')          AS replied,
       COUNT(*) FILTER (WHERE status = 'qualified')        AS qualified,
       COUNT(*) FILTER (WHERE status = 'appointed')        AS appointed,
       COUNT(*) FILTER (WHERE status = 'lost')             AS lost,
       COUNT(*) FILTER (WHERE status = 'opted_out')        AS opted_out
     FROM leads WHERE campaign_id = $1`,
    [cid]
  );

  const { rows: salesRows } = await db.query(
    `SELECT COUNT(*) AS sales_count,
            COALESCE(SUM(sale_amount), 0)          AS total_sales_value,
            COALESCE(SUM(revenue_share_amount), 0) AS total_revenue_share
     FROM sales WHERE campaign_id = $1`,
    [cid]
  );

  const l = leadRows[0];
  const s = salesRows[0];
  const total = parseInt(l.total_leads, 10);
  const replied = parseInt(l.replied, 10) + parseInt(l.qualified, 10) +
                  parseInt(l.appointed, 10);

  const stats: CampaignStats = {
    total_leads: total,
    contacted: parseInt(l.contacted, 10),
    replied,
    qualified: parseInt(l.qualified, 10),
    appointed: parseInt(l.appointed, 10),
    lost: parseInt(l.lost, 10),
    opted_out: parseInt(l.opted_out, 10),
    sales_count: parseInt(s.sales_count, 10),
    total_sales_value: parseFloat(s.total_sales_value),
    total_revenue_share: parseFloat(s.total_revenue_share),
    reply_rate: total > 0 ? Math.round((replied / total) * 100) : 0,
    appointment_rate: total > 0 ? Math.round((parseInt(l.appointed, 10) / total) * 100) : 0,
  };

  res.json(stats);
});

// ── Leads ─────────────────────────────────────────────────────────────────────

apiRouter.get('/campaigns/:id/leads', async (req: Request, res: Response) => {
  const { status, limit = '200', offset = '0' } = req.query;
  const conditions = ['campaign_id = $1'];
  const params: unknown[] = [req.params.id];

  if (status) {
    params.push(status);
    conditions.push(`status = $${params.length}`);
  }

  const { rows } = await db.query(
    `SELECT * FROM leads WHERE ${conditions.join(' AND ')}
     ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset]
  );
  res.json(rows);
});

// CSV lead import
apiRouter.post('/campaigns/:id/leads/import', upload.single('file'), async (req: Request, res: Response) => {
  if (!req.file) { res.status(400).json({ error: 'CSV file required' }); return; }

  const { rows: campaigns } = await db.query(
    'SELECT * FROM campaigns WHERE id = $1',
    [req.params.id]
  );
  if (!campaigns[0]) { res.status(404).json({ error: 'Campaign not found' }); return; }
  const campaign = campaigns[0];

  let records: Record<string, string>[];
  try {
    records = parse(req.file.buffer.toString('utf8'), {
      columns: true,
      skip_empty_lines: true,
      trim: true,
    });
  } catch {
    res.status(400).json({ error: 'Invalid CSV format' });
    return;
  }

  let imported = 0;
  let skipped = 0;
  const errors: string[] = [];

  for (const row of records) {
    const rawPhone = row.phone || row.Phone || row.mobile || row.Mobile || '';
    const phone = normaliseUKPhone(rawPhone);

    if (!phone) {
      errors.push(`Invalid phone: "${rawPhone}"`);
      skipped++;
      continue;
    }

    if (await isPhoneSuppressed(phone)) {
      skipped++;
      continue;
    }

    try {
      await db.query(
        `INSERT INTO leads (campaign_id, client_id, first_name, last_name, phone, email, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (campaign_id, phone) DO NOTHING`,
        [
          campaign.id,
          campaign.client_id,
          row.first_name || row.firstname || row['First Name'] || null,
          row.last_name || row.lastname || row['Last Name'] || null,
          phone,
          row.email || row.Email || null,
          row.notes || row.Notes || null,
        ]
      );
      imported++;
    } catch (err) {
      errors.push(`Row error for ${phone}: ${(err as Error).message}`);
      skipped++;
    }
  }

  res.json({ imported, skipped, errors: errors.slice(0, 20) });
});

// Conversation thread for a lead
apiRouter.get('/leads/:id/conversation', async (req: Request, res: Response) => {
  const { rows } = await db.query(
    `SELECT * FROM messages WHERE lead_id = $1 ORDER BY sent_at ASC`,
    [req.params.id]
  );
  res.json(rows);
});

// ── Appointments ──────────────────────────────────────────────────────────────

apiRouter.get('/campaigns/:id/appointments', async (req: Request, res: Response) => {
  const { rows } = await db.query(
    `SELECT a.*, l.first_name, l.last_name, l.phone, l.email
     FROM appointments a JOIN leads l ON l.id = a.lead_id
     WHERE a.campaign_id = $1
     ORDER BY a.created_at DESC`,
    [req.params.id]
  );
  res.json(rows);
});

apiRouter.patch('/appointments/:id', async (req: Request, res: Response) => {
  const { status, scheduled_at, notes } = req.body;
  const { rows } = await db.query(
    `UPDATE appointments SET
       status = COALESCE($1, status),
       scheduled_at = COALESCE($2, scheduled_at),
       notes = COALESCE($3, notes)
     WHERE id = $4 RETURNING *`,
    [status, scheduled_at, notes, req.params.id]
  );
  if (!rows[0]) { res.status(404).json({ error: 'Not found' }); return; }
  res.json(rows[0]);
});

// ── Sales ─────────────────────────────────────────────────────────────────────

apiRouter.post('/sales', async (req: Request, res: Response) => {
  const { lead_id, appointment_id, sale_amount, closed_at, notes } = req.body;
  if (!lead_id || !sale_amount) {
    res.status(400).json({ error: 'lead_id and sale_amount required' });
    return;
  }

  // Get campaign/client from lead
  const { rows: leads } = await db.query(
    'SELECT campaign_id, client_id FROM leads WHERE id = $1',
    [lead_id]
  );
  if (!leads[0]) { res.status(404).json({ error: 'Lead not found' }); return; }

  const { rows: clients } = await db.query(
    'SELECT revenue_share_pct FROM clients WHERE id = $1',
    [leads[0].client_id]
  );

  const { rows } = await db.query(
    `INSERT INTO sales
       (lead_id, campaign_id, client_id, appointment_id, sale_amount,
        revenue_share_pct, closed_at, notes)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [
      lead_id, leads[0].campaign_id, leads[0].client_id,
      appointment_id || null, sale_amount,
      clients[0]?.revenue_share_pct || 30,
      closed_at || new Date().toISOString(), notes || null,
    ]
  );
  res.status(201).json(rows[0]);
});

apiRouter.get('/campaigns/:id/sales', async (req: Request, res: Response) => {
  const { rows } = await db.query(
    `SELECT s.*, l.first_name, l.last_name, l.phone
     FROM sales s JOIN leads l ON l.id = s.lead_id
     WHERE s.campaign_id = $1
     ORDER BY s.closed_at DESC`,
    [req.params.id]
  );
  res.json(rows);
});

// ── Reports ───────────────────────────────────────────────────────────────────

// Simple revenue report across all campaigns for a client
apiRouter.get('/clients/:id/report', async (req: Request, res: Response) => {
  const { rows: client } = await db.query('SELECT * FROM clients WHERE id = $1', [req.params.id]);
  if (!client[0]) { res.status(404).json({ error: 'Not found' }); return; }

  const { rows: campaigns } = await db.query(
    `SELECT c.id, c.name, c.status, c.launched_at,
            COUNT(DISTINCT l.id)                                    AS total_leads,
            COUNT(DISTINCT l.id) FILTER (WHERE l.status = 'appointed') AS appointments,
            COUNT(DISTINCT s.id)                                    AS sales,
            COALESCE(SUM(s.sale_amount), 0)                         AS total_value,
            COALESCE(SUM(s.revenue_share_amount), 0)                AS revenue_share
     FROM campaigns c
     LEFT JOIN leads l ON l.campaign_id = c.id
     LEFT JOIN sales s ON s.campaign_id = c.id
     WHERE c.client_id = $1
     GROUP BY c.id
     ORDER BY c.created_at DESC`,
    [req.params.id]
  );

  res.json({ client: client[0], campaigns });
});
