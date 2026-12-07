-- 从易支付 API 拉取的买家投诉（每个商户的每条投诉一行）。
CREATE TABLE IF NOT EXISTS plugin_epay.complaints (
    id BIGSERIAL PRIMARY KEY,
    merchant VARCHAR(255) NOT NULL,
    complaint_id VARCHAR(64) NOT NULL,
    provider VARCHAR(64) NOT NULL,
    out_trade_no VARCHAR(128),
    payment_id INTEGER,
    money VARCHAR(32),
    status INTEGER,
    problem TEXT,
    data JSONB NOT NULL DEFAULT '{}'::jsonb,
    first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (merchant, complaint_id)
);
