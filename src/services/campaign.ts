import { db } from '../db';
import { sendSMS, isPhoneSuppressed } from './sms';
import { Campaign, Lead, Client } from '../types';

// Called by the cron job every 5 minutes.
export async function runOutreachTick(): Promise<void> {
  const { rows: campaigns } = await db.query<Campaign>(
    `SELECT c.*, cl.calendly_link AS client_calendly_link
     FROM campaigns c
     JOIN clients cl ON cl.id = c.client_id
     WHERE c.status = 'active'`
  );

  for (const campaign of campaigns) {
    try {
      await processOutreachForCampaign(campaign);
    } catch (err) {
      console.error(`[campaign] Error processing campaign ${campaign.id}:`, err);
    }
  }
}

async function processOutreachForCampaign(campaign: Campaign): Promise<void> {
  if (!isWithinSendWindow(campaign)) return;

  const sentToday = await countSentToday(campaign.id);
  const remaining = campaign.daily_send_limit - sentToday;
  if (remaining <= 0) return;

  const { rows: leads } = await db.query<Lead>(
    `SELECT * FROM leads
     WHERE campaign_id = $1 AND status = 'pending' AND opted_out = FALSE
     LIMIT $2`,
    [campaign.id, remaining]
  );

  const { rows: [client] } = await db.query<Client>(
    'SELECT * FROM clients WHERE id = $1',
    [campaign.client_id]
  );

  for (const lead of leads) {
    try {
      await sendInitialOutreach(lead, campaign, client);
      // Throttle: 1 second between sends to avoid Twilio rate limits
      await sleep(1000);
    } catch (err) {
      console.error(`[campaign] Failed to send outreach to lead ${lead.id}:`, err);
    }
  }
}

async function sendInitialOutreach(
  lead: Lead,
  campaign: Campaign,
  client: Client
): Promise<void> {
  // Last check: ensure not suppressed
  if (await isPhoneSuppressed(lead.phone)) {
    await db.query(
      `UPDATE leads SET status = 'opted_out', opted_out = TRUE WHERE id = $1`,
      [lead.id]
    );
    return;
  }

  const body = renderTemplate(campaign.outreach_template, {
    first_name: lead.first_name || 'there',
    business_name: client.business_name,
    last_name: lead.last_name || '',
  });

  const sid = await sendSMS(lead.phone, body, lead.id, campaign.id);

  await db.query(
    `UPDATE leads SET status = 'contacted', contacted_at = NOW() WHERE id = $1`,
    [lead.id]
  );

  console.log(`[campaign] Sent outreach to ${lead.phone} (lead ${lead.id}), sid=${sid}`);
}

function renderTemplate(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, key) => vars[key] ?? '');
}

function isWithinSendWindow(campaign: Campaign): boolean {
  // UK time (Europe/London handles BST automatically via Intl)
  const now = new Date();
  const londonHour = parseInt(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/London',
      hour: 'numeric',
      hour12: false,
    }).format(now),
    10
  );
  return londonHour >= campaign.send_window_start && londonHour < campaign.send_window_end;
}

async function countSentToday(campaignId: string): Promise<number> {
  const { rows } = await db.query(
    `SELECT COUNT(*) AS cnt FROM messages
     WHERE campaign_id = $1
       AND direction = 'outbound'
       AND sent_at >= NOW()::date`,
    [campaignId]
  );
  return parseInt(rows[0].cnt, 10);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
