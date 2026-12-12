-- 我的代理按协议各存一份：outbound 仍是生效的那份，outbound_drafts 存其它协议的原文（{kind: 原文}），不写入面板。
ALTER TABLE plugin_remnawave.routes ADD COLUMN IF NOT EXISTS outbound_drafts JSONB NOT NULL DEFAULT '{}'::jsonb;
