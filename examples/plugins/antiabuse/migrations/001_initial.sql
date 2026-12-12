-- 账号的识别信号：kind 为 ip、fp（设备指纹）、email（归一化邮箱）。
-- 同一个信号出现在多个账号上，就认为这些账号关联（可能是同一个人）。
CREATE TABLE IF NOT EXISTS plugin_antiabuse.signals (
    account_id INTEGER NOT NULL,
    kind VARCHAR(8) NOT NULL,
    value VARCHAR(128) NOT NULL,
    hits INTEGER NOT NULL DEFAULT 1,
    first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (account_id, kind, value)
);
CREATE INDEX IF NOT EXISTS signals_value_idx ON plugin_antiabuse.signals (kind, value);
CREATE INDEX IF NOT EXISTS signals_seen_idx ON plugin_antiabuse.signals (last_seen_at);

-- 规则命中记录：action 为 log（只记录）或 deny（已拒绝）。
CREATE TABLE IF NOT EXISTS plugin_antiabuse.hits (
    id BIGSERIAL PRIMARY KEY,
    rule VARCHAR(32) NOT NULL,
    point VARCHAR(32) NOT NULL,
    action VARCHAR(8) NOT NULL,
    account_id INTEGER,
    related_ids INTEGER[] NOT NULL DEFAULT '{}',
    ip VARCHAR(64),
    detail JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS hits_created_idx ON plugin_antiabuse.hits (created_at DESC);
CREATE INDEX IF NOT EXISTS hits_account_idx ON plugin_antiabuse.hits (account_id);
