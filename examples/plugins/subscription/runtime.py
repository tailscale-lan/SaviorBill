"""已加载的插件实例，供插件上下文之外的代码使用（交付器由核心按类创建，
路由是模块级的）。"""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .plugin import SubscriptionPlugin

_plugin: SubscriptionPlugin | None = None


def set_plugin(plugin: SubscriptionPlugin | None) -> None:
    global _plugin
    _plugin = plugin


def plugin() -> SubscriptionPlugin:
    if _plugin is None:
        raise RuntimeError("subscription plugin is not loaded")
    return _plugin
