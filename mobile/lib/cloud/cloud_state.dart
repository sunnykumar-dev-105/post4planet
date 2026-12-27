import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../api.dart' show ApiException;
import '../queue.dart';
import 'cloud_api.dart';
import 'cloud_sync.dart';
import 'field.dart';

/// Build-time defaults (both public): flutter build apk --dart-define=SUPABASE_URL=... --dart-define=SUPABASE_PUBLISHABLE_KEY=...
const defaultCloudUrl = String.fromEnvironment('SUPABASE_URL');
const defaultCloudKey = String.fromEnvironment('SUPABASE_PUBLISHABLE_KEY');

/// Signed-in cloud person, their workspace and jurisdiction, and what the phone has cached for offline work.
class CloudState extends ChangeNotifier {
  CloudState({required this.api, required this.queue, required this.pendingDir}) : syncer = CloudSyncer(queue, api);
  final CloudApi api;
  final OfflineQueue queue;
  final CloudSyncer syncer;
  final String pendingDir;

  List<Membership> memberships = [];
  Membership? membership;
  List<Unit> units = [];
  List<Vehicle> vehicles = [];
  List<Map<String, dynamic>> reports = [];
  List<Map<String, dynamic>> disruptions = [];
  DateTime? refreshedAt;
  bool online = true;
  bool sessionExpired = false;
  int unsent = 0;
  String? loadError;

  bool get signedIn => api.session != null && membership != null;
  bool can(String cap) => membership?.can(cap) ?? false;
  QueueScope? get scope => api.session == null || membership == null ? null : QueueScope(user: api.session!.userId, org: membership!.orgId, server: api.url);
  List<Unit> get offices => officesInScope(units, membership?.scopePath);

  /// The unit a person's jurisdiction starts at ("Riverside Division"), or the whole network.
  String get jurisdiction {
    final sp = membership?.scopePath;
    if (sp == null || sp.isEmpty) return 'Whole network';
    final top = units.where((u) => u.path == sp).toList();
    return top.isEmpty ? 'Your jurisdiction' : '${top.first.name} (${kindLabel[top.first.kind] ?? top.first.kind})';
  }

  String get _cacheKey => 'cloud|${api.url}|${membership?.orgId}|${api.session?.userId}';
  static String _orgKey(String url, String user) => 'cloud-org|$url|$user';

  Future<void> start() async {
    await api.load();
    if (api.session == null) return;
    await _restoreCache();
    await reload();
  }

  Future<void> signIn(String email, String password) async {
    await api.signIn(email, password);
    sessionExpired = false;
    await reload();
    if (membership == null) {
      final msg = loadError ?? 'This account is not a member of any workspace yet. Ask your administrator for an invitation.';
      await api.signOut();
      throw ApiException(403, msg);
    }
  }

  Future<void> signOut() async {
    await api.signOut();
    memberships = [];
    membership = null;
    units = [];
    vehicles = [];
    reports = [];
    disruptions = [];
    notifyListeners();
  }

  Future<void> chooseWorkspace(String orgId) async {
    membership = memberships.firstWhere((m) => m.orgId == orgId, orElse: () => memberships.first);
    await (await SharedPreferences.getInstance()).setString(_orgKey(api.url, api.session!.userId), membership!.orgId);
    units = [];
    vehicles = [];
    reports = [];
    disruptions = [];
    await _restoreCache();
    await reload();
  }

  /// Loads memberships and the field data visible to this person. Offline, the cached copy stays in use.
  Future<void> reload() async {
    final s = api.session;
    if (s == null) return;
    try {
      final ms = await api.select('memberships', 'select=org_id,roles,scope_path,display_name,organizations(name,is_demo)&user_id=eq.${s.userId}&active=is.true');
      memberships = ms.map(Membership.fromJson).toList();
      final saved = (await SharedPreferences.getInstance()).getString(_orgKey(api.url, s.userId));
      membership = memberships.isEmpty ? null : memberships.firstWhere((m) => m.orgId == saved, orElse: () => memberships.first);
      if (membership == null) {
        loadError = 'This account is not a member of any workspace yet. Ask your administrator for an invitation.';
        notifyListeners();
        return;
      }
      final org = membership!.orgId;
      final since = mondayOf(DateTime.now().subtract(const Duration(days: 35)));
      final results = await Future.wait([
        api.select('units', 'select=id,parent_id,kind,name,code,path,rural&org_id=eq.$org&active=is.true&order=path'),
        api.select('vehicles', 'select=id,unit_id,label,kind,fuel&org_id=eq.$org&active=is.true&order=label'),
        api.select('service_reports', 'select=id,unit_id,week_start,status&org_id=eq.$org&week_start=gte.$since'),
        api.select('disruptions', 'select=id,unit_id,kind,severity,status,started_at,description&org_id=eq.$org&status=in.(reported,reopened)&order=started_at.desc'),
      ]);
      units = results[0].map(Unit.fromJson).toList();
      vehicles = results[1].map(Vehicle.fromJson).toList();
      reports = results[2];
      disruptions = results[3];
      refreshedAt = DateTime.now();
      loadError = null;
      online = true;
      await _saveCache();
    } on ApiException catch (e) {
      if (e.offline) {
        online = false;
      } else if (e.status == 401) {
        await _expire();
      } else {
        loadError = e.message;
      }
    }
    await refreshCount();
    notifyListeners();
  }

  Future<void> _saveCache() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_cacheKey, jsonEncode({
      'memberships': memberships.map((m) => m.toJson()).toList(),
      'units': units.map((u) => u.toJson()).toList(), 'vehicles': vehicles.map((v) => v.toJson()).toList(),
      'reports': reports, 'disruptions': disruptions, 'at': refreshedAt?.toIso8601String(),
    }));
  }

  Future<void> _restoreCache() async {
    final s = api.session;
    if (s == null) return;
    final prefs = await SharedPreferences.getInstance();
    final saved = prefs.getString(_orgKey(api.url, s.userId));
    if (membership == null && saved != null) {
      // Offline start: rebuild the membership from the cache of the workspace used last.
      final raw = prefs.getString('cloud|${api.url}|$saved|${s.userId}');
      if (raw != null) {
        final j = jsonDecode(raw) as Map<String, dynamic>;
        memberships = (j['memberships'] as List).map((m) => Membership.fromJson((m as Map).cast<String, dynamic>())).toList();
        membership = memberships.where((m) => m.orgId == saved).firstOrNull;
      }
    }
    if (membership == null) return;
    final raw = prefs.getString(_cacheKey);
    if (raw == null) return;
    final j = jsonDecode(raw) as Map<String, dynamic>;
    units = (j['units'] as List).map((u) => Unit.fromJson((u as Map).cast<String, dynamic>())).toList();
    vehicles = (j['vehicles'] as List).map((v) => Vehicle.fromJson((v as Map).cast<String, dynamic>())).toList();
    reports = (j['reports'] as List).map((r) => (r as Map).cast<String, dynamic>()).toList();
    disruptions = (j['disruptions'] as List).map((r) => (r as Map).cast<String, dynamic>()).toList();
    refreshedAt = j['at'] == null ? null : DateTime.tryParse(j['at'] as String);
    notifyListeners();
  }

  Future<void> _expire() async {
    sessionExpired = true;
    await api.signOut();
    membership = null;
    notifyListeners();
  }

  Future<void> enqueue(QueueItem item) async {
    final sc = scope;
    if (sc == null) throw StateError('Sign in before saving work.');
    await queue.add(item, sc);
    await refreshCount();
  }

  /// Offices with a weekly report waiting on this phone.
  Future<Set<String>> queuedReportOffices(String week) async {
    final sc = scope;
    if (sc == null) return {};
    return {
      for (final i in await queue.unsent(sc))
        if (i.kind == 'service_reports' && i.payload['week_start'] == week) i.payload['unit_id'] as String
    };
  }

  Future<void> refreshCount() async {
    final sc = scope;
    unsent = sc == null ? 0 : (await queue.unsent(sc)).where((i) => cloudTables.contains(i.kind)).length;
    notifyListeners();
  }

  Future<String> sync() async {
    final sc = scope;
    if (sc == null) return 'Sign in to sync.';
    final r = await syncer.flush(sc);
    if (syncer.needsSignIn) {
      await _expire();
      return 'Your session expired. Sign in again; your saved items are kept.';
    }
    await refreshCount();
    if (r.synced > 0) unawaited(reload());
    return r.failed == 0 ? (r.synced == 0 ? (unsent == 0 ? 'Nothing to sync.' : 'Saved on this phone; will send when online.') : 'Sent ${r.synced} item(s).') : 'Sent ${r.synced}; ${r.failed} need attention.';
  }
}
