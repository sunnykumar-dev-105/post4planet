"""Scheduled housekeeping: overdue escalation, SLA escalation, evidence retention purge and,
when DEMO_RESET_HOURS is set, rebuilding the public sample workspace once it is older than that.

Run from cron (or a platform scheduler) e.g. every hour: python manage.py run_maintenance
"""
from datetime import timedelta

from django.conf import settings
from django.core.management import call_command
from django.core.management.base import BaseCommand
from django.utils import timezone

from apps.accounts.models import Organization
from apps.care.views import escalate_overdue_issues
from apps.delivery.views import escalate_overdue
from apps.evidence.views import purge_expired


class Command(BaseCommand):
    help = "Escalate overdue tasks and issues; purge evidence past its retention period."

    def handle(self, *args, **opts):
        tasks = issues = 0
        for org in Organization.objects.filter(active=True):
            tasks += len(escalate_overdue(org))
            issues += len(escalate_overdue_issues(org))
        purged = purge_expired()
        self.stdout.write(f"Escalated {tasks} task(s) and {issues} issue(s); purged {purged} evidence file(s).")
        hours = settings.DEMO_RESET_HOURS
        if settings.DEMO_WORKSPACE_ENABLED and hours > 0:
            cutoff = timezone.now() - timedelta(hours=hours)
            demo = Organization.objects.filter(is_demo=True)
            if not demo.exists() or demo.filter(created_at__lt=cutoff).exists():
                call_command("seed_demo", reset=True, stdout=self.stdout)
                self.stdout.write("Sample workspace rebuilt.")
