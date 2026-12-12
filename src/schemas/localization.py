"""Translations are separate from the canonical values consumed by integrations."""
from typing import Annotated, Literal

from pydantic import Field, StringConstraints

LanguageTag = Annotated[str, StringConstraints(max_length=35, pattern=r"^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$")]


# Only allow display properties to have alternative labels in SDUI forms.
NodeTranslations = dict[
    Literal["title", "description", "header", "footer", "label", "placeholder", "content"],
    Annotated[dict[LanguageTag, Annotated[str, StringConstraints(max_length=20000)]], Field(max_length=32)],
]
