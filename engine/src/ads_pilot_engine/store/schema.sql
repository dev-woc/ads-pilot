-- Shared Neon schema (engine writes campaigns/audit_log; dashboard writes kill_switch).
-- Safe to re-run.

CREATE TABLE IF NOT EXISTS campaigns (
    id text PRIMARY KEY,
    name text,
    status text,
    objective text,
    currency text,
    daily_budget_cents bigint,
    spend numeric(14,2),
    roas numeric(10,4) NULL,
    cpa numeric(14,2) NULL,
    synced_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_log (
    id bigserial PRIMARY KEY,
    entry_key text UNIQUE,
    ts timestamptz,
    account_id text,
    campaign_id text,
    field text,
    old_value text,
    new_value text,
    rule text,
    result text CHECK (result IN ('PASS', 'FAIL', 'BLOCKED_KILL_SWITCH')),
    reason text,
    change_id text
);

CREATE TABLE IF NOT EXISTS kill_switch (
    id smallint PRIMARY KEY CHECK (id = 1),
    engaged boolean NOT NULL DEFAULT false,
    updated_at timestamptz,
    updated_by text
);

INSERT INTO kill_switch (id, engaged) VALUES (1, false) ON CONFLICT DO NOTHING;
