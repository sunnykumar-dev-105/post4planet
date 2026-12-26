from django.conf import settings
from django.http import FileResponse, HttpResponseNotFound
from django.urls import include, path, re_path
from rest_framework.routers import DefaultRouter

from apps.accounts import views as acc
from apps.assistant import views as assistant
from apps.brsr import views as brsr
from apps.fleet import views as fleet
from apps.network import views as network
from apps.resilience import views as resilience
from apps.care import views as care
from apps.core import views as core
from apps.decisions import views as dec
from apps.delivery import views as delivery
from apps.esg import views as esg
from apps.evidence import views as evidence
from apps.finance import views as finance
from apps.impact import views as impact
from apps.operations import views as ops
from apps.reports import views as reports
from apps.research import views as research

router = DefaultRouter()
router.register("sites", core.SiteViewSet, basename="site")
router.register("audit", core.AuditViewSet, basename="audit")
router.register("revisions", core.RevisionViewSet, basename="revision")
router.register("evidence", evidence.EvidenceViewSet, basename="evidence")
router.register("indicators", ops.IndicatorViewSet, basename="indicator")
router.register("meters", ops.MeterViewSet, basename="meter")
router.register("readings", ops.ReadingViewSet, basename="reading")
router.register("emission-factors", ops.EmissionFactorViewSet, basename="emissionfactor")
router.register("assets", ops.AssetViewSet, basename="asset")
router.register("maintenance", ops.MaintenanceViewSet, basename="maintenance")
router.register("devices", ops.DeviceIntegrationViewSet, basename="device")
router.register("budgets", finance.BudgetViewSet, basename="budget")
router.register("reservations", finance.ReservationViewSet, basename="reservation")
router.register("services", dec.ServiceRequirementViewSet, basename="service")
router.register("candidates", dec.CandidateViewSet, basename="candidate")
router.register("scenarios", dec.ScenarioViewSet, basename="scenario")
router.register("plans", dec.PlanRunViewSet, basename="plan")
router.register("portfolios", delivery.PortfolioViewSet, basename="portfolio")
router.register("projects", delivery.ProjectViewSet, basename="project")
router.register("milestones", delivery.MilestoneViewSet, basename="milestone")
router.register("tasks", delivery.TaskViewSet, basename="task")
router.register("comments", delivery.CommentViewSet, basename="comment")
router.register("expenses", delivery.ExpenseViewSet, basename="expense")
router.register("baselines", impact.BaselineViewSet, basename="baseline")
router.register("targets", impact.TargetViewSet, basename="target")
router.register("outcomes", impact.OutcomeViewSet, basename="outcome")
router.register("issues", care.IssueViewSet, basename="issue")
router.register("routing-rules", care.RoutingRuleViewSet, basename="routingrule")
router.register("feedback", esg.FeedbackViewSet, basename="feedback")
router.register("policies", esg.PolicyViewSet, basename="policy")
router.register("risks", esg.RiskViewSet, basename="risk")
router.register("inspection-templates", esg.TemplateViewSet, basename="inspectiontemplate")
router.register("inspections", esg.InspectionViewSet, basename="inspection")
router.register("grievances", esg.GrievanceViewSet, basename="grievance")
router.register("findings", esg.FindingViewSet, basename="finding")
router.register("research/questions", research.QuestionViewSet, basename="rquestion")
router.register("research/hypotheses", research.HypothesisViewSet, basename="rhypothesis")
router.register("research/datasets", research.DatasetViewSet, basename="rdataset")
router.register("research/experiments", research.ExperimentViewSet, basename="rexperiment")
router.register("research/runs", research.RunViewSet, basename="rrun")
router.register("reports", reports.ReportViewSet, basename="report")
router.register("offices", network.OfficeProfileViewSet, basename="office")
router.register("brsr/principles", brsr.PrincipleViewSet, basename="brsrprinciple")
router.register("brsr/indicators", brsr.IndicatorViewSet, basename="brsrindicator")
router.register("brsr/responses", brsr.ResponseViewSet, basename="brsrresponse")
router.register("brsr/reports", brsr.BrsrReportViewSet, basename="brsrreport")
router.register("vehicles", fleet.VehicleViewSet, basename="vehicle")
router.register("fuel-logs", fleet.FuelLogViewSet, basename="fuellog")
router.register("routes", fleet.RouteViewSet, basename="route")
router.register("hazards", resilience.HazardViewSet, basename="hazard")

api = [
    path("health/", core.health),
    path("auth/csrf/", acc.csrf),
    path("auth/register/", acc.RegisterView.as_view()),
    path("auth/login/", acc.LoginView.as_view()),
    path("auth/logout/", acc.logout_view),
    path("auth/me/", acc.MeView.as_view()),
    path("auth/password/", acc.change_password),
    path("auth/delete-account/", acc.delete_account),
    path("auth/accept-invite/", acc.accept_invite),
    path("auth/invitation/", acc.invitation_info),
    path("auth/demo/", acc.demo_login),
    path("org/", acc.OrganizationView.as_view()),
    path("members/", acc.MembersView.as_view()),
    path("members/<int:pk>/", acc.MembersView.as_view()),
    path("invitations/", acc.InvitationsView.as_view()),
    path("invitations/<int:pk>/", acc.InvitationsView.as_view()),
    path("command-centre/", core.command_centre),
    path("search/", core.search),
    path("notifications/", core.notifications),
    path("notifications/read/", core.notifications_read),
    path("sync/", core.sync),
    path("environment/summary/", ops.environment_summary),
    path("readings-import/", ops.import_readings),
    path("readings-import/<int:pk>/undo/", ops.undo_import),
    path("readings-import/template/", ops.import_template),
    path("devices/push/", ops.device_push),
    path("finance/summary/", finance.summary),
    path("finance/appraise/", finance.appraise),
    path("finance/lifecycle/", finance.lifecycle),
    path("impact/summary/", impact.impact_summary),
    path("governance/summary/", esg.governance_summary),
    path("grievances/status/<str:code>/", esg.grievance_status),
    path("tasks-calendar/", delivery.calendar),
    path("tasks-escalate/", delivery.escalate),
    path("care/escalate/", care.escalate),
    path("research/algorithms/", research.algorithms),
    path("research/setup/", research.setup_workspace),
    path("reports-preview/", reports.preview),
    path("assistant/ask/", assistant.ask),
    path("assistant/status/", assistant.status),
    path("network/tree/", network.tree),
    path("network/benchmark/", network.benchmark_view),
    path("network/map/", network.map_points),
    path("brsr/compute/", brsr.compute),
    path("brsr/checklist/", brsr.checklist),
    path("fleet/summary/", fleet.summary),
    path("resilience/summary/", resilience.summary),
    path("resilience/simulate/", resilience.simulate),
    path("", include(router.urls)),
]


def spa(request, *args, **kwargs):
    """Serve the built web app for client-side routes. API and static paths never reach here."""
    index = settings.WEB_DIST / "index.html"
    if not index.exists():
        return HttpResponseNotFound("Web app not built. Run `npm run build` in web/ or use the Vite dev server on :5173.")
    return FileResponse(open(index, "rb"), content_type="text/html")


urlpatterns = [
    path("api/", include(api)),
    re_path(r"^(?!api/|static/).*$", spa),
]
