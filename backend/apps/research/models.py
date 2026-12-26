from django.db import models

from apps.core.models import TenantModel


class ResearchQuestion(TenantModel):
    title = models.CharField(max_length=300)
    description = models.TextField(blank=True)
    status = models.CharField(max_length=12, choices=[("open", "Open"), ("answered", "Answered"), ("parked", "Parked")], default="open")


class Hypothesis(TenantModel):
    question = models.ForeignKey(ResearchQuestion, on_delete=models.CASCADE, related_name="hypotheses")
    statement = models.TextField()
    metric = models.CharField(max_length=200, blank=True)
    status = models.CharField(max_length=14, choices=[("untested", "Untested"), ("supported", "Supported"), ("not_supported", "Not supported"),
                                                       ("inconclusive", "Inconclusive")], default="untested")
    evidence_note = models.TextField(blank=True)


class Dataset(TenantModel):
    name = models.CharField(max_length=200)
    description = models.TextField(blank=True)
    source = models.CharField(max_length=400, help_text="Provenance: where the data came from and how it was transcribed")
    synthetic = models.BooleanField(default=False)
    checksum = models.CharField(max_length=64, blank=True)
    path = models.CharField(max_length=200, blank=True, help_text="Bundled dataset file name")
    licence = models.CharField(max_length=120, blank=True)
    limitations = models.TextField(blank=True)


class Experiment(TenantModel):
    question = models.ForeignKey(ResearchQuestion, null=True, blank=True, on_delete=models.SET_NULL, related_name="experiments")
    name = models.CharField(max_length=200)
    algorithm = models.CharField(max_length=60)
    baseline = models.CharField(max_length=200, blank=True, help_text="Baseline approach compared against")
    parameters = models.JSONField(default=dict, blank=True)
    datasets = models.ManyToManyField(Dataset, blank=True)
    methodology = models.TextField(blank=True)
    limitations = models.TextField(blank=True)


class ExperimentRun(TenantModel):
    experiment = models.ForeignKey(Experiment, on_delete=models.CASCADE, related_name="runs")
    parameters = models.JSONField(default=dict)
    status = models.CharField(max_length=10, choices=[("ok", "Completed"), ("failed", "Failed")])
    results = models.JSONField(default=dict)
    checks = models.JSONField(default=list)
    provenance = models.JSONField(default=dict)
    code_version = models.CharField(max_length=60, blank=True)
    runtime_ms = models.PositiveIntegerField(default=0)
    error = models.TextField(blank=True)

    class Meta:
        ordering = ["-created_at"]
