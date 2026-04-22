import twilio from 'twilio';
import { db } from '../db';

const twilioClient = twilio(
  process.env.TWILIO_ACCOUNT_SID!,
  process.env.TWILIO_AUTH_TOKEN!
);

const FROM = process.env.TWILIO_PHONE_NUMBER!;

export async function sendSMS(
  to: string,
  body: string,
  leadId: string,
  campaignId: string
): Promise<string> {
  const msg = await twilioClient.messages.create({ from: FROM, to, body });

  await db.query(
    `INSERT INTO messages (lead_id, campaign_id, direction, body, twilio_sid)
     VALUES ($1, $2, 'outbound', $3, $4)`,
    [leadId, campaignId, body, msg.sid]
  );

  return msg.sid;
}

// Normalise a UK phone number to E.164 (+44...).
export function normaliseUKPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.startsWith('44') && digits.length === 12) return '+' + digits;
  if (digits.startsWith('0') && digits.length === 11) return '+44' + digits.slice(1);
  if (digits.length === 10) return '+44' + digits; // e.g. 7911123456
  return null;
}

// PECR opt-out keywords (Twilio handles these at carrier level for US; we
// handle them in the webhook for UK numbers).
const OPT_OUT_KEYWORDS = ['stop', 'unsubscribe', 'remove', 'quit', 'end', 'cancel'];

export function isOptOut(body: string): boolean {
  return OPT_OUT_KEYWORDS.includes(body.trim().toLowerCase());
}

export async function recordOptOut(phone: string): Promise<void> {
  await db.query(
    `INSERT INTO opt_outs (phone, opted_out_at) VALUES ($1, NOW())
     ON CONFLICT (phone) DO NOTHING`,
    [phone]
  );
  await db.query(
    `UPDATE leads SET status = 'opted_out', opted_out = TRUE, opted_out_at = NOW()
     WHERE phone = $1 AND status != 'opted_out'`,
    [phone]
  );
}

export async function isPhoneSuppressed(phone: string): Promise<boolean> {
  const { rows } = await db.query(
    'SELECT 1 FROM opt_outs WHERE phone = $1',
    [phone]
  );
  return rows.length > 0;
}
