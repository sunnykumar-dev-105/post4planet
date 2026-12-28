// The fictional demo workspace: an in-memory stand-in for the Supabase endpoints the phone
// uses, run on the phone itself through an http MockClient. Nothing is sent over the network.
// It applies the rules the database applies on these paths (scope filtering, insert guards,
// unique constraints), so the demo goes through the real client, queue and sync code. The tests
// use the same class. It is not a substitute for the database tests in cloud/supabase/tests.
// Everything resets when the app restarts.
import 'dart:convert';
import 'dart:io';

import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

const demoUrl = 'https://demo0on0this0phone00.supabase.co'; // never contacted
const demoKey = 'sb_publishable_demo_on_this_phone';
const demoPassword = 'pw'; // demo personas only; the demo server is in memory on the phone
const org = '00000000-0000-4000-8000-0000000f0de1';

class DemoUser {
  DemoUser(this.id, this.email, this.password, this.roles, this.scopePath, this.name);
  final String id;
  final String email;
  final String password;
  final List<String> roles;
  final String? scopePath;
  final String name;
}

class DemoWorkspace {
  bool offline = false;
  int requests = 0;
  final users = <DemoUser>[
    DemoUser('u-ramesh', 'ramesh@example.test', demoPassword, ['postmaster'], 'NFC/NOR/RIV/R1/', 'Ramesh Yadav'),
    DemoUser('u-farah', 'farah@example.test', demoPassword, ['fleet_manager'], 'NFC/NOR/RIV/', 'Farah Khan'),
    DemoUser('u-lata', 'lata@example.test', demoPassword, ['verifier'], 'NFC/NOR/', 'Lata Menon'),
  ];
  final tokens = <String, String>{}; // access token -> user id
  final refreshTokens = <String, String>{};
  final expired = <String>{};
  final objects = <String, List<int>>{};
  final rows = <String, List<Map<String, dynamic>>>{'service_reports': [], 'disruptions': [], 'evidence': [], 'fuel_logs': []};
  final inserts = <String>[]; // order of accepted writes, for ordering checks
  int _n = 0;

  final units = <Map<String, dynamic>>[
    {'id': 'c', 'parent_id': null, 'kind': 'circle', 'name': 'Northfield Circle', 'code': 'NFC', 'path': 'NFC/', 'rural': false},
    {'id': 'n', 'parent_id': 'c', 'kind': 'region', 'name': 'North Region', 'code': 'NOR', 'path': 'NFC/NOR/', 'rural': false},
    {'id': 'riv', 'parent_id': 'n', 'kind': 'division', 'name': 'Riverside Division', 'code': 'RIV', 'path': 'NFC/NOR/RIV/', 'rural': false},
    {'id': 'r1', 'parent_id': 'riv', 'kind': 'branch_office', 'name': 'Kesar Branch Office', 'code': 'R1', 'path': 'NFC/NOR/RIV/R1/', 'rural': true},
    {'id': 'u1', 'parent_id': 'riv', 'kind': 'head_office', 'name': 'Riverside Head Office', 'code': 'U1', 'path': 'NFC/NOR/RIV/U1/', 'rural': false},
    {'id': 'hil', 'parent_id': 'n', 'kind': 'division', 'name': 'Hillcrest Division', 'code': 'HIL', 'path': 'NFC/NOR/HIL/', 'rural': false},
    {'id': 'hc1', 'parent_id': 'hil', 'kind': 'sub_office', 'name': 'Hillcrest Sub Office', 'code': 'HC1', 'path': 'NFC/NOR/HIL/HC1/', 'rural': false},
  ];
  final vehicles = <Map<String, dynamic>>[
    {'id': 'v1', 'unit_id': 'u1', 'label': 'RV-01', 'kind': 'van', 'fuel': 'diesel'},
    {'id': 'v2', 'unit_id': 'r1', 'label': 'RV-02', 'kind': 'two_wheeler', 'fuel': 'petrol'},
    {'id': 'v3', 'unit_id': 'u1', 'label': 'RV-E1', 'kind': 'electric_van', 'fuel': 'electric'},
    {'id': 'v9', 'unit_id': 'hc1', 'label': 'HC-01', 'kind': 'van', 'fuel': 'diesel'},
  ];

  http.Client client() => MockClient(handle);

  DemoUser? _user(http.Request r) {
    final t = (r.headers['Authorization'] ?? r.headers['authorization'] ?? '').replaceFirst('Bearer ', '');
    final id = tokens[t];
    if (id == null || expired.contains(t)) return null;
    return users.firstWhere((u) => u.id == id);
  }

  String? _pathOf(String unitId) => units.where((u) => u['id'] == unitId).map((u) => u['path'] as String).firstOrNull;
  bool _inScope(DemoUser u, String? path) => path != null && (u.scopePath == null || path.startsWith(u.scopePath!));

  http.Response _json(Object body, [int status = 200]) => http.Response(jsonEncode(body), status, headers: {'content-type': 'application/json'});
  http.Response _err(int status, String code, String message) => _json({'code': code, 'message': message}, status);

  Map<String, dynamic> _session(DemoUser u) {
    final access = 'a${_n++}', refresh = 'r${_n++}';
    tokens[access] = u.id;
    refreshTokens[refresh] = u.id;
    return {'access_token': access, 'refresh_token': refresh, 'expires_in': 3600, 'user': {'id': u.id, 'email': u.email}};
  }

  Future<http.Response> handle(http.Request r) async {
    requests++;
    if (offline) throw const SocketException('offline');
    if (r.headers['apikey'] != demoKey) return _err(401, 'PGRST301', 'Invalid API key');
    final path = r.url.path;
    if (path == '/auth/v1/token') {
      final body = jsonDecode(r.body) as Map;
      if (r.url.queryParameters['grant_type'] == 'password') {
        final u = users.where((x) => x.email == body['email'] && x.password == body['password']).firstOrNull;
        return u == null ? _json({'error': 'invalid_grant', 'error_description': 'Invalid login credentials'}, 400) : _json(_session(u));
      }
      final id = refreshTokens.remove(body['refresh_token']);
      return id == null ? _json({'error': 'invalid_grant'}, 400) : _json(_session(users.firstWhere((x) => x.id == id)));
    }
    if (path == '/auth/v1/logout') return http.Response('', 204);
    final u = _user(r);
    if (u == null) return _err(401, 'PGRST303', 'JWT expired');
    if (path.startsWith('/storage/v1/object/evidence/')) {
      final key = path.substring('/storage/v1/object/evidence/'.length);
      if (!u.roles.any((x) => const ['postmaster', 'field_staff', 'fleet_manager'].contains(x))) return _json({'statusCode': '403', 'error': 'Unauthorized', 'message': 'new row violates row-level security policy'}, 400);
      if (objects.containsKey(key)) return _json({'statusCode': '409', 'error': 'Duplicate', 'message': 'The resource already exists'}, 400);
      objects[key] = r.bodyBytes;
      return _json({'Key': 'evidence/$key'});
    }
    final table = path.replaceFirst('/rest/v1/', '');
    if (r.method == 'GET') return _select(u, table);
    if (r.method == 'POST') return _insert(u, table, (jsonDecode(r.body) as Map).cast<String, dynamic>(), r.headers['Prefer'] ?? '');
    return _err(405, 'PGRST000', 'not supported');
  }

  http.Response _select(DemoUser u, String table) {
    switch (table) {
      case 'memberships':
        return _json([
          {'org_id': org, 'roles': u.roles, 'scope_path': u.scopePath, 'display_name': u.name, 'organizations': {'name': 'Northfield Postal Circle (fictional demo)', 'is_demo': true}}
        ]);
      case 'units':
        // Units in scope, plus the units above it (shown by name only in the real policy).
        return _json(units.where((x) => _inScope(u, x['path'] as String) || (u.scopePath ?? '').startsWith(x['path'] as String)).toList());
      case 'vehicles':
        return _json(vehicles.where((v) => _inScope(u, _pathOf(v['unit_id'] as String))).toList());
      default:
        return _json((rows[table] ?? const []).where((x) => _inScope(u, _pathOf(x['unit_id'] as String))).toList());
    }
  }

  http.Response _insert(DemoUser u, String table, Map<String, dynamic> row, String prefer) {
    final list = rows[table]!;
    if (prefer.contains('ignore-duplicates') && list.any((x) => x['id'] == row['id'])) return http.Response('', 201);
    if (row['org_id'] != org) return _err(403, '42501', 'new row violates row-level security policy');
    var unit = row['unit_id'] as String?;
    if (table == 'fuel_logs') unit = vehicles.firstWhere((v) => v['id'] == row['vehicle_id'])['unit_id'] as String;
    if (unit != null && !_inScope(u, _pathOf(unit))) return _err(403, '42501', 'outside your jurisdiction');
    if (table == 'service_reports' && list.any((x) => x['unit_id'] == row['unit_id'] && x['week_start'] == row['week_start'])) {
      return _err(409, '23505', 'duplicate key value violates unique constraint "service_reports_one_per_week"');
    }
    if (table == 'disruptions' && row['photo_id'] != null && !rows['evidence']!.any((e) => e['id'] == row['photo_id'])) return _err(409, '23503', 'photo has not synced yet');
    if (table == 'fuel_logs' && row['evidence_id'] != null && !rows['evidence']!.any((e) => e['id'] == row['evidence_id'])) return _err(409, '23503', 'receipt photo has not synced yet');
    if (table == 'evidence') {
      if (!objects.containsKey(row['storage_path'])) return _err(400, '22023', 'file not uploaded');
      if (list.any((e) => e['sha256'] == row['sha256'])) return _err(409, '23505', 'duplicate key value violates unique constraint "evidence_org_id_sha256_key"');
    }
    list.add({...row, if (table == 'fuel_logs') 'unit_id': unit, 'status': table == 'disruptions' ? 'reported' : table == 'evidence' ? 'uploaded' : 'submitted', 'by': u.id});
    inserts.add('$table:${row['id']}');
    return http.Response('', 201);
  }
}

/// People a visitor can act as in the demo (email, label).
const demoPeople = <(String, String)>[
  ('ramesh@example.test', 'Ramesh · Postmaster'),
  ('farah@example.test', 'Farah · Fleet manager'),
  ('lata@example.test', 'Lata · Verifier'),
];
