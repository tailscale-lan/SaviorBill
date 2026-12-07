-- 规则：每个订阅一个“我的节点”和若干条规则。
-- outbound_enc：用主密钥加密的节点配置（enc:...）。
-- revision 每次保存加一，写入面板后记到 applied_revision。
CREATE TABLE IF NOT EXISTS plugin_remnawave.routes (
    usvc_id INTEGER PRIMARY KEY,
    account_id INTEGER NOT NULL,
    outbound_enc TEXT NOT NULL,
    outbound_summary JSONB NOT NULL DEFAULT '{}'::jsonb,
    rules JSONB NOT NULL DEFAULT '[]'::jsonb,
    revision INTEGER NOT NULL DEFAULT 1,
    applied_revision INTEGER NOT NULL DEFAULT 0,
    status VARCHAR(16) NOT NULL DEFAULT 'pending',
    error TEXT,
    applied_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS routes_account_idx ON plugin_remnawave.routes (account_id);

-- 预置规则：管理员维护，用户在匹配条件里选用时展开成具体条件。
CREATE TABLE IF NOT EXISTS plugin_remnawave.presets (
    id SERIAL PRIMARY KEY,
    name VARCHAR(64) NOT NULL,
    conditions JSONB NOT NULL DEFAULT '[]'::jsonb,
    sort INTEGER NOT NULL DEFAULT 0,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 组件最近一次检查的结果（面板 API、节点、规则写入、geo 数据）。
CREATE TABLE IF NOT EXISTS plugin_remnawave.component_status (
    component VARCHAR(64) PRIMARY KEY,
    ok BOOLEAN NOT NULL,
    message TEXT NOT NULL DEFAULT '',
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_ok_at TIMESTAMPTZ
);

-- 告警记录；同一 kind + key 一小时内只记一条、发一封邮件。
CREATE TABLE IF NOT EXISTS plugin_remnawave.alerts (
    id BIGSERIAL PRIMARY KEY,
    kind VARCHAR(64) NOT NULL,
    key VARCHAR(255) NOT NULL DEFAULT '',
    message TEXT NOT NULL,
    notified BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS alerts_created_idx ON plugin_remnawave.alerts (created_at DESC);

-- 因账户被封禁而在面板上禁用的订阅；解封后据此重新启用。
CREATE TABLE IF NOT EXISTS plugin_remnawave.banned (
    usvc_id INTEGER PRIMARY KEY,
    panel_user_id INTEGER NOT NULL,
    disabled_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
