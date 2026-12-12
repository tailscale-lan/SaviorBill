-- 默认的 geosite 地址从 v2fly 改为 Xray 发行包的来源（XTLS/Xray-rules-dat），按节点上
-- 实际的文件校验。只替换仍是旧默认值的设置，管理员改过的不动；值可能是原文，也可能是
-- JSON 字符串。规则不再支持 geoip，它的地址设置一并删除。
UPDATE public.settings SET value = CASE WHEN value LIKE '"%' THEN '"https://raw.githubusercontent.com/XTLS/Xray-rules-dat/release/geosite/geosite.dat"' ELSE 'https://raw.githubusercontent.com/XTLS/Xray-rules-dat/release/geosite/geosite.dat' END
WHERE key = 'plugin.remnawave.geosite_url' AND value IN ('https://github.com/v2fly/domain-list-community/releases/latest/download/dlc.dat', '"https://github.com/v2fly/domain-list-community/releases/latest/download/dlc.dat"');

DELETE FROM public.settings WHERE key = 'plugin.remnawave.geoip_url';
