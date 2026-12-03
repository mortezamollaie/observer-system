"""Request model for importing VPN subscriptions and links."""

from pydantic import BaseModel, Field, model_validator


class VpnImportRequest(BaseModel):
    name: str = Field(default="", max_length=160)
    subscription_url: str | None = Field(default=None, max_length=4096)
    config_text: str | None = Field(default=None, max_length=2_097_152)

    @model_validator(mode="after")
    def exactly_one_source(self):
        if bool(self.subscription_url) == bool(self.config_text):
            raise ValueError("Provide either a subscription URL or configuration links.")
        return self
