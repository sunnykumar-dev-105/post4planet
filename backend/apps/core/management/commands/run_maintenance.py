"""Scheduled housekeeping: overdue escalation, SLA escalation and evidence retention purge.

Run from cron (or a platform scheduler) e.g. every hour: python manage.py run_maintenance
"""
from django.core.management.base import BaseCommand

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
