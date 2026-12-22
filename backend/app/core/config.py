from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "postgresql+psycopg://localhost:5432/pult"
    anthropic_api_key: str = ""
    anthropic_model: str = "claude-opus-5-5"
    github_token: str = ""
    cors_origins: list[str] = ["http://localhost:5173", "http://localhost:8080"]
    check_interval_sec: int = 60
    telegram_bot_token: str = ""
    telegram_chat_id: str = ""
    allow_private_targets: bool = False
    worker_run_checks: bool = True
    cookie_secure: bool = True
    allow_signup: bool = True


@lru_cache
def get_settings() -> Settings:
    return Settings()
