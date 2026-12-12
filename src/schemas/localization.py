"""Translations are separate from the canonical values consumed by integrations."""
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

LanguageTag = Annotated[str, StringConstraints(max_length=35, pattern=r"^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$")]


# Only allow display properties to have alternative labels in SDUI forms.
NodeTranslations = dict[
    Literal["title", "description", "header", "footer", "label", "placeholder", "content", "confirm_text"],
    Annotated[dict[LanguageTag, Annotated[str, StringConstraints(max_length=20000)]], Field(max_length=32)],
]

# 脚本清单顶层可以翻译的字段。
ManifestTranslations = dict[
    Literal["view_trigger_label"],
    Annotated[dict[LanguageTag, Annotated[str, StringConstraints(max_length=128)]], Field(max_length=32)],
]


class ContentText(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str | None = Field(None, max_length=128)
    description: str | None = Field(None, max_length=20000)


class MailText(BaseModel):
    model_config = ConfigDict(extra="forbid")
    subject: str | None = Field(None, max_length=255)
    body: str | None = Field(None, max_length=65536)


class LocalizedContent(BaseModel):
    translations: dict[LanguageTag, ContentText] = Field(default_factory=dict, max_length=32)
