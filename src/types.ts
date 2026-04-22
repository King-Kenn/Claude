export type LeadStatus =
  | 'pending'
  | 'contacted'
  | 'replied'
  | 'qualified'
  | 'appointed'
  | 'lost'
  | 'opted_out';

export type CampaignStatus = 'draft' | 'active' | 'paused' | 'complete';
export type MessageDirection = 'inbound' | 'outbound';
export type AppointmentStatus = 'booked' | 'completed' | 'cancelled' | 'no_show';

export interface Client {
  id: string;
  name: string;
  business_name: string;
  business_type: string;
  contact_email: string | null;
  calendly_link: string | null;
  revenue_share_pct: number;
  created_at: Date;
}

export interface Campaign {
  id: string;
  client_id: string;
  name: string;
  status: CampaignStatus;
  outreach_template: string;
  business_context: string;
  calendly_link: string | null;
  daily_send_limit: number;
  send_window_start: number;
  send_window_end: number;
  created_at: Date;
  launched_at: Date | null;
  completed_at: Date | null;
  // joined fields
  client?: Client;
}

export interface Lead {
  id: string;
  campaign_id: string;
  client_id: string;
  first_name: string | null;
  last_name: string | null;
  phone: string;
  email: string | null;
  notes: string | null;
  status: LeadStatus;
  opted_out: boolean;
  opted_out_at: Date | null;
  contacted_at: Date | null;
  replied_at: Date | null;
  qualified_at: Date | null;
  appointed_at: Date | null;
  created_at: Date;
}

export interface Message {
  id: string;
  lead_id: string;
  campaign_id: string;
  direction: MessageDirection;
  body: string;
  twilio_sid: string | null;
  sent_at: Date;
}

export interface Appointment {
  id: string;
  lead_id: string;
  campaign_id: string;
  client_id: string;
  scheduled_at: Date | null;
  status: AppointmentStatus;
  notes: string | null;
  created_at: Date;
}

export interface Sale {
  id: string;
  appointment_id: string | null;
  lead_id: string;
  campaign_id: string;
  client_id: string;
  sale_amount: number;
  revenue_share_pct: number;
  revenue_share_amount: number;
  closed_at: Date;
  notes: string | null;
  created_at: Date;
}

// Structured response from the AI conversation engine
export interface AIResponse {
  sms: string;
  intent: 'qualifying' | 'qualified' | 'appointed' | 'not_interested' | 'needs_human' | 'opted_out';
  internal_note: string;
}

// Campaign stats for dashboard
export interface CampaignStats {
  total_leads: number;
  contacted: number;
  replied: number;
  qualified: number;
  appointed: number;
  lost: number;
  opted_out: number;
  sales_count: number;
  total_sales_value: number;
  total_revenue_share: number;
  reply_rate: number;
  appointment_rate: number;
}
