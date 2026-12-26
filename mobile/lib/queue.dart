import 'dart:convert';

import 'package:path/path.dart' as p;
import 'package:sqflite/sqflite.dart';
import 'package:uuid/uuid.dart';

import 'api.dart';

/// One locally saved submission. The client UUID makes server-side retries idempotent.
class QueueItem {
  QueueItem({required this.clientUuid, required this.kind, required this.label, required this.payload, this.filePath, this.fileFields = const {},
      this.status = 'pending', this.attempts = 0, this.error, this.serverId, DateTime? createdAt})
      : createdAt = createdAt ?? DateTime.now();

  final String clientUuid;
  final String kind; // evidence | issue | fuel_log | reading | maintenance
  final String label;
  final Map<String, dynamic> payload;
  final String? filePath;
  final Map<String, String> fileFields;
  String status; // pending | syncing | synced | error | conflict
  int attempts;
  String? error;
  String? serverId;
  final DateTime createdAt;

  Map<String, Object?> toRow() => {
        'client_uuid': clientUuid, 'kind': kind, 'label': label, 'payload': jsonEncode(payload), 'file_path': filePath,
        'file_fields': jsonEncode(fileFields), 'status': status, 'attempts': attempts, 'error': error, 'server_id': serverId,
        'created_at': createdAt.toIso8601String(),
      };

  static QueueItem fromRow(Map<String, Object?> r) => QueueItem(
        clientUuid: r['client_uuid'] as String, kind: r['kind'] as String, label: r['label'] as String,
        payload: jsonDecode(r['payload'] as String) as Map<String, dynamic>, filePath: r['file_path'] as String?,
        fileFields: (jsonDecode(r['file_fields'] as String) as Map).map((k, v) => MapEntry(k as String, v as String)),
        status: r['status'] as String, attempts: r['attempts'] as int, error: r['error'] as String?, serverId: r['server_id'] as String?,
        createdAt: DateTime.parse(r['created_at'] as String),
      );
}

/// SQLite-backed queue. Nothing is deleted until the server has acknowledged it.
class OfflineQueue {
  OfflineQueue(this.db);
  final Database db;
  static const _uuid = Uuid();

  static Future<OfflineQueue> open({String? path, DatabaseFactory? factory}) async {
    final f = factory ?? databaseFactory;
    final dbPath = path ?? p.join(await f.getDatabasesPath(), 'p4p_field_queue.db');
    final db = await f.openDatabase(dbPath, options: OpenDatabaseOptions(version: 1, onCreate: (db, _) async {
      await db.execute('''CREATE TABLE items(client_uuid TEXT PRIMARY KEY, kind TEXT, label TEXT, payload TEXT, file_path TEXT,
        file_fields TEXT, status TEXT, attempts INTEGER, error TEXT, server_id TEXT, created_at TEXT)''');
    }));
    return OfflineQueue(db);
  }

  static String newId() => _uuid.v4();

  Future<QueueItem> add(QueueItem item) async {
    await db.insert('items', item.toRow(), conflictAlgorithm: ConflictAlgorithm.ignore);
    return item;
  }

  Future<List<QueueItem>> all() async => (await db.query('items', orderBy: 'created_at')).map(QueueItem.fromRow).toList();

  Future<List<QueueItem>> unsent() async =>
      (await db.query('items', where: "status IN ('pending','error','syncing')", orderBy: 'created_at')).map(QueueItem.fromRow).toList();

  Future<void> update(QueueItem item) => db.update('items', item.toRow(), where: 'client_uuid = ?', whereArgs: [item.clientUuid]);

  Future<int> clearSynced() => db.delete('items', where: "status = 'synced'");
}

/// Pushes queued items: photos first (so later items can reference their server ids), then one /sync/ batch.
class Syncer {
  Syncer(this.queue, this.api);
  final OfflineQueue queue;
  final Api api;
  bool _running = false;

  Future<({int synced, int failed})> flush() async {
    if (_running) return (synced: 0, failed: 0);
    _running = true;
    var synced = 0, failed = 0;
    try {
      final items = await queue.unsent();
      final evidenceIds = <String, String>{};
      for (final it in items.where((i) => i.kind == 'evidence')) {
        it.attempts++;
        try {
          final res = await api.upload('/evidence/', it.filePath!, {...it.fileFields, 'client_uuid': it.clientUuid, 'source': 'mobile'});
          it..status = 'synced'..serverId = '${res['id']}'..error = null;
          evidenceIds[it.clientUuid] = it.serverId!;
          synced++;
        } on ApiException catch (e) {
          it..status = 'error'..error = e.message;
          failed++;
          if (e.offline) {
            await queue.update(it);
            return (synced: synced, failed: failed);
          }
        }
        await queue.update(it);
      }
      for (final it in (await queue.all()).where((i) => i.kind == 'evidence' && i.serverId != null)) {
        evidenceIds[it.clientUuid] = it.serverId!;
      }
      final rest = items.where((i) => i.kind != 'evidence').toList();
      if (rest.isEmpty) return (synced: synced, failed: failed);
      final batch = rest.map((i) {
        final payload = Map<String, dynamic>.from(i.payload);
        final refs = (payload.remove('evidence_refs') as List?)?.cast<String>() ?? const [];
        if (refs.isNotEmpty) payload['evidence'] = refs.map((r) => evidenceIds[r]).whereType<String>().map(int.parse).toList();
        return {'client_uuid': i.clientUuid, 'kind': i.kind, 'payload': payload, if (payload['target_id'] != null) 'target_id': payload['target_id']};
      }).toList();
      try {
        final res = await api.post('/sync/', {'items': batch});
        final byId = {for (final i in rest) i.clientUuid: i};
        for (final r in (res['results'] as List)) {
          final it = byId[r['client_uuid']];
          if (it == null) continue;
          it.attempts++;
          if (r['status'] == 'created' || r['status'] == 'duplicate') {
            it..status = 'synced'..serverId = '${r['id']}'..error = null;
            synced++;
          } else {
            it..status = r['status'] == 'conflict' ? 'conflict' : 'error'..error = '${r['detail']}';
            failed++;
          }
          await queue.update(it);
        }
      } on ApiException catch (e) {
        for (final it in rest) {
          it..status = 'error'..error = e.message..attempts += 1;
          await queue.update(it);
        }
        failed += rest.length;
      }
    } finally {
      _running = false;
    }
    return (synced: synced, failed: failed);
  }
}
