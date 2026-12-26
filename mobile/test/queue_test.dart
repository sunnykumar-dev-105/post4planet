import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:post4planet_field/api.dart';
import 'package:post4planet_field/queue.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

Future<OfflineQueue> memoryQueue() async =>
    OfflineQueue.open(path: '${(await Directory.systemTemp.createTemp('q')).path}/q.db', factory: databaseFactoryFfi);

Api apiWith(Future<http.Response> Function(http.Request) handler) {
  final api = Api(client: MockClient(handler));
  api.baseUrl = 'http://test';
  api.token = 't';
  api.org = 'demo';
  return api;
}

void main() {
  sqfliteFfiInit();

  test('queued items persist until acknowledged and retries are idempotent', () async {
    final q = await memoryQueue();
    final item = await q.add(QueueItem(clientUuid: OfflineQueue.newId(), kind: 'issue', label: 'Leak', payload: {'title': 'Leak'}));
    await q.add(QueueItem(clientUuid: item.clientUuid, kind: 'issue', label: 'dup', payload: const {}));
    expect((await q.all()).length, 1, reason: 'the same client UUID is stored once');

    var calls = 0;
    final api = apiWith((req) async {
      calls++;
      final body = jsonDecode(req.body) as Map;
      final cu = (body['items'] as List).first['client_uuid'];
      return http.Response(jsonEncode({'results': [{'client_uuid': cu, 'status': calls == 1 ? 'created' : 'duplicate', 'id': 5}]}), 200);
    });
    final r = await Syncer(q, api).flush();
    expect(r.synced, 1);
    expect((await q.all()).single.status, 'synced');
    expect(await q.unsent(), isEmpty);
  });

  test('offline failure keeps items for retry', () async {
    final q = await memoryQueue();
    await q.add(QueueItem(clientUuid: OfflineQueue.newId(), kind: 'reading', label: 'R', payload: const {}));
    final api = apiWith((_) async => throw const SocketException('no network'));
    final r = await Syncer(q, api).flush();
    expect(r.failed, 1);
    final it = (await q.all()).single;
    expect(it.status, 'error');
    expect(it.attempts, 1);
    expect(await q.unsent(), hasLength(1));
  });

  test('server validation errors and conflicts are kept visible', () async {
    final q = await memoryQueue();
    final a = await q.add(QueueItem(clientUuid: OfflineQueue.newId(), kind: 'reading', label: 'A', payload: const {}));
    final b = await q.add(QueueItem(clientUuid: OfflineQueue.newId(), kind: 'inspection_result', label: 'B', payload: const {'target_id': 3}));
    final api = apiWith((req) async {
      final items = (jsonDecode(req.body) as Map)['items'] as List;
      expect(items.firstWhere((i) => i['kind'] == 'inspection_result')['target_id'], 3);
      return http.Response(jsonEncode({'results': [
        {'client_uuid': a.clientUuid, 'status': 'error', 'detail': 'Bad period'},
        {'client_uuid': b.clientUuid, 'status': 'conflict', 'detail': 'Already submitted'},
      ]}), 200);
    });
    await Syncer(q, api).flush();
    final all = {for (final i in await q.all()) i.label: i};
    expect(all['A']!.error, 'Bad period');
    expect(all['B']!.status, 'conflict');
  });

  test('photos upload first and their server ids replace local references', () async {
    final q = await memoryQueue();
    final dir = await Directory.systemTemp.createTemp();
    final f = File('${dir.path}/p.jpg')..writeAsBytesSync([0xff, 0xd8, 0xff, 0x00]);
    final pid = OfflineQueue.newId();
    await q.add(QueueItem(clientUuid: pid, kind: 'evidence', label: 'photo', payload: const {}, filePath: f.path, fileFields: const {'kind': 'issue_photo'}));
    await q.add(QueueItem(clientUuid: OfflineQueue.newId(), kind: 'issue', label: 'issue', payload: {'title': 'x', 'evidence_refs': [pid]}));
    List? sentEvidence;
    final api = Api(client: MockClient.streaming((req, body) async {
      if (req.url.path.endsWith('/evidence/')) {
        return http.StreamedResponse(Stream.value(utf8.encode(jsonEncode({'id': 42}))), 201);
      }
      final data = jsonDecode(await utf8.decodeStream(body)) as Map;
      final item = (data['items'] as List).single as Map;
      sentEvidence = item['payload']['evidence'] as List;
      return http.StreamedResponse(Stream.value(utf8.encode(jsonEncode({'results': [{'client_uuid': item['client_uuid'], 'status': 'created', 'id': 9}]}))), 200);
    }))
      ..baseUrl = 'http://test'
      ..org = 'demo';
    final r = await Syncer(q, api).flush();
    expect(r.synced, 2);
    expect(sentEvidence, [42]);
  });
}
