-- 订单与面板用户的对应关系，以及该用户状态的快照。
-- sub_token：本站订阅链接里的密钥。
CREATE TABLE IF NOT EXISTS plugin_subscription.panel_links (
    usvc_id INTEGER PRIMARY KEY,
    account_id INTEGER NOT NULL,
    panel_user_id INTEGER,
    panel_username VARCHAR(64) NOT NULL UNIQUE,
    short_uuid VARCHAR(64),
    sub_token VARCHAR(64) NOT NULL UNIQUE,
    panel_status VARCHAR(16),
    used_bytes BIGINT NOT NULL DEFAULT 0,
    limit_bytes BIGINT NOT NULL DEFAULT 0,
    reset_strategy VARCHAR(16),
    last_reset_at TIMESTAMPTZ,
    device_limit INTEGER,
    online_at TIMESTAMPTZ,
    expire_at TIMESTAMPTZ,
    synced_at TIMESTAMPTZ,
    -- 因账户被封禁而由计费系统停用；解封时清除。
    blocked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_plugin_subscription_panel_links_account ON plugin_subscription.panel_links(account_id);

-- 用户自定义路由：每个订阅一个出口，最多 30 条规则。
-- outbound_enc：用主密钥加密的出口配置（enc:...）。
CREATE TABLE IF NOT EXISTS plugin_subscription.routes (
    usvc_id INTEGER PRIMARY KEY,
    account_id INTEGER NOT NULL,
    outbound_enc TEXT NOT NULL,
    outbound_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
    rules JSONB NOT NULL DEFAULT '[]'::jsonb,
    revision INTEGER NOT NULL DEFAULT 1,
    applied_revision INTEGER NOT NULL DEFAULT 0,
    rejected_revision INTEGER NOT NULL DEFAULT 0,
    status VARCHAR(16) NOT NULL DEFAULT 'pending',
    error TEXT,
    applied_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS routes_account_idx ON plugin_subscription.routes (account_id);
