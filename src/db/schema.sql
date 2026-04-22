-- SMS Recovery MVP — PostgreSQL schema
-- Run: psql $DATABASE_URL -f src/db/schema.sql

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ── Clients ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS clients (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name            TEXT NOT NULL,
  business_name   TEXT NOT NULL,
  business_type   TEXT NOT NULL DEFAULT 'home improvement',
  contact_email   TEXT,
  calendly_link   TEXT,
  revenue_share_pct DECIMAL(5,2) NOT NULL DEFAULT 30,
  created_at      TIMESTAMPTZ DEFAULT NOW()
);

-- ── Campaigns ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS campaigns (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id            UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  name                 TEXT NOT NULL,
  status               TEXT NOT NULL DEFAULT 'draft'
                         CHECK (status IN ('draft','active','paused','complete')),
  -- Template for the very first SMS. Supports {first_name}, {business_name}.
  outreach_template    TEXT NOT NULL,
  -- Freeform context injected into the AI system prompt for this campaign.
  business_context     TEXT NOT NULL,
  -- Override client-level Calendly link for this campaign.
  calendly_link        TEXT,
  daily_send_limit     INT NOT NULL DEFAULT 50,
  -- Send window in Europe/London local hours (inclusive).
  send_window_start    INT NOT NULL DEFAULT 9,
  send_window_end      INT NOT NULL DEFAULT 18,
  created_at           TIMESTAMPTZ DEFAULT NOW(),
  launched_at          TIMESTAMPTZ,
  completed_at         TIMESTAMPTZ
);

-- ── Global opt-out suppression list ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS opt_outs (
  phone         TEXT PRIMARY KEY,
  opted_out_at  TIMESTAMPTZ DEFAULT NOW()
);

-- ── Leads ─────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS leads (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id   UUID NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  client_id     UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  first_name    TEXT,
  last_name     TEXT,
  phone         TEXT NOT NULL,  -- E.164 format, e.g. +447911123456
  email         TEXT,
  notes         TEXT,           -- Original enquiry notes
  status        TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending','contacted','replied','qualified',
                                    'appointed','lost','opted_out')),
  opted_out     BOOLEAN DEFAULT FALSE,
  opted_out_at  TIMESTAMPTZ,
  contacted_at  TIMESTAMPTZ,
  replied_at    TIMESTAMPTZ,
  qualified_at  TIMESTAMPTZ,
  appointed_at  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (campaign_id, phone)
);

-- ── Messages ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS messages (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id      UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  campaign_id  UUID NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  direction    TEXT NOT NULL CHECK (direction IN ('inbound','outbound')),
  body         TEXT NOT NULL,
  twilio_sid   TEXT,
  sent_at      TIMESTAMPTZ DEFAULT NOW()
);

-- ── Appointments ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS appointments (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id        UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  campaign_id    UUID NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  client_id      UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  scheduled_at   TIMESTAMPTZ,
  status         TEXT NOT NULL DEFAULT 'booked'
                   CHECK (status IN ('booked','completed','cancelled','no_show')),
  notes          TEXT,
  created_at     TIMESTAMPTZ DEFAULT NOW()
);

-- ── Sales (closed deals for revenue share) ────────────────────────────────────
CREATE TABLE IF NOT EXISTS sales (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id       UUID REFERENCES appointments(id),
  lead_id              UUID NOT NULL REFERENCES leads(id),
  campaign_id          UUID NOT NULL REFERENCES campaigns(id),
  client_id            UUID NOT NULL REFERENCES clients(id),
  sale_amount          DECIMAL(12,2) NOT NULL,
  revenue_share_pct    DECIMAL(5,2) NOT NULL,
  revenue_share_amount DECIMAL(12,2) GENERATED ALWAYS AS
                         (sale_amount * revenue_share_pct / 100) STORED,
  closed_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  notes                TEXT,
  created_at           TIMESTAMPTZ DEFAULT NOW()
);

-- ── Indexes ───────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_leads_campaign ON leads(campaign_id);
CREATE INDEX IF NOT EXISTS idx_leads_status   ON leads(status);
CREATE INDEX IF NOT EXISTS idx_leads_phone    ON leads(phone);
CREATE INDEX IF NOT EXISTS idx_messages_lead  ON messages(lead_id);
CREATE INDEX IF NOT EXISTS idx_sales_campaign ON sales(campaign_id);
