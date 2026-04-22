import Anthropic from '@anthropic-ai/sdk';
import { db } from '../db';
import { Lead, Campaign, Client, Message, AIResponse } from '../types';

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

function buildSystemPrompt(lead: Lead, campaign: Campaign, client: Client): string {
  const firstName = lead.first_name || 'there';
  const bookingLink = campaign.calendly_link || client.calendly_link || '';

  return `You are a helpful assistant reaching out on behalf of ${client.business_name}, a ${client.business_type} company in the UK.

You're following up with ${firstName}${lead.last_name ? ' ' + lead.last_name : ''}, who previously enquired about ${client.business_type} but didn't go ahead at the time.

BACKGROUND CONTEXT:
${campaign.business_context}

LEAD NOTES:
${lead.notes || 'No prior notes available.'}

YOUR GOAL:
1. Re-engage them warmly — ask if they're still considering it
2. Qualify: confirm they're the homeowner / decision-maker, gauge their interest level and timeline
3. If they're interested and qualify, invite them to book a free no-obligation survey/consultation
4. Booking link: ${bookingLink || '(no link set — tell them someone will call to arrange)'}

RULES:
- Keep each SMS under 160 characters where possible; never exceed two segments (320 chars)
- Be warm, conversational, and natural — never pushy or salesy
- Do NOT proactively reveal you are an AI; if directly and sincerely asked, acknowledge it honestly
- If they say STOP, REMOVE, UNSUBSCRIBE, QUIT, END, or clearly ask not to be contacted: stop immediately
- Include "Reply STOP to opt out" in the FIRST message only (do not repeat in subsequent messages)
- After 3 exchanges with no positive signal, wrap up politely

RESPONSE FORMAT — return ONLY valid JSON, no markdown:
{
  "sms": "the exact SMS text to send",
  "intent": "qualifying" | "qualified" | "appointed" | "not_interested" | "needs_human" | "opted_out",
  "internal_note": "one sentence: what happened and why you chose this intent"
}

Intent meanings:
- qualifying: still working through qualification
- qualified: lead is clearly interested and a good fit; pushing toward booking
- appointed: lead has agreed to / clicked the booking link
- not_interested: lead has clearly said no; stop contacting
- needs_human: situation is complex, escalate to the human operator
- opted_out: lead asked to stop receiving messages`;
}

export async function generateReply(
  lead: Lead,
  campaign: Campaign,
  client: Client,
  history: Message[]
): Promise<AIResponse> {
  const systemPrompt = buildSystemPrompt(lead, campaign, client);

  // Map stored messages to Anthropic format. Outbound = assistant, inbound = user.
  const messages: Anthropic.MessageParam[] = history.map((m) => ({
    role: m.direction === 'outbound' ? 'assistant' : 'user',
    content: m.body,
  }));

  // Claude requires the conversation to start with a user turn.
  // For a brand-new lead (no history), we inject a synthetic user kick-off.
  if (messages.length === 0 || messages[0].role === 'assistant') {
    messages.unshift({
      role: 'user',
      content: '[System: compose the opening outreach message for this lead]',
    });
  }

  const response = await anthropic.messages.create({
    model: 'claude-sonnet-4-6',
    max_tokens: 400,
    system: systemPrompt,
    messages,
  });

  const block = response.content[0];
  if (block.type !== 'text') throw new Error('Unexpected Anthropic response type');

  try {
    // Strip any accidental markdown fences before parsing
    const clean = block.text.replace(/^```(?:json)?\n?/i, '').replace(/\n?```$/i, '').trim();
    return JSON.parse(clean) as AIResponse;
  } catch {
    // Fallback: treat the raw text as the SMS body
    return {
      sms: block.text.slice(0, 320),
      intent: 'qualifying',
      internal_note: 'JSON parse failed — used raw text as SMS body',
    };
  }
}

// Fetch full conversation history for a lead, ordered chronologically.
export async function getConversationHistory(leadId: string): Promise<Message[]> {
  const { rows } = await db.query<Message>(
    'SELECT * FROM messages WHERE lead_id = $1 ORDER BY sent_at ASC',
    [leadId]
  );
  return rows;
}

// Apply the AI intent to update lead status in the database.
export async function applyIntent(
  lead: Lead,
  intent: AIResponse['intent'],
  campaign: Campaign,
  client: Client
): Promise<void> {
  switch (intent) {
    case 'qualified':
      await db.query(
        `UPDATE leads SET status = 'qualified', qualified_at = NOW()
         WHERE id = $1 AND status NOT IN ('qualified','appointed','lost','opted_out')`,
        [lead.id]
      );
      break;

    case 'appointed':
      await db.query(
        `UPDATE leads SET status = 'appointed', appointed_at = NOW(),
          qualified_at = COALESCE(qualified_at, NOW())
         WHERE id = $1 AND status NOT IN ('appointed','lost','opted_out')`,
        [lead.id]
      );
      // Create appointment record so operator can track and log the sale later.
      await db.query(
        `INSERT INTO appointments (lead_id, campaign_id, client_id, status)
         VALUES ($1, $2, $3, 'booked')
         ON CONFLICT DO NOTHING`,
        [lead.id, campaign.id, client.id]
      );
      break;

    case 'not_interested':
      await db.query(
        `UPDATE leads SET status = 'lost' WHERE id = $1
         AND status NOT IN ('appointed','lost','opted_out')`,
        [lead.id]
      );
      break;

    case 'opted_out':
      await db.query(
        `UPDATE leads SET status = 'opted_out', opted_out = TRUE, opted_out_at = NOW()
         WHERE id = $1`,
        [lead.id]
      );
      await db.query(
        `INSERT INTO opt_outs (phone) VALUES ($1) ON CONFLICT DO NOTHING`,
        [lead.phone]
      );
      break;

    // qualifying / needs_human: update status to replied if currently contacted
    default:
      await db.query(
        `UPDATE leads SET status = 'replied', replied_at = COALESCE(replied_at, NOW())
         WHERE id = $1 AND status = 'contacted'`,
        [lead.id]
      );
      break;
  }
}
