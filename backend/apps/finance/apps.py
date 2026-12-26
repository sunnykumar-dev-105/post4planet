from django.apps import AppConfig


class Config(AppConfig):
    name = "apps.finance"
    label = "finance"
    default_auto_field = "django.db.models.BigAutoField"
