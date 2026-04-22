import { Router, Request, Response } from 'express';
import { db } from '../db';
import { sendSMS, isOptOut, recordOptOut } from '../services/sms';
import { generateReply, getConversationHistory, applyIntent } from '../services/conversation';
import { Lead, Campaign, Client, Message } from '../types';

export const webhookRouter = Router();

// Twilio sends POST to /webhooks/twilio/inbound on every inbound SMS.
// Configure this URL in the Twilio console for your phone number.
webhookRouter.post('/twilio/inbound', async (req: Request, res: Response) => {
  // Twilio expects a 200 with TwiML or empty body; we reply immediately.
  res.status(200).set('Content-Type', 'text/xml').send('<Response/>');

  const from: string = req.body.From;
  const body: string = (req.body.Body || '').trim();

  if (!from || !body) return;

  // Log the inbound message regardless
  console.log(`[webhook] Inbound SMS from ${from}: "${body}"`);

  // PECR opt-out check — must process immediately
  if (isOptOut(body)) {
    await recordOptOut(from);
    console.log(`[webhook] Opt-out recorded for ${from}`);
    return;
  }

  // Find the active lead for this phone number
  const { rows: leads } = await db.query<Lead>(
    `SELECT l.* FROM leads l
     JOIN campaigns c ON c.id = l.campaign_id
     WHERE l.phone = $1
       AND l.opted_out = FALSE
       AND l.status NOT IN ('lost', 'opted_out')
       AND c.status = 'active'
     ORDER BY l.contacted_at DESC NULLS LAST
     LIMIT 1`,
    [from]
  );

  if (leads.length === 0) {
    console.log(`[webhook] No active lead found for ${from} — ignoring`);
    return;
  }

  const lead = leads[0];

  // Store inbound message
  await db.query(
    `INSERT INTO messages (lead_id, campaign_id, direction, body)
     VALUES ($1, $2, 'inbound', $3)`,
    [lead.id, lead.campaign_id, body]
  );

  // Update status to replied if still at contacted
  if (lead.status === 'contacted') {
    await db.query(
      `UPDATE leads SET status = 'replied', replied_at = NOW() WHERE id = $1`,
      [lead.id]
    );
    lead.status = 'replied';
  }

  // Fetch campaign and client context
  const { rows: campaigns } = await db.query<Campaign>(
    'SELECT * FROM campaigns WHERE id = $1',
    [lead.campaign_id]
  );
  const { rows: clients } = await db.query<Client>(
    'SELECT * FROM clients WHERE id = $1',
    [lead.client_id]
  );

  if (!campaigns[0] || !clients[0]) {
    console.error(`[webhook] Missing campaign/client for lead ${lead.id}`);
    return;
  }

  const campaign = campaigns[0];
  const client = clients[0];

  // Don't auto-reply if campaign is paused/complete or lead needs human
  if (campaign.status !== 'active') return;

  // Get full conversation history (including the message we just inserted)
  const history = await getConversationHistory(lead.id);

  // Generate AI reply
  let aiResponse;
  try {
    aiResponse = await generateReply(lead, campaign, client, history);
  } catch (err) {
    console.error(`[webhook] AI generation failed for lead ${lead.id}:`, err);
    return;
  }

  console.log(
    `[webhook] AI intent="${aiResponse.intent}" for lead ${lead.id}: ${aiResponse.internal_note}`
  );

  // Don't send if opted out or not interested (AI caught it)
  if (aiResponse.intent === 'opted_out') {
    await recordOptOut(lead.phone);
    return;
  }
  if (aiResponse.intent === 'not_interested') {
    await applyIntent(lead, aiResponse.intent, campaign, client);
    return;
  }

  // Send the AI-generated reply
  try {
    await sendSMS(lead.phone, aiResponse.sms, lead.id, campaign.id);
  } catch (err) {
    console.error(`[webhook] Failed to send reply to ${lead.phone}:`, err);
    return;
  }

  // Apply status transitions
  await applyIntent(lead, aiResponse.intent, campaign, client);
});
