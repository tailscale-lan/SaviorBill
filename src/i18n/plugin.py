"""Localize plugin manifest labels without changing runtime configuration."""

from __future__ import annotations

from typing import Any

from i18n.catalog import default_locale, get_catalog, request_language


def localize_plugin(plugin: dict[str, Any]) -> dict[str, Any]:
    locale = request_language.get() or default_locale()
    catalog = get_catalog(locale, owner=f"plugin:{plugin['slug']}")
    if not catalog:
        return plugin

    def labels(obj: dict[str, Any], *keys: str) -> dict[str, Any]:
        result = obj.copy()
        for key in keys:
            text = obj.get(key)
            if isinstance(text, str):
                result[key] = catalog.exact.get(text, text)
        return result

    def field(item: Any) -> Any:
        if not isinstance(item, dict):
            return item
        result = labels(item, "label", "description", "placeholder")
        if isinstance(item.get("options"), list):
            result["options"] = [
                labels(opt, "label") if isinstance(opt, dict) else opt for opt in item["options"]
            ]
        return result

    result = labels(plugin, "name", "description")
    if "permissions" in plugin:
        result["permissions"] = [labels(p, "name", "description") for p in plugin["permissions"]]
    ui = plugin.get("admin_ui")
    if isinstance(ui, dict) and isinstance(ui.get("nav"), dict):
        result["admin_ui"] = {**ui, "nav": labels(ui["nav"], "title")}
    schema = plugin.get("settings_schema")
    if isinstance(schema, dict):
        localized = labels(schema, "title", "description")
        if isinstance(schema.get("fields"), list):
            localized["fields"] = [field(f) for f in schema["fields"]]
        result["settings_schema"] = localized
    return result
