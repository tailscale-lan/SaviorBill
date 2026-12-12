-- “我的规则”只有一组匹配条件：rules（[{name, enabled, conditions}]）合并成 conditions
-- （启用的规则里的条件，按原顺序去重）。每个订阅的规则数上限随之取消。
ALTER TABLE plugin_remnawave.routes ADD COLUMN IF NOT EXISTS conditions JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE plugin_remnawave.routes r SET conditions = COALESCE((
    SELECT jsonb_agg(c.value ORDER BY c.first)
    FROM (
        SELECT cond.value, MIN(rule.ord * 100000 + cond.ord) AS first
        FROM jsonb_array_elements(r.rules) WITH ORDINALITY AS rule(item, ord),
             jsonb_array_elements(rule.item -> 'conditions') WITH ORDINALITY AS cond(value, ord)
        WHERE COALESCE((rule.item ->> 'enabled')::boolean, TRUE)
        GROUP BY cond.value
    ) c
), '[]'::jsonb);

ALTER TABLE plugin_remnawave.routes DROP COLUMN rules;

DELETE FROM public.settings WHERE key = 'plugin.remnawave.max_rules';
