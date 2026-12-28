import csv
import json
import os
import subprocess
import logging
import time

from django.conf import settings
from django.http import HttpResponse
from rest_framework import serializers
from rest_framework.decorators import action, api_view
from rest_framework.response import Response

from apps.core.audit import record
from apps.core.permissions import OrgScopedViewSet, require
from apps.core.serializers import OrgSerializer

from .algorithms import REGISTRY, RunInputError
from .models import Dataset, Experiment, ExperimentRun, Hypothesis, ResearchQuestion

log = logging.getLogger(__name__)

RUN_FAILED = ("This run could not be completed because of an internal error. Nothing was changed. "
              "The details were written to the server log for administrators.")


def code_version():
    v = os.environ.get("APP_VERSION")
    if v:
        return v
    try:
        return subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=settings.REPO_DIR, capture_output=True, text=True, timeout=3).stdout.strip() or "unknown"
    except Exception:  # noqa: BLE001
        return "unknown"


def simple(model_cls):
    meta = type("Meta", (), {"model": model_cls, "fields": "__all__"})
    return type(f"{model_cls.__name__}Serializer", (OrgSerializer,), {"Meta": meta})


class QuestionViewSet(OrgScopedViewSet):
    queryset = ResearchQuestion.objects.all()
    serializer_class = simple(ResearchQuestion)
    site_field = None
    capabilities = {"read": "research.view", "write": "research.run"}


class HypothesisViewSet(QuestionViewSet):
    queryset = Hypothesis.objects.all()
    serializer_class = simple(Hypothesis)


class DatasetViewSet(QuestionViewSet):
    queryset = Dataset.objects.all()
    serializer_class = simple(Dataset)


class ExperimentSerializer(OrgSerializer):
    last_run = serializers.SerializerMethodField()
    algorithm_label = serializers.SerializerMethodField()

    class Meta:
        model = Experiment
        fields = "__all__"

    def validate_algorithm(self, v):
        if v not in REGISTRY:
            raise serializers.ValidationError(f"Unknown algorithm. Choose one of: {', '.join(REGISTRY)}.")
        return v

    def get_last_run(self, obj):
        r = obj.runs.first()
        return r and {"id": r.id, "status": r.status, "created_at": r.created_at, "checks_passed": sum(1 for c in r.checks if c.get("pass")), "checks": len(r.checks)}

    def get_algorithm_label(self, obj):
        return REGISTRY.get(obj.algorithm, (None, obj.algorithm))[1]


class RunSerializer(OrgSerializer):
    class Meta:
        model = ExperimentRun
        fields = "__all__"


class ExperimentViewSet(OrgScopedViewSet):
    queryset = Experiment.objects.all()
    serializer_class = ExperimentSerializer
    site_field = None
    capabilities = {"read": "research.view", "write": "research.run", "run": "research.run", "runs": "research.view"}

    @action(detail=True, methods=["post"])
    def run(self, request, pk=None):
        exp = self.get_object()
        fn, _, defaults = REGISTRY[exp.algorithm]
        params = {**defaults, **exp.parameters, **(request.data.get("parameters") or {})}
        started = time.perf_counter()
        try:
            out = fn(organization=self.org, **params)
            run = ExperimentRun.objects.create(organization=self.org, created_by=request.user, experiment=exp, parameters=params, status="ok",
                                               results=json.loads(json.dumps(out["results"], default=str)), checks=json.loads(json.dumps(out["checks"], default=str)),
                                               provenance=json.loads(json.dumps(out["provenance"], default=str)), code_version=code_version(),
                                               runtime_ms=int((time.perf_counter() - started) * 1000))
        except Exception as exc:  # noqa: BLE001 - failures are recorded as failed runs, not hidden
            if isinstance(exc, RunInputError):
                message = str(exc)[:2000]
            else:  # Internal details (exception text, paths, traceback) go to the log, not to the person running it.
                log.exception("Experiment %s (%s) failed", exp.pk, exp.algorithm)
                message = RUN_FAILED
            run = ExperimentRun.objects.create(organization=self.org, created_by=request.user, experiment=exp, parameters=params, status="failed",
                                               error=message,
                                               code_version=code_version(), runtime_ms=int((time.perf_counter() - started) * 1000))
        record(request, "experiment.run", run, {"algorithm": exp.algorithm, "status": run.status})
        return Response(RunSerializer(run, context=self.get_serializer_context()).data, status=201)

    @action(detail=True, methods=["get"])
    def runs(self, request, pk=None):
        exp = self.get_object()
        return Response(RunSerializer(exp.runs.all()[:50], many=True, context=self.get_serializer_context()).data)


class RunViewSet(OrgScopedViewSet):
    queryset = ExperimentRun.objects.all()
    serializer_class = RunSerializer
    site_field = None
    http_method_names = ["get", "head", "options"]
    capabilities = {"read": "research.view", "export": "research.view"}

    @action(detail=True, methods=["get"])
    def export(self, request, pk=None):
        run = self.get_object()
        if request.query_params.get("format") == "csv":
            resp = HttpResponse(content_type="text/csv")
            resp["Content-Disposition"] = f'attachment; filename="experiment-run-{run.pk}-checks.csv"'
            w = csv.writer(resp)
            w.writerow(["check", "expected", "got", "pass"])
            for c in run.checks:
                w.writerow([c["check"], c["expected"], c["got"], c["pass"]])
            return resp
        payload = {"experiment": run.experiment.name, "algorithm": run.experiment.algorithm, "parameters": run.parameters, "status": run.status,
                   "results": run.results, "checks": run.checks, "provenance": run.provenance, "code_version": run.code_version,
                   "run_at": run.created_at.isoformat(), "methodology": run.experiment.methodology, "limitations": run.experiment.limitations}
        resp = HttpResponse(json.dumps(payload, indent=2, default=str), content_type="application/json")
        resp["Content-Disposition"] = f'attachment; filename="experiment-run-{run.pk}.json"'
        return resp


@api_view(["GET"])
def algorithms(request):
    require(request, "research.view")
    return Response([{"key": k, "label": v[1], "defaults": v[2], "doc": (v[0].__doc__ or "").strip()} for k, v in REGISTRY.items()])


def ensure_research_workspace(org, user=None):
    """Registers the bundled reference datasets and reproduction experiments for an organization."""
    from .algorithms import checksum

    q, _ = ResearchQuestion.objects.get_or_create(organization=org, title="Can a distributed postal network choose sustainability improvements without degrading public service?",
                                                  defaults={"description": "SIH1754 research extension: evidence-aware, service-preserving decisions for distributed postal networks.", "created_by": user})
    Hypothesis.objects.get_or_create(organization=org, question=q, statement="Financial-only selection breaches service floors that a service-constrained planner protects, at a visible cost in NPV.",
                                     defaults={"metric": "Service gaps and 8-year NPV at 8%", "status": "supported", "created_by": user,
                                               "evidence_note": "Synthetic scenario: payback-only and NPV-only plans leave 3 service gaps; service-constrained plans leave none (computational, fictional data)."})
    Hypothesis.objects.get_or_create(organization=org, question=q, statement="Peer-group comparisons flag fewer low-demand rural offices as inefficient than a naive per-transaction ranking.",
                                     defaults={"metric": "Offices flagged by each method", "status": "untested", "created_by": user,
                                               "evidence_note": "Implemented as an experiment on workspace data; needs real office data to test."})
    Hypothesis.objects.get_or_create(organization=org, question=q, statement="Evidence-linked, context-sensitive recommendations increase appropriate, feasible decisions versus a strong service-aware checklist.",
                                     defaults={"metric": "Correct actions and missed critical service risks", "status": "untested", "created_by": user,
                                               "evidence_note": "Requires the planned matched-reviewer study. Not conducted."})
    datasets = {}
    for name, desc, synth, src in [("scenario.json", "Five fictional postal facilities and eleven candidate actions", True, "Constructed research example (SIH1754 extension)"),
                                   ("results.csv", "Reference results of the scenario study", True, "Output of research/study.py"),
                                   ("public_evidence.csv", "Selected numeric fields from dated public sources", False, "Manually transcribed from PIB and Department of Posts releases; see docs/SOURCES.md")]:
        datasets[name], _ = Dataset.objects.get_or_create(organization=org, name=name, defaults={
            "description": desc, "source": src, "synthetic": synth, "checksum": checksum(name), "path": name,
            "licence": "Research data; third-party documents not redistributed", "limitations": "Fictional values" if synth else "Needs second-reader verification", "created_by": user})
    specs = [
        ("Reproduce the scenario study", "p4p.study_reproduction", "Payback ranking alone", ["scenario.json", "results.csv"]),
        ("Minimum budget that protects services", "p4p.budget_boundary", "Unconstrained financial plan", ["scenario.json"]),
        ("Public evidence arithmetic", "p4p.public_evidence_audit", "Published totals", ["public_evidence.csv"]),
        ("Fair vs naive office comparison", "p4p.fair_comparison", "Network-wide kWh per transaction ranking", []),
        ("OCR accuracy on synthetic bills", "ocr.field_accuracy", "Manual entry", []),
        ("Offline sync reliability", "sync.reliability", "Naive retry", []),
        ("Budget sweep on workspace candidates", "org.portfolio_sweep", "Current budget", []),
    ]
    for name, algo, baseline, ds in specs:
        exp, created = Experiment.objects.get_or_create(organization=org, name=name, defaults={
            "question": q, "algorithm": algo, "baseline": baseline, "parameters": {}, "created_by": user,
            "methodology": REGISTRY[algo][0].__doc__.strip(), "limitations": "Computational results on the stated inputs. Not field-validated; not India Post performance."})
        if created:
            exp.datasets.set([datasets[d] for d in ds])
    return q


@api_view(["POST"])
def setup_workspace(request):
    m = require(request, "research.run")
    ensure_research_workspace(m.organization, request.user)
    return Response({"ok": True})

