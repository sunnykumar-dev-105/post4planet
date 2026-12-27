import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:post4planet_field/api.dart';
import 'package:post4planet_field/cloud/cloud_api.dart';
import 'package:post4planet_field/cloud/cloud_sync.dart';
import 'package:post4planet_field/cloud/field.dart';
import 'package:post4planet_field/queue.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

import 'fake_supabase.dart';

Future<OfflineQueue> tempQueue() async => OfflineQueue.open(path: '${(await Directory.systemTemp.createTemp('cq')).path}/q.db', factory: databaseFactoryFfi);

Future<String> jpeg([List<int> extra = const []]) async {
  final f = File('${(await Directory.systemTemp.createTemp('img')).path}/IMG 0001.jpg')..writeAsBytesSync([0xff, 0xd8, 0xff, 0xe0, ...extra]);
  return f.path;
}

String jwt(Map<String, dynamic> payload) => 'eyJhbGciOiJIUzI1NiJ9.${base64Url.encode(utf8.encode(jsonEncode(payload))).replaceAll('=', '')}.sig';

Future<(FakeSupabase, CloudApi, QueueScope)> signedIn(String email) async {
  final fake = FakeSupabase();
  final api = CloudApi(url: projectUrl, key: publishableKey, client: fake.client(), store: MemorySessionStore());
  await api.signIn(email, 'pw');
  return (fake, api, QueueScope(user: api.session!.userId, org: org, server: projectUrl));
}

void main() {
  sqfliteFfiInit();

  group('jurisdiction and weekly status', () {
    final units = [
      const Unit(id: 'riv', parentId: null, kind: 'division', name: 'Riverside', code: 'RIV', path: 'N/RIV/'),
      const Unit(id: 'r1', parentId: 'riv', kind: 'branch_office', name: 'Kesar', code: 'R1', path: 'N/RIV/R1/', rural: true),
      const Unit(id: 'u1', parentId: 'riv', kind: 'head_office', name: 'Riverside HO', code: 'U1', path: 'N/RIV/U1/'),
      const Unit(id: 'h1', parentId: null, kind: 'sub_office', name: 'Hill', code: 'H1', path: 'N/HIL/H1/'),
    ];

    test('offices are the units below division level inside the scope path', () {
      expect(officesInScope(units, null).map((u) => u.code), ['H1', 'R1', 'U1']);
      expect(officesInScope(units, 'N/RIV/').map((u) => u.code), ['R1', 'U1']);
      expect(officesInScope(units, 'N/RIV/R1/').map((u) => u.code), ['R1']);
      expect(inScope('N/RIV/R1/', 'N/RIV/R10/'), isFalse, reason: 'paths end with a slash, so R1 never matches R10');
      expect(ancestry(units, units[1]), 'Riverside');
    });

    test('ISO weeks start on Monday; field reports default to the last completed week', () {
      expect(mondayOf(DateTime(2026, 12, 28)), '2026-12-28'); // a Monday
      expect(mondayOf(DateTime(2027, 1, 3)), '2026-12-28'); // Sunday of the same week
      expect(lastWeek(DateTime(2026, 12, 30)), '2026-12-21');
    });

    test('disrupted offices come first, then due, then reported; queued reports are marked', () {
      final w = officeWeeks(officesInScope(units, 'N/RIV/'), '2026-12-21', [
        {'unit_id': 'u1', 'week_start': '2026-12-21', 'status': 'submitted'},
        {'unit_id': 'r1', 'week_start': '2026-12-14', 'status': 'submitted'},
      ], [
        {'unit_id': 'u1', 'status': 'reported'},
        {'unit_id': 'r1', 'status': 'resolved'},
      ]);
      expect(w.map((x) => (x.office.code, x.state)), [('U1', OfficeState.disrupted), ('R1', OfficeState.due)]);
      final q = officeWeeks(officesInScope(units, 'N/RIV/R1/'), '2026-12-21', const [], const [], queuedReports: {'r1'});
      expect(q.single.state, OfficeState.reported);
      expect(q.single.queued, isTrue);
    });

    test('a rejected report does not count as reported', () {
      final w = officeWeeks([units[1]], '2026-12-21', [{'unit_id': 'r1', 'week_start': '2026-12-21', 'status': 'rejected'}], const []);
      expect(w.single.state, OfficeState.due);
    });
  });

  group('OCR suggestions (same patterns as the web app)', () {
    test('electricity bill', () {
      final g = suggestFields('Northfield Power (fictional)\nMeter No: NF-20931\nBilling period 01/03/2026 to 01/04/2026\nUnits consumed 4812 kWh\nAmount payable Rs. 45,230.50');
      expect(g.resource, 'electricity_kwh');
      expect(g.value, 4812);
      expect(g.costInr, 45230.5);
      expect(g.periodStart, '2026-03-01');
      expect(g.periodEnd, '2026-04-01');
      expect(g.meter, 'NF-20931');
    });

    test('fuel receipt', () {
      final g = suggestFields('FUEL STATION (FICTIONAL)\nDate: 14-12-2026\nProduct DIESEL\nVolume: 32.50\nOdometer: 48,210\nTotal amount: 3,055.00');
      expect(g.litres, 32.5);
      expect(g.odometerKm, 48210);
      expect(g.filledOn, '2026-12-14');
      expect(g.costInr, 3055);
    });

    test('impossible dates and empty text give no suggestion', () {
      expect(suggestFields('Date: 31/02/2026').filledOn, isNull);
      expect(suggestFields('hello').isEmpty, isTrue);
    });
  });

  group('keys and tags', () {
    test('only a Supabase project address is accepted', () {
      expect(checkCloudUrl(projectUrl), isNull);
      expect(checkCloudUrl('$projectUrl/'), isNull);
      expect(checkCloudUrl('http://abcdefghijklmnopqrst.supabase.co'), isNotNull);
      expect(checkCloudUrl('https://evil.example.com'), isNotNull);
    });

    test('secret and service-role keys are refused on the phone', () {
      expect(checkPublishableKey('sb_publishable_abc'), isNull);
      expect(checkPublishableKey(jwt({'role': 'anon', 'ref': 'x'})), isNull);
      expect(checkPublishableKey('sb_secret_abc'), contains('secret'));
      expect(checkPublishableKey(jwt({'role': 'service_role'})), contains('service_role'));
      expect(checkPublishableKey(''), isNotNull);
      expect(checkPublishableKey('not-a-key'), isNotNull);
    });

    test('tags resolve only to visible vehicles or offices and never to links', () {
      const vs = [Vehicle(id: 'v2', unitId: 'r1', label: 'RV-02', kind: 'van', fuel: 'diesel')];
      const os = [Unit(id: 'r1', parentId: null, kind: 'branch_office', name: 'Kesar', code: 'R1', path: 'R1/')];
      expect(resolveTag('rv-02', vs, os).vehicle?.id, 'v2');
      expect(resolveTag('P4P: R1', vs, os).office?.id, 'r1');
      expect(resolveTag('https://example.com/RV-02', vs, os).vehicle, isNull);
      expect(resolveTag('HC-01', vs, os).vehicle, isNull);
    });

    test('file names follow the storage rule', () {
      expect(safeFileName('IMG 0001 (2).JPG', 'image/jpeg'), 'IMG-0001-2.jpg');
      expect(safeFileName('...', 'application/pdf'), 'file.pdf');
      expect(mimeFor('a.heic'), isNull);
    });
  });

  group('cloud client', () {
    test('sign-in keeps the session bound to its project; another project does not reuse it', () async {
      final fake = FakeSupabase();
      final store = MemorySessionStore();
      final api = CloudApi(url: projectUrl, key: publishableKey, client: fake.client(), store: store);
      await api.signIn('ramesh@example.test', 'pw');
      expect(api.session!.userId, 'u-ramesh');
      final again = CloudApi(url: projectUrl, key: publishableKey, client: fake.client(), store: store);
      await again.load();
      expect(again.session?.userId, 'u-ramesh');
      final other = CloudApi(url: 'https://zzzzzzzzzzzzzzzzzzzz.supabase.co', key: publishableKey, client: fake.client(), store: store);
      await other.load();
      expect(other.session, isNull);
      expect(store.value, isNull, reason: 'a session for another project is discarded');
    });

    test('wrong password is reported without a session', () async {
      final fake = FakeSupabase();
      final api = CloudApi(url: projectUrl, key: publishableKey, client: fake.client(), store: MemorySessionStore());
      await expectLater(api.signIn('ramesh@example.test', 'nope'), throwsA(isA<ApiException>().having((e) => e.status, 'status', 401)));
      expect(api.session, isNull);
    });

    test('an expired access token is refreshed once and the request retried', () async {
      final (fake, api, _) = await signedIn('ramesh@example.test');
      fake.expired.add(api.session!.accessToken);
      final units = await api.select('units', 'select=*');
      expect(units.map((u) => u['code']), containsAll(['R1']));
      expect(fake.expired.contains(api.session!.accessToken), isFalse);
    });

    test('a refused refresh asks the person to sign in again', () async {
      final (fake, api, _) = await signedIn('ramesh@example.test');
      fake.expired.add(api.session!.accessToken);
      fake.refreshTokens.clear();
      await expectLater(api.select('units', 'select=*'), throwsA(isA<ApiException>().having((e) => e.status, 'status', 401)));
    });

    test('no connection is reported as offline', () async {
      final (fake, api, _) = await signedIn('ramesh@example.test');
      fake.offline = true;
      await expectLater(api.select('units', 'select=*'), throwsA(isA<ApiException>().having((e) => e.offline, 'offline', isTrue)));
    });
  });

  group('cloud sync', () {
    test('a disruption with a photo: offline first, then photo, evidence row and record, once each', () async {
      final (fake, api, scope) = await signedIn('ramesh@example.test');
      final q = await tempQueue();
      final pending = (await Directory.systemTemp.createTemp('pend')).path;
      final ev = await prepareEvidence(sourcePath: await jpeg(), pendingDir: pending, orgId: org, kind: 'photo', unitId: 'r1', label: 'Photo');
      expect(ev.payload['storage_path'], '$org/${ev.clientUuid}/IMG-0001.jpg');
      expect(ev.payload['sha256'], hasLength(64));
      await q.add(ev, scope);
      final rec = recordItem('disruptions', {'id': OfflineQueue.newId(), 'org_id': org, 'unit_id': 'r1', 'kind': 'power', 'severity': 'partial', 'started_at': '2026-12-28T04:00:00Z', 'description': 'Power cut', 'photo_id': ev.clientUuid}, 'Power', needs: [ev.clientUuid]);
      await q.add(rec, scope);

      final syncer = CloudSyncer(q, api);
      fake.offline = true;
      final r0 = await syncer.flush(scope);
      expect(r0.synced, 0);
      expect((await q.unsent(scope)).length, 2, reason: 'nothing is lost while offline');

      fake.offline = false;
      final r1 = await syncer.flush(scope);
      expect(r1, (synced: 2, failed: 0));
      expect(fake.inserts, ['evidence:${ev.clientUuid}', 'disruptions:${rec.clientUuid}'], reason: 'the photo is stored before the record that points to it');
      expect(fake.objects.keys.single, ev.payload['storage_path']);
      expect(File(ev.filePath!).existsSync(), isFalse, reason: 'the local copy is removed once the server has it');

      // A lost reply makes the phone send again: the server keeps one row.
      for (final i in await q.all(scope)) {
        i.status = 'pending';
        await q.update(i);
      }
      await File(ev.filePath!).writeAsBytes([0xff, 0xd8, 0xff, 0xe0]);
      await syncer.flush(scope);
      expect(fake.rows['disruptions']!.length, 1);
      expect(fake.rows['evidence']!.length, 1);
    });

    test('a second report for the same office and week is kept as "already recorded"', () async {
      final (fake, api, scope) = await signedIn('ramesh@example.test');
      final q = await tempQueue();
      Map<String, dynamic> report() => {'id': OfflineQueue.newId(), 'org_id': org, 'unit_id': 'r1', 'week_start': '2026-12-21', 'available_hours': 40.0};
      await q.add(recordItem('service_reports', report(), 'A'), scope);
      await q.add(recordItem('service_reports', report(), 'B'), scope);
      final r = await CloudSyncer(q, api).flush(scope);
      expect(r, (synced: 1, failed: 1));
      final b = (await q.all(scope)).firstWhere((i) => i.label == 'B');
      expect(b.status, 'conflict');
      expect(b.error, contains('already has a report'));
      expect(await q.unsent(scope), isEmpty, reason: 'a conflict is not retried forever');
    });

    test('writes outside the jurisdiction are refused by the server and kept with the reason', () async {
      final (fake, api, scope) = await signedIn('ramesh@example.test');
      final q = await tempQueue();
      await q.add(recordItem('service_reports', {'id': OfflineQueue.newId(), 'org_id': org, 'unit_id': 'hc1', 'week_start': '2026-12-21'}, 'Other division'), scope);
      final r = await CloudSyncer(q, api).flush(scope);
      expect(r.failed, 1);
      final it = (await q.all(scope)).single;
      expect(it.status, 'error');
      expect(it.error, contains('jurisdiction'));
      expect(fake.rows['service_reports'], isEmpty);
    });

    test('a record whose photo was refused is held, not sent without it', () async {
      final (fake, api, scope) = await signedIn('farah@example.test');
      final q = await tempQueue();
      final pending = (await Directory.systemTemp.createTemp('pend')).path;
      final a = await prepareEvidence(sourcePath: await jpeg([1]), pendingDir: pending, orgId: org, kind: 'fuel_receipt', unitId: 'u1', label: 'Receipt');
      fake.objects['$org/x/y.jpg'] = [1];
      fake.rows['evidence']!.add({'id': 'old', 'sha256': a.payload['sha256'], 'unit_id': 'u1'}); // the same file was uploaded before
      await q.add(a, scope);
      final fill = recordItem('fuel_logs', {'id': OfflineQueue.newId(), 'org_id': org, 'vehicle_id': 'v1', 'filled_on': '2026-12-27', 'litres': 30.0, 'odometer_km': 48000.0, 'evidence_id': a.clientUuid}, 'Fuel', needs: [a.clientUuid]);
      await q.add(fill, scope);
      await CloudSyncer(q, api).flush(scope);
      final items = {for (final i in await q.all(scope)) i.clientUuid: i};
      expect(items[a.clientUuid]!.status, 'conflict');
      expect(items[a.clientUuid]!.error, contains('already in the workspace'));
      expect(items[fill.clientUuid]!.status, 'blocked');
      expect(fake.rows['fuel_logs'], isEmpty);
    });

    test('items saved by another person on this phone are never sent with this session', () async {
      final (fake, api, scope) = await signedIn('ramesh@example.test');
      final q = await tempQueue();
      const farah = QueueScope(user: 'u-farah', org: org, server: projectUrl);
      await q.add(recordItem('service_reports', {'id': OfflineQueue.newId(), 'org_id': org, 'unit_id': 'r1', 'week_start': '2026-12-21'}, 'Farah'), farah);
      expect(await CloudSyncer(q, api).flush(farah), (synced: 0, failed: 0), reason: 'the session belongs to Ramesh');
      expect(await CloudSyncer(q, api).flush(scope), (synced: 0, failed: 0));
      expect(fake.rows['service_reports'], isEmpty);
      expect(await q.heldForOthers(scope), 1);
    });

    test('an expired session stops the flush and keeps every item', () async {
      final (fake, api, scope) = await signedIn('ramesh@example.test');
      final q = await tempQueue();
      await q.add(recordItem('service_reports', {'id': OfflineQueue.newId(), 'org_id': org, 'unit_id': 'r1', 'week_start': '2026-12-21'}, 'A'), scope);
      fake.expired.add(api.session!.accessToken);
      fake.refreshTokens.clear();
      final s = CloudSyncer(q, api);
      await s.flush(scope);
      expect(s.needsSignIn, isTrue);
      expect((await q.unsent(scope)).single.status, 'pending');
    });

    test('files over 5 MB and unsupported types are refused before queueing', () async {
      final dir = (await Directory.systemTemp.createTemp('big')).path;
      final big = File('$dir/big.jpg')..writeAsBytesSync(List.filled(maxEvidenceBytes + 1, 0));
      await expectLater(prepareEvidence(sourcePath: big.path, pendingDir: dir, orgId: org, kind: 'photo', label: 'x'), throwsA(isA<ApiException>()));
      final heic = File('$dir/a.heic')..writeAsBytesSync([1]);
      await expectLater(prepareEvidence(sourcePath: heic.path, pendingDir: dir, orgId: org, kind: 'photo', label: 'x'), throwsA(isA<ApiException>()));
    });
  });
}
