from decimal import Decimal

from django.db import models
from django.db.models import Sum

from apps.core.models import TenantModel


class Budget(TenantModel):
    name = models.CharField(max_length=200)
    fiscal_year = models.CharField(max_length=9, help_text="e.g. 2026-27")
    fund_source = models.CharField(max_length=120, blank=True)
    kind = models.CharField(max_length=6, choices=[("capex", "Capital"), ("opex", "Operating")], default="capex")
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    restricted = models.BooleanField(default=False)
    eligible_categories = models.JSONField(default=list, blank=True, help_text="Empty = any category")
    expires_on = models.DateField(null=True, blank=True)
    notes = models.TextField(blank=True)

    def reserved(self):
        return self.reservations.filter(status__in=["reserved", "committed"]).aggregate(s=Sum("amount"))["s"] or Decimal(0)

    def spent(self):
        from apps.delivery.models import Expense

        return Expense.objects.filter(reservation__budget=self).aggregate(s=Sum("amount"))["s"] or Decimal(0)

    def available(self):
        return self.amount - self.reserved()


class BudgetReservation(TenantModel):
    budget = models.ForeignKey(Budget, on_delete=models.PROTECT, related_name="reservations")
    project = models.ForeignKey("delivery.Project", on_delete=models.CASCADE, related_name="reservations")
    amount = models.DecimalField(max_digits=14, decimal_places=2)
    status = models.CharField(max_length=10, choices=[("reserved", "Reserved"), ("committed", "Committed"), ("released", "Released")], default="reserved")
    note = models.CharField(max_length=300, blank=True)
