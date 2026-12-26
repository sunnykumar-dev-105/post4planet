"""Grounded assistant. Answers are assembled from records the caller is authorised to see, with citations.

Numbers come from the deterministic engines. An optional language model (if configured) may only rephrase the
grounded context; it receives no tools and cannot approve, modify or control anything.
"""
import json
import logging
import re
import urllib.request
from datetime import timedelta

from django.conf import settings
from django.db.models import Q
from django.utils import timezone
from rest_framework import exceptions
from rest_framework.decorators import api_view, throttle_classes
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle

from apps.core.permissions import has_capability, require

log = logging.getLogger(__name__)

GUIDES = {
    "bill": ("Recording a utility bill",
             "1. Open **Evidence Hub → Capture** and photograph or upload the bill.\n2. Check the quality warnings; retake blurred photos.\n"
             "3. Compare each extracted value with the document. Values in amber are uncertain.\n4. Correct anything wrong, choose the site and confirm.\n"
             "5. A reviewer (not you) verifies it. Until then it counts as *confirmed*, not *verified*."),
    "meter": ("Recording a meter reading", "Photograph the meter display, choose the meter, confirm the digits. Consumption is the difference from the last recorded index."),
    "issue": ("Reporting a problem", "Open **Field Operations → Report**, choose the place, category and add a photo. You get a reference number and updates."),
    "import": ("Importing a spreadsheet", "Download the CSV template, fill one row per reading (YYYY-MM-DD dates), upload it, review the preview and commit. Imports can be undone."),
    "plan": ("Building a plan", "Add candidate projects with costs and effects, set protected services in MissionGuard, create a scenario with budget and staff limits, then run it."),
}
GUIDES_HI = {
    "bill": ("बिजली/पानी का बिल दर्ज करना", "1. एविडेंस हब में बिल की फोटो लें।\n2. धुंधली फोटो दोबारा लें।\n3. हर निकाले गए मान को बिल से मिलाएँ और सही करें।\n4. साइट चुनकर पुष्टि करें। सत्यापन कोई दूसरा समीक्षक करेगा।"),
    "issue": ("समस्या की रिपोर्ट", "कैंपस केयर में जगह, श्रेणी चुनें और फोटो जोड़ें। आपको एक संदर्भ संख्या और अपडेट मिलेंगे।"),
}


class AssistantThrottle(UserRateThrottle):
    scope = "assistant"


def _cite(kind, obj_id, label, link):
    return {"type": kind, "id": obj_id, "label": label, "link": link}


def answer(m, question, language="en"):
    from apps.decisions.models import PlanRun, ServiceRequirement
    from apps.delivery.models import Task
    from apps.evidence.models import EvidenceFile
    from apps.operations.analytics import emissions
    from apps.operations.models import Reading

    org, user = m.organization, m.user
    q = question.lower()
    parts, cites = [], []

    if re.search(r"anomal|unusual|spike|strange|flag|असामान्य", q) and has_capability(m, "readings.view"):
        flagged = Reading.objects.filter(organization=org).exclude(flags=[]).select_related("site", "indicator").order_by("-period_end")[:6]
        if flagged:
            parts.append("**Readings with flags** (from cross-record checks):")
            for r in flagged:
                parts.append(f"- {r.site.name}, {r.indicator.name}, {r.period_start:%d %b}–{r.period_end:%d %b %Y}: {r.value} {r.unit}. {r.flags[0]}")
                cites.append(_cite("reading", r.id, f"{r.indicator.code} {r.period_end}", f"/environment?reading={r.id}"))
            parts.append("Suggested investigation: compare with the original bill, check the period boundaries, and ask the site owner whether occupancy or equipment changed.")
        else:
            parts.append("No readings currently carry anomaly flags.")

    if re.search(r"plan|why|optimi|select|chose|portfolio|योजना", q) and has_capability(m, "decisions.view"):
        recent = list(PlanRun.objects.filter(organization=org).select_related("scenario")[:20])
        run = next((r for r in recent if r.result.get("plan")), recent[0] if recent else None)
        if run and run.result.get("plan"):
            plan = run.result["plan"]
            parts.append(f"**Latest plan** ({run.scenario.name}, solver status {run.solver_status}): {run.result.get('status_text', '')}")
            parts.append(f"Capital ₹{plan['capital']:,.0f}; modelled NPV ₹{plan['npv']:,.0f}; service gaps: {', '.join(plan['service_gaps']) or 'none'}.")
            for e in (run.result.get("explanations") or [])[:8]:
                parts.append(f"- {'✔' if e['selected'] else '✖'} {e['name']}: {e['reason']}")
            cites.append(_cite("plan", run.id, run.scenario.name, f"/decisions?run={run.id}"))
        elif run:
            parts.append(f"The latest scenario run is **{run.solver_status}**. {run.result.get('infeasibility', {}).get('message', '')}")
            cites.append(_cite("plan", run.id, run.scenario.name, f"/decisions?run={run.id}"))

    if re.search(r"evidence|bill|invoice|receipt|document|find|search|बिल", q) and not re.search(r"how|कैसे", q):
        terms = [t for t in re.findall(r"[a-z0-9]{4,}", q) if t not in {"find", "evidence", "show", "search", "with", "about", "bill", "bills", "document", "documents", "that", "from"}]
        qs = EvidenceFile.objects.filter(organization=org, deleted_at__isnull=True)
        if not has_capability(m, "evidence.view_all"):
            qs = qs.filter(created_by=user)
        if m.scope_site:
            qs = qs.filter(site__path__startswith=m.scope_site.path)
        for t in terms[:4]:
            qs = qs.filter(Q(ocr_text__icontains=t) | Q(title__icontains=t) | Q(original_name__icontains=t) | Q(kind__icontains=t))
        found = list(qs.order_by("-created_at")[:6])
        if found:
            parts.append("**Matching evidence** you are allowed to see:")
            for e in found:
                parts.append(f"- #{e.pk} {e} ({e.get_kind_display()}, {e.get_status_display()})")
                cites.append(_cite("evidence", e.pk, str(e), f"/evidence/{e.pk}"))
        elif terms:
            parts.append("No evidence you can access matches those words.")

    if re.search(r"overdue|my work|task|today|deadline|काम", q):
        tasks = Task.objects.filter(organization=org, assignee=user).exclude(status="done").order_by("due_date")[:8]
        if tasks:
            parts.append("**Your open tasks:**")
            for t in tasks:
                late = " — overdue" if t.due_date and t.due_date < timezone.localdate() else ""
                parts.append(f"- {t.title} ({t.get_status_display()}{', due ' + t.due_date.strftime('%d %b') if t.due_date else ''}{late})")
                cites.append(_cite("task", t.id, t.title, f"/projects?task={t.id}"))
        else:
            parts.append("You have no open tasks assigned.")

    if re.search(r"emission|carbon|co2|ghg|कार्बन", q) and has_capability(m, "readings.view"):
        today = timezone.localdate()
        e = emissions(org, today - timedelta(days=364), today, m.scope_site)
        parts.append(f"**Emissions, last 12 months:** {float(e['total_kg_co2e']) / 1000:,.2f} tCO2e gross (scope 1: {float(e['by_scope'].get('1', 0)) / 1000:,.2f} t, scope 2: {float(e['by_scope'].get('2', 0)) / 1000:,.2f} t).")
        illustrative = [line["activity"] for line in e["lines"] if line.get("factor_status") == "illustrative"]
        if illustrative:
            parts.append(f"Factors for {', '.join(illustrative)} are illustrative defaults; verify them before external reporting.")
        cites.append(_cite("report", "emissions", "Emissions inventory", "/environment"))

    if re.search(r"service|missionguard|protect|access|सेवा", q) and has_capability(m, "services.view"):
        reqs = list(ServiceRequirement.objects.filter(organization=org, protected=True))
        bad = [r for r in reqs if r.status != "pass"]
        parts.append(f"**MissionGuard:** {len(reqs) - len(bad)} of {len(reqs)} protected services pass.")
        for r in bad[:6]:
            parts.append(f"- {r.name}: {r.status.upper()} (baseline {r.baseline_value if r.baseline_value is not None else 'unknown'}, floor {r.floor_value} {r.unit}). {r.interim_measure or ''}")
            cites.append(_cite("service", r.id, r.name, "/missionguard"))

    if re.search(r"suggest|investigat|what should|next step", q) and has_capability(m, "readings.view"):
        unverified = EvidenceFile.objects.filter(organization=org, status="confirmed").count()
        unknown = ServiceRequirement.objects.filter(organization=org, baseline_value__isnull=True).count()
        parts.append("**Suggested next checks:**")
        if unverified:
            parts.append(f"- {unverified} confirmed evidence item(s) await independent verification.")
        if unknown:
            parts.append(f"- {unknown} protected service(s) have an unknown baseline; measure them before approving plans.")
        parts.append("- Re-run the latest scenario's sensitivity to see which uncertain saving would change the plan.")

    for key, (title, body) in (GUIDES_HI if language == "hi" else GUIDES).items():
        if re.search(r"how|help|guide|कैसे|मदद", q) and key in q:
            parts.append(f"**{title}**\n{body}")
            cites.append(_cite("guide", key, title, "/help"))

    if re.search(r"draft|write|report|proposal", q) and has_capability(m, "reports.view") and not parts:
        parts.append("Open **Reports** to generate an evidence-linked draft from verified data. The assistant does not invent figures; every number in a draft comes from a saved record.")

    if not parts:
        parts.append("I can explain anomalies, the latest plan, protected services, emissions, your tasks, find evidence, or guide data entry. "
                     "Try: *Why was this plan selected?* or *How do I record a bill?*")
    if language == "hi" and not any(c["type"] == "guide" for c in cites):
        parts.append("_हिन्दी में केवल मार्गदर्शन उपलब्ध है; डेटा उत्तर अंग्रेज़ी में दिखाए जाते हैं।_")
    return "\n".join(parts), cites


def _provider_rephrase(question, grounded):
    if not (settings.ASSISTANT_PROVIDER and settings.ASSISTANT_API_KEY and settings.ASSISTANT_MODEL):
        return None
    system = ("Rephrase the CONTEXT to answer the QUESTION for an institutional user. Use only facts and numbers in CONTEXT. "
              "If CONTEXT does not answer it, say so. Never approve, change or promise anything.")
    try:
        if settings.ASSISTANT_PROVIDER == "anthropic":
            url = (settings.ASSISTANT_API_BASE or "https://api.anthropic.com") + "/v1/messages"
            body = {"model": settings.ASSISTANT_MODEL, "max_tokens": 700, "system": system,
                    "messages": [{"role": "user", "content": f"QUESTION: {question}\n\nCONTEXT:\n{grounded}"}]}
            headers = {"x-api-key": settings.ASSISTANT_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json"}
        else:
            url = settings.ASSISTANT_API_BASE.rstrip("/") + "/chat/completions"
            body = {"model": settings.ASSISTANT_MODEL, "messages": [{"role": "system", "content": system},
                                                                    {"role": "user", "content": f"QUESTION: {question}\n\nCONTEXT:\n{grounded}"}]}
            headers = {"Authorization": f"Bearer {settings.ASSISTANT_API_KEY}", "content-type": "application/json"}
        req = urllib.request.Request(url, data=json.dumps(body).encode(), headers=headers, method="POST")
        with urllib.request.urlopen(req, timeout=20) as resp:  # noqa: S310 - URL comes from server configuration only
            data = json.loads(resp.read())
        if settings.ASSISTANT_PROVIDER == "anthropic":
            return "".join(b.get("text", "") for b in data.get("content", []))
        return data["choices"][0]["message"]["content"]
    except Exception as exc:  # noqa: BLE001
        log.warning("Assistant provider failed: %s", type(exc).__name__)
        return None


@api_view(["POST"])
@throttle_classes([AssistantThrottle])
def ask(request):
    m = require(request, "assistant.use")
    question = str(request.data.get("question", "")).strip()[:1000]
    if not question:
        raise exceptions.ValidationError({"question": "Ask a question."})
    language = "hi" if request.data.get("language") == "hi" else "en"
    grounded, cites = answer(m, question, language)
    phrased = _provider_rephrase(question, grounded)
    return Response({"answer": phrased or grounded, "grounded_context": grounded, "citations": cites,
                     "mode": settings.ASSISTANT_PROVIDER if phrased else "grounded-rules", "provider_configured": bool(settings.ASSISTANT_PROVIDER and settings.ASSISTANT_API_KEY)})


@api_view(["GET"])
def status(request):
    require(request, "assistant.use")
    configured = bool(settings.ASSISTANT_PROVIDER and settings.ASSISTANT_API_KEY and settings.ASSISTANT_MODEL)
    return Response({"provider_configured": configured, "provider": settings.ASSISTANT_PROVIDER or None,
                     "message": "No AI provider is configured. Answers are assembled by rules from your authorised records." if not configured else "Answers are grounded in your records and rephrased by the configured provider."})
