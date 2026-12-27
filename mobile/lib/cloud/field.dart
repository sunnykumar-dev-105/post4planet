// Pure field logic for the cloud edition: jurisdiction, weekly status, receipt
// suggestions and key checks. No Flutter imports, so all of it is unit-tested.
import 'dart:convert';

/// Offices are every unit below division level.
const officeKinds = {'head_office', 'sub_office', 'branch_office', 'sorting_hub', 'mail_office'};

const kindLabel = {
  'circle': 'Circle', 'region': 'Region', 'division': 'Division', 'head_office': 'Head office', 'sub_office': 'Sub office',
  'branch_office': 'Branch office', 'sorting_hub': 'Sorting hub', 'mail_office': 'Mail office',
};

class Unit {
  const Unit({required this.id, required this.parentId, required this.kind, required this.name, required this.code, required this.path, this.rural = false});
  final String id;
  final String? parentId;
  final String kind;
  final String name;
  final String code;
  final String path;
  final bool rural;
  bool get isOffice => officeKinds.contains(kind);

  factory Unit.fromJson(Map<String, dynamic> j) => Unit(
      id: j['id'] as String, parentId: j['parent_id'] as String?, kind: j['kind'] as String, name: j['name'] as String,
      code: j['code'] as String, path: (j['path'] ?? '') as String, rural: j['rural'] == true);
  Map<String, dynamic> toJson() => {'id': id, 'parent_id': parentId, 'kind': kind, 'name': name, 'code': code, 'path': path, 'rural': rural};
}

class Vehicle {
  const Vehicle({required this.id, required this.unitId, required this.label, required this.kind, required this.fuel});
  final String id;
  final String unitId;
  final String label;
  final String kind;
  final String fuel;
  bool get electric => fuel == 'electric';
  factory Vehicle.fromJson(Map<String, dynamic> j) =>
      Vehicle(id: j['id'] as String, unitId: j['unit_id'] as String, label: j['label'] as String, kind: j['kind'] as String, fuel: j['fuel'] as String);
  Map<String, dynamic> toJson() => {'id': id, 'unit_id': unitId, 'label': label, 'kind': kind, 'fuel': fuel};
}

/// One membership: roles and a jurisdiction. scopePath null means the whole network.
class Membership {
  const Membership({required this.orgId, required this.orgName, required this.roles, required this.scopePath, required this.displayName, this.isDemo = false});
  final String orgId;
  final String orgName;
  final List<String> roles;
  final String? scopePath;
  final String displayName;
  final bool isDemo;

  factory Membership.fromJson(Map<String, dynamic> j) {
    final org = (j['organizations'] as Map?)?.cast<String, dynamic>() ?? const {};
    return Membership(
      orgId: j['org_id'] as String, orgName: (org['name'] ?? 'Workspace') as String, roles: ((j['roles'] as List?) ?? const []).cast<String>(),
      scopePath: j['scope_path'] as String?, displayName: (j['display_name'] ?? '') as String, isDemo: org['is_demo'] == true,
    );
  }
  Map<String, dynamic> toJson() => {'org_id': orgId, 'organizations': {'name': orgName, 'is_demo': isDemo}, 'roles': roles, 'scope_path': scopePath, 'display_name': displayName};

  Set<String> get capabilities => {for (final r in roles) ...?roleCapabilities[r]};
  bool can(String cap) => capabilities.contains(cap);
}

/// Mirror of app.role_capabilities, used only to choose what the phone shows.
/// The database decides every write; hiding a button is never the protection.
const roleCapabilities = <String, List<String>>{
  'admin': ['org.manage', 'member.manage', 'unit.manage', 'service.manage', 'disruption.assign', 'evidence.upload', 'evidence.confirm', 'indicator.submit', 'plan.create', 'plan.approve', 'budget.manage', 'project.manage', 'fleet.manage', 'audit.read', 'research.run'],
  'circle_head': ['unit.manage', 'service.manage', 'disruption.assign', 'plan.approve', 'audit.read', 'research.run'],
  'division_manager': ['unit.manage', 'service.manage', 'disruption.assign', 'disruption.resolve', 'evidence.upload', 'evidence.confirm', 'indicator.submit', 'plan.create', 'project.manage', 'fleet.manage', 'research.run'],
  'postmaster': ['service.report', 'disruption.report', 'disruption.resolve', 'evidence.upload', 'evidence.confirm', 'indicator.submit', 'fuel.log', 'project.complete'],
  'field_staff': ['service.report', 'disruption.report', 'evidence.upload', 'fuel.log'],
  'fleet_manager': ['fleet.manage', 'fuel.log', 'evidence.upload', 'evidence.confirm'],
  'finance': ['plan.approve', 'budget.manage', 'audit.read'],
  'verifier': ['evidence.verify', 'indicator.verify', 'service.verify', 'disruption.verify', 'project.verify', 'audit.read'],
  'analyst': ['plan.create', 'research.run'],
};

const roleLabel = {
  'admin': 'Administrator', 'circle_head': 'Circle head', 'division_manager': 'Division manager', 'postmaster': 'Postmaster', 'field_staff': 'Field staff',
  'fleet_manager': 'Fleet manager', 'finance': 'Finance', 'verifier': 'Verifier', 'analyst': 'Analyst',
};

bool inScope(String? scopePath, String unitPath) => scopePath == null || scopePath.isEmpty || unitPath.startsWith(scopePath);

/// Offices this person can report for, in hierarchy order.
List<Unit> officesInScope(List<Unit> units, String? scopePath) =>
    units.where((u) => u.isOffice && inScope(scopePath, u.path)).toList()..sort((a, b) => a.path.compareTo(b.path));

/// Names of the units above an office ("North Region › Riverside Division").
String ancestry(List<Unit> units, Unit u) {
  final byId = {for (final x in units) x.id: x};
  final names = <String>[];
  var p = u.parentId == null ? null : byId[u.parentId];
  while (p != null && names.length < 6) {
    names.insert(0, p.name);
    p = p.parentId == null ? null : byId[p.parentId];
  }
  return names.join(' › ');
}

String isoDate(DateTime d) => '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

/// Monday of the week containing [d] (ISO weeks, local calendar date).
String mondayOf(DateTime d) {
  final day = DateTime(d.year, d.month, d.day);
  return isoDate(day.subtract(Duration(days: day.weekday - DateTime.monday)));
}

/// The week a field report is normally for: last completed week.
String lastWeek(DateTime today) => mondayOf(DateTime(today.year, today.month, today.day).subtract(const Duration(days: 7)));

enum OfficeState { disrupted, due, reported }

class OfficeWeek {
  const OfficeWeek(this.office, this.state, this.openDisruptions, this.queued);
  final Unit office;
  final OfficeState state;
  final int openDisruptions;
  final bool queued;
}

/// Status of each office for [week]: an open disruption first, then whether the week's report exists.
/// Reports still waiting on this phone count as sent for planning the day, and are marked as queued.
List<OfficeWeek> officeWeeks(List<Unit> offices, String week, List<Map<String, dynamic>> reports, List<Map<String, dynamic>> disruptions, {Set<String> queuedReports = const {}}) {
  final reported = {for (final r in reports) if (r['week_start'] == week && r['status'] != 'rejected') r['unit_id'] as String};
  final open = <String, int>{};
  for (final d in disruptions) {
    if (d['status'] == 'reported' || d['status'] == 'reopened') open[d['unit_id'] as String] = (open[d['unit_id'] as String] ?? 0) + 1;
  }
  final out = [
    for (final o in offices)
      OfficeWeek(o, (open[o.id] ?? 0) > 0 ? OfficeState.disrupted : (reported.contains(o.id) || queuedReports.contains(o.id) ? OfficeState.reported : OfficeState.due), open[o.id] ?? 0,
          queuedReports.contains(o.id) && !reported.contains(o.id)),
  ];
  out.sort((a, b) => a.state.index != b.state.index ? a.state.index - b.state.index : a.office.path.compareTo(b.office.path));
  return out;
}

/// Values pulled from bill, meter or receipt text. Each is a guess a person must check.
/// Same patterns as the web app (cloud/app/src/data/ocr.ts), so both clients suggest the same values.
class Suggested {
  String? resource;
  double? value;
  double? costInr;
  String? periodStart;
  String? periodEnd;
  String? meter;
  double? litres;
  double? odometerKm;
  String? filledOn;
  bool get isEmpty => resource == null && costInr == null && periodStart == null && meter == null && litres == null && odometerKm == null && filledOn == null;
  Map<String, dynamic> toJson() => {
        if (resource != null) 'resource': resource, if (value != null) 'value': value, if (costInr != null) 'cost_inr': costInr,
        if (periodStart != null) 'period_start': periodStart, if (periodEnd != null) 'period_end': periodEnd, if (meter != null) 'meter': meter,
        if (litres != null) 'litres': litres, if (odometerKm != null) 'odometer_km': odometerKm, if (filledOn != null) 'filled_on': filledOn,
      };
}

double _num(String s) => double.parse(s.replaceAll(',', ''));

String? _iso(String s) {
  final m = RegExp(r'(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})').firstMatch(s);
  if (m == null) return null;
  final y = m[3]!.length == 2 ? 2000 + int.parse(m[3]!) : int.parse(m[3]!);
  final mo = int.parse(m[2]!), d = int.parse(m[1]!);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  final dt = DateTime(y, mo, d);
  if (dt.month != mo) return null; // 31 February and similar
  return isoDate(dt);
}

Suggested suggestFields(String text) {
  final t = text.replaceAll('\r', '');
  final out = Suggested();
  final kwh = RegExp(r'([\d,]+(?:\.\d+)?)[ \t]*(?:kwh|units)\b', caseSensitive: false).firstMatch(t);
  final kl = RegExp(r'([\d,]+(?:\.\d+)?)[ \t]*(?:kl|kilo\s*litres?|m3|cubic)\b', caseSensitive: false).firstMatch(t);
  final labelled = RegExp(r'(?:units?\s*(?:consumed|billed)?|net\s*units|kwh)\s*[:\-]?\s*([\d,]+(?:\.\d+)?)', caseSensitive: false).firstMatch(t);
  if (kwh != null) {
    out..resource = 'electricity_kwh'..value = _num(kwh[1]!);
  } else if (kl != null) {
    out..resource = 'water_kl'..value = _num(kl[1]!);
  } else if (labelled != null) {
    out..resource = 'electricity_kwh'..value = _num(labelled[1]!);
  }
  final amount = RegExp(r'(?:net\s*amount|amount\s*payable|total\s*(?:amount|payable)|bill\s*amount|amount\s*due)\s*(?:\(?(?:rs\.?|inr|₹)\)?)?\s*[:\-]?\s*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)', caseSensitive: false).firstMatch(t);
  if (amount != null) out.costInr = _num(amount[1]!);
  final period = RegExp(r'(\d{1,2}[./-]\d{1,2}[./-]\d{2,4})\s*(?:to|-|–)\s*(\d{1,2}[./-]\d{1,2}[./-]\d{2,4})', caseSensitive: false).firstMatch(t);
  if (period != null) {
    out..periodStart = _iso(period[1]!)..periodEnd = _iso(period[2]!);
  }
  final meter = RegExp(r'meter\s*(?:no\.?|number|id)\s*[:\-]?\s*([A-Z0-9-]{4,})', caseSensitive: false).firstMatch(t);
  if (meter != null) out.meter = meter[1];
  final litres = RegExp(r'(?:litres?|ltrs?|volume|qty)\s*[:\-]?\s*([\d,]+(?:\.\d+)?)', caseSensitive: false).firstMatch(t) ?? RegExp(r'([\d,]+(?:\.\d+)?)[ \t]*(?:litres?|ltrs?|L)\b').firstMatch(t);
  if (litres != null) out.litres = _num(litres[1]!);
  final odo = RegExp(r'(?:odometer|odo|km reading)\s*[:\-]?\s*([\d,]+(?:\.\d+)?)', caseSensitive: false).firstMatch(t);
  if (odo != null) out.odometerKm = _num(odo[1]!);
  final date = RegExp(r'(?:date|dated)\s*[:\-]?\s*(\d{1,2}[./-]\d{1,2}[./-]\d{2,4})', caseSensitive: false).firstMatch(t);
  if (date != null) out.filledOn = _iso(date[1]!);
  return out;
}

/// Cloud URLs must be a Supabase project address; anything else is refused before any request.
String? checkCloudUrl(String url) {
  final u = url.trim().replaceAll(RegExp(r'/+$'), '');
  return RegExp(r'^https://[a-z0-9]{20}\.supabase\.co$').hasMatch(u) ? null : 'Use the project address, like https://abcdefghijklmnopqrst.supabase.co';
}

/// Only a publishable (public) key may live on a phone. Secret and service-role keys are refused.
String? checkPublishableKey(String key) {
  final k = key.trim();
  if (k.isEmpty) return 'Paste the publishable key from the project’s API settings.';
  if (k.startsWith('sb_secret_')) return 'That is a secret key. Never put it on a phone; use the publishable key.';
  if (k.startsWith('sb_publishable_')) return null;
  final parts = k.split('.');
  if (parts.length == 3) {
    try {
      final payload = jsonDecode(utf8.decode(base64Url.decode(base64Url.normalize(parts[1])))) as Map;
      if (payload['role'] == 'anon') return null;
      return 'That key has the "${payload['role']}" role. Only the publishable (anon) key may be used here.';
    } catch (_) {
      return 'This does not look like a Supabase key.';
    }
  }
  return 'This does not look like a Supabase publishable key.';
}

/// QR codes on vehicles and offices hold plain text: a vehicle label ("RV-02") or an office code ("R1"),
/// optionally prefixed "P4P:". The phone matches it against what this person may see; links are never opened.
({Vehicle? vehicle, Unit? office}) resolveTag(String raw, List<Vehicle> vehicles, List<Unit> offices) {
  var code = raw.trim();
  if (code.toUpperCase().startsWith('P4P:')) code = code.substring(4).trim();
  if (code.isEmpty || code.length > 60 || code.contains('://')) return (vehicle: null, office: null);
  final up = code.toUpperCase();
  for (final v in vehicles) {
    if (v.label.toUpperCase() == up) return (vehicle: v, office: null);
  }
  for (final o in offices) {
    if (o.code.toUpperCase() == up) return (vehicle: null, office: o);
  }
  return (vehicle: null, office: null);
}

/// Storage file names follow the database rule [A-Za-z0-9._-]{1,100}.
String safeFileName(String name, String mime) {
  final ext = mime == 'application/pdf' ? 'pdf' : mime == 'image/png' ? 'png' : mime == 'image/webp' ? 'webp' : 'jpg';
  var base = name.replaceAll(RegExp(r'\.[^.]+$'), '').replaceAll(RegExp(r'[^A-Za-z0-9._-]+'), '-').replaceAll(RegExp(r'^[-.]+|[-.]+$'), '');
  if (base.length > 60) base = base.substring(0, 60);
  if (base.isEmpty) base = 'file';
  return '$base.$ext';
}

String? mimeFor(String path) {
  final p = path.toLowerCase();
  if (p.endsWith('.jpg') || p.endsWith('.jpeg')) return 'image/jpeg';
  if (p.endsWith('.png')) return 'image/png';
  if (p.endsWith('.webp')) return 'image/webp';
  if (p.endsWith('.pdf')) return 'application/pdf';
  return null;
}
