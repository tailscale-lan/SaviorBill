-- 首次部署时写入常用的预置规则；表里已有内容（管理员加过或删改过）就不动。
INSERT INTO plugin_remnawave.presets (name, conditions, sort)
SELECT v.name, v.conditions::jsonb, v.sort
FROM (VALUES
    ('AI Services', '["geosite:category-ai-!cn"]', 10),
    ('ChatGPT', '["geosite:openai"]', 20),
    ('Claude', '["geosite:anthropic"]', 30),
    ('Gemini', '["geosite:google-gemini"]', 40),
    ('Netflix', '["geosite:netflix"]', 50),
    ('Disney+', '["geosite:disney"]', 60),
    ('Spotify', '["geosite:spotify"]', 70),
    ('TikTok', '["geosite:tiktok"]', 80),
    ('Amazon', '["geosite:amazon"]', 90),
    ('PayPal', '["geosite:paypal"]', 100)
) AS v(name, conditions, sort)
WHERE NOT EXISTS (SELECT 1 FROM plugin_remnawave.presets);
