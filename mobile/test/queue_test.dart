import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:post4planet_field/api.dart';
import 'package:post4planet_field/queue.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

const alice = QueueScope(user: '1', org: 'org-a', server: 'http://test');
const bob = QueueScope(user: '2', org: 'org-a', server: 'http://test');
const aliceOtherOrg = QueueScope(user: '1', org: 'org-b', server: 'http://test');
const aliceOtherServer = QueueScope(user: '1', org: 'org-a', server: 'http://other');

Future<String> tempDb() async => '${(await Directory.systemTemp.createTemp('q')).path}/q.db';
Future<OfflineQueue> memoryQueue() async => OfflineQueue.open(path: await tempDb(), factory: databaseFactoryFfi);

Api apiFor(QueueScope s, Future<http.Response> Function(http.Request) handler) => Api(client: MockClient(handler))
  ..baseUrl = s.server
  ..token = 't'
  ..org = s.org;

QueueItem item(String kind, {Map<String, dynamic> payload = const {}, String? file}) =>
    QueueItem(clientUuid: OfflineQueue.newId(), kind: kind, label: kind, payload: payload, filePath: file, fileFields: file == null ? const {} : const {'kind': 'issue_photo'});

Future<String> photoFile() async {
  final f = File('${(await Directory.systemTemp.createTemp()).path}/p.jpg')..writeAsBytesSync([0xff, 0xd8, 0xff, 0x00]);
  return f.path;
}

void main() {
  sqfliteFfiInit();

  test('items are listed and sent only for their own user, organization and server', () async {
    final q = await memoryQueue();
    await q.add(item('issue'), alice);
    expect(await q.all(bob), isEmpty);
    expect(await q.all(aliceOtherOrg), isEmpty);
    expect(await q.all(aliceOtherServer), isEmpty);
    expect(await q.heldForOthers(bob), 1);
    var calls = 0;
    final r = await Syncer(q, apiFor(bob, (_) async {
      calls++;
      return http.Response('{"results": []}', 200);
    })).flush(bob);
    expect((calls, r.synced), (0, 0));
    expect((await q.unsent(alice)).single.status, 'pending');
  });

  test('a syncer refuses to send when the API client points at another organization or server', () async {
    final q = await memoryQueue();
    await q.add(item('issue'), alice);
    var calls = 0;
    await Syncer(q, apiFor(aliceOtherOrg, (_) async {
      calls++;
      return http.Response('{}', 200);
    })).flush(alice);
    expect(calls, 0);
  });

  test('retries are idempotent and duplicates count as synced', () async {
    final q = await memoryQueue();
    final it = await q.add(item('issue'), alice);
    await q.add(QueueItem(clientUuid: it.clientUuid, kind: 'issue', label: 'dup', payload: const {}), alice);
    expect((await q.all(alice)).length, 1);
    final r = await Syncer(q, apiFor(alice, (req) async {
      final cu = ((jsonDecode(req.body) as Map)['items'] as List).first['client_uuid'];
      return http.Response(jsonEncode({'results': [{'client_uuid': cu, 'status': 'duplicate', 'id': 5}]}), 200);
    })).flush(alice);
    expect(r.synced, 1);
    expect(await q.unsent(alice), isEmpty);
  });

  test('offline failure keeps items for retry', () async {
    final q = await memoryQueue();
    await q.add(item('reading'), alice);
    final r = await Syncer(q, apiFor(alice, (_) async => throw const SocketException('no network'))).flush(alice);
    expect(r.failed, 1);
    expect((await q.unsent(alice)).single.status, 'pending');
  });

  test('an expired session stops sync, keeps items and asks for sign-in', () async {
    final q = await memoryQueue();
    await q.add(item('issue'), alice);
    final s = Syncer(q, apiFor(alice, (_) async => http.Response('{"detail": "Invalid or expired token."}', 401)));
    await s.flush(alice);
    expect(s.needsSignIn, isTrue);
    expect((await q.unsent(alice)).single.status, 'pending');
  });

  test('a dependent report waits for its photo and then carries the server id', () async {
    final q = await memoryQueue();
    final photo = await q.add(item('evidence', file: await photoFile()), alice);
    final report = await q.add(item('issue', payload: {'title': 'Leak', 'evidence_refs': [photo.clientUuid]}), alice);
    // Round 1: the upload fails offline, so the report must not be sent without its photo.
    var syncCalls = 0;
    await Syncer(q, Api(client: MockClient.streaming((req, _) async {
      if (req.url.path.endsWith('/sync/')) syncCalls++;
      throw const SocketException('offline');
    }))
          ..baseUrl = alice.server
          ..org = alice.org)
        .flush(alice);
    expect(syncCalls, 0);
    expect((await q.all(alice)).firstWhere((i) => i.clientUuid == report.clientUuid).status, 'pending');
    // Round 2: the photo uploads, then the report goes with evidence [42].
    List? sent;
    final r = await Syncer(q, Api(client: MockClient.streaming((req, body) async {
      if (req.url.path.endsWith('/evidence/')) return http.StreamedResponse(Stream.value(utf8.encode('{"id": 42}')), 201);
      final it = ((jsonDecode(await utf8.decodeStream(body)) as Map)['items'] as List).single as Map;
      sent = it['payload']['evidence'] as List;
      expect((it['payload'] as Map).containsKey('evidence_refs'), isFalse);
      return http.StreamedResponse(Stream.value(utf8.encode(jsonEncode({'results': [{'client_uuid': it['client_uuid'], 'status': 'created', 'id': 9}]}))), 200);
    }))
          ..baseUrl = alice.server
          ..org = alice.org)
        .flush(alice);
    expect(r.synced, 2);
    expect(sent, [42]);
  });

  test('a report whose photo was refused is blocked, never sent without evidence', () async {
    final q = await memoryQueue();
    final photo = await q.add(item('evidence', file: await photoFile()), alice);
    await q.add(item('issue', payload: {'evidence_refs': [photo.clientUuid]}), alice);
    var syncCalls = 0;
    await Syncer(q, Api(client: MockClient.streaming((req, _) async {
      if (req.url.path.endsWith('/sync/')) syncCalls++;
      return http.StreamedResponse(Stream.value(utf8.encode('{"detail": "Please correct the highlighted fields.", "errors": {"file": ["The file content does not match its extension."]}}')), 400);
    }))
          ..baseUrl = alice.server
          ..org = alice.org)
        .flush(alice);
    expect(syncCalls, 0);
    final report = (await q.all(alice)).firstWhere((i) => i.kind == 'issue');
    expect(report.status, 'blocked');
    expect(report.error, contains('refused'));
  });

  test('items interrupted mid-sync are recovered', () async {
    final q = await memoryQueue();
    final it = await q.add(item('reading'), alice);
    it.status = 'syncing';
    await q.update(it);
    await q.db.rawUpdate('UPDATE items SET updated_at = ? WHERE client_uuid = ?', [DateTime.now().subtract(const Duration(minutes: 10)).toIso8601String(), it.clientUuid]);
    expect(await q.recoverInterrupted(alice), 1);
    expect((await q.all(alice)).single.status, 'pending');
  });

  test('version 1 queues migrate without losing data and ownerless items need an explicit claim', () async {
    final path = await tempDb();
    final v1 = await databaseFactoryFfi.openDatabase(path, options: OpenDatabaseOptions(version: 1, onCreate: (db, _) async {
      await db.execute('CREATE TABLE items(client_uuid TEXT PRIMARY KEY, kind TEXT, label TEXT, payload TEXT, file_path TEXT, file_fields TEXT, status TEXT, attempts INTEGER, error TEXT, server_id TEXT, created_at TEXT)');
      await db.insert('items', {'client_uuid': 'old-1', 'kind': 'issue', 'label': 'old', 'payload': '{}', 'file_fields': '{}', 'status': 'pending', 'attempts': 0, 'created_at': DateTime.now().toIso8601String()});
    }));
    await v1.close();
    final q = await OfflineQueue.open(path: path, factory: databaseFactoryFfi);
    expect(await q.unclaimedCount(), 1);
    expect(await q.unsent(alice), isEmpty);
    expect(await q.claimUnowned(alice), 1);
    expect((await q.unsent(alice)).single.clientUuid, 'old-1');
  });

  test('server validation errors and conflicts stay visible', () async {
    final q = await memoryQueue();
    final a = await q.add(item('reading'), alice);
    final b = await q.add(item('inspection_result', payload: {'target_id': 3}), alice);
    await Syncer(q, apiFor(alice, (req) async {
      final items = (jsonDecode(req.body) as Map)['items'] as List;
      expect(items.firstWhere((i) => i['kind'] == 'inspection_result')['target_id'], 3);
      return http.Response(jsonEncode({'results': [
        {'client_uuid': a.clientUuid, 'status': 'error', 'detail': 'Bad period'},
        {'client_uuid': b.clientUuid, 'status': 'conflict', 'detail': 'Already submitted'},
      ]}), 200);
    })).flush(alice);
    final all = {for (final i in await q.all(alice)) i.kind: i};
    expect(all['reading']!.error, 'Bad period');
    expect(all['inspection_result']!.status, 'conflict');
  });
}
