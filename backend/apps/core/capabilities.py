"""Role -> capability matrix for Post4Planet. Server-side checks use capabilities, never role names directly.

Jurisdiction (Membership.scope_site) limits *where* a capability applies: a divisional officer scoped to a division
sees and acts only on that division's offices.
"""

ROLES = {
    "central_admin": "Central administration",
    "circle_admin": "Circle administrator",
    "regional_admin": "Regional administrator",
    "divisional_officer": "Divisional officer",
    "office_manager": "Branch / office manager",
    "field_staff": "Field staff",
    "finance": "Finance team",
    "sustainability_officer": "Sustainability officer",
    "auditor": "Auditor",
    "maintenance": "Maintenance team",
}

ALL = set(ROLES)
ADMIN_ROLE = "central_admin"  # The workspace creator; at least one must always remain.
ADMINS = {"central_admin", "circle_admin", "regional_admin"}
MANAGERS = ADMINS | {"divisional_officer", "sustainability_officer"}

CAPABILITIES = {
    "org.manage": {"central_admin"},
    "members.manage": ADMINS,
    "members.view": ALL - {"field_staff"},
    "audit.view": ADMINS | {"auditor"},
    "sites.view": ALL,
    "sites.manage": ADMINS | {"divisional_officer"},
    "evidence.submit": ALL - {"auditor"},
    "evidence.view_all": ALL - {"field_staff"},
    "evidence.verify": MANAGERS | {"auditor", "finance"},
    "evidence.delete": {"central_admin"},
    "assets.view": ALL,
    "assets.manage": MANAGERS | {"office_manager", "maintenance", "field_staff"},
    "readings.view": ALL,
    "readings.manage": MANAGERS | {"office_manager", "field_staff", "maintenance"},
    "factors.manage": {"central_admin", "sustainability_officer"},
    "esg.view": ALL - {"field_staff"},
    "esg.manage": MANAGERS | {"office_manager"},
    "governance.manage": ADMINS | {"auditor", "sustainability_officer"},
    "grievance.submit": ALL,
    "grievance.handle": ADMINS,
    "finance.view": MANAGERS | {"finance", "auditor"},
    "finance.manage": {"central_admin", "finance"},
    "services.view": ALL - {"field_staff"},
    "services.manage": ADMINS | {"divisional_officer"},
    "decisions.view": MANAGERS | {"finance", "auditor"},
    "decisions.model": MANAGERS | {"finance"},
    "decisions.approve": ADMINS,
    "projects.view": ALL - {"field_staff"},
    "projects.manage": MANAGERS,
    "projects.verify": ADMINS | {"auditor", "sustainability_officer"},
    "tasks.work": ALL,
    "expenses.record": {"central_admin", "finance", "divisional_officer"},
    "impact.view": ALL - {"field_staff"},
    "impact.record": MANAGERS | {"office_manager"},
    "care.report": ALL,
    "care.view_all": MANAGERS | {"office_manager", "maintenance", "auditor"},
    "care.triage": MANAGERS | {"office_manager"},
    "care.resolve": {"maintenance", "field_staff", "office_manager"},
    "care.verify": MANAGERS | {"office_manager"},
    "brsr.view": MANAGERS | {"auditor", "finance", "office_manager"},
    "brsr.respond": MANAGERS | {"office_manager"},
    "brsr.approve": ADMINS,
    "fleet.view": ALL - {"field_staff"},
    "fleet.log": ALL,
    "fleet.manage": MANAGERS | {"office_manager"},
    "resilience.view": ALL - {"field_staff"},
    "resilience.assess": MANAGERS | {"office_manager"},
    "research.view": MANAGERS | {"auditor", "finance"},
    "research.run": MANAGERS | {"auditor"},
    "reports.view": ALL - {"field_staff"},
    "reports.export": MANAGERS | {"auditor", "finance"},
    "reports.approve": ADMINS,
    "assistant.use": ALL,
}


def capabilities_for(roles):
    roles = set(roles or [])
    return sorted(cap for cap, allowed in CAPABILITIES.items() if roles & allowed)
