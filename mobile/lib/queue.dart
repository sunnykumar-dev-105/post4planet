import 'dart:convert';

import 'package:path/path.dart' as p;
import 'package:sqflite/sqflite.dart';
import 'package:uuid/uuid.dart';

import 'api.dart';

/// Who and where an item belongs to. Items are only listed and sent for the matching scope.
class QueueScope {
  const QueueScope({required this.user, required this.org, required this.server});
  final String user;
  final String org;
  final String server;
}

/// One locally saved submission. The client UUID makes server-side retries idempotent.
class QueueItem {
  QueueItem({required this.clientUuid, required this.kind, required this.label, required this.payload, this.filePath, this.fileFields = const {},
      this.status = 'pending', this.attempts = 0, this.error, this.serverId, DateTime? createdAt, DateTime? updatedAt, this.owner, this.org, this.server})
      : createdAt = createdAt ?? DateTime.now(),
        updatedAt = updatedAt ?? DateTime.now();

  final String clientUuid;
  final String kind; // evidence | issue | fuel_log | contribution | reading | maintenance
  final String label;
  final Map<String, dynamic> payload;
  final String? filePath;
  final Map<String, String> fileFields;
  String status; // pending | syncing | synced | error | conflict | blocked
  int attempts;
  String? error;
  String? serverId;
  final DateTime createdAt;
  DateTime updatedAt;
  String? owner;
  String? org;
  String? server;

  bool belongsTo(QueueScope s) => owner == s.user && org == s.org && server == s.server;

  Map<String, Object?> toRow() => {
        'client_uuid': clientUuid, 'kind': kind, 'label': label, 'payload': jsonEncode(payload), 'file_path': filePath,
        'file_fields': jsonEncode(fileFields), 'status': status, 'attempts': attempts, 'error': error, 'server_id': serverId,
        'created_at': createdAt.toIso8601String(), 'updated_at': updatedAt.toIso8601String(), 'owner': owner, 'org': org, 'server': server,
      };

  static QueueItem fromRow(Map<String, Object?> r) => QueueItem(
        clientUuid: r['client_uuid'] as String, kind: r['kind'] as String, label: r['label'] as String,
        payload: jsonDecode(r['payload'] as String) as Map<String, dynamic>, filePath: r['file_path'] as String?,
        fileFields: (jsonDecode(r['file_fields'] as String) as Map).map((k, v) => MapEntry(k as String, v as String)),
        status: r['status'] as String, attempts: r['attempts'] as int, error: r['error'] as String?, serverId: r['server_id'] as String?,
        createdAt: DateTime.parse(r['created_at'] as String), updatedAt: DateTime.tryParse((r['updated_at'] ?? r['created_at']) as String),
        owner: r['owner'] as String?, org: r['org'] as String?, server: r['server'] as String?,
      );
}

/// SQLite-backed queue. Nothing is deleted until the server has acknowledged it, and nothing is sent for a
/// different user, organization or server than the one it was saved under.
class OfflineQueue {
  OfflineQueue(this.db);
  final Database db;
  static const _uuid = Uuid();
  static const staleSyncing = Duration(minutes: 2);

  static Future<OfflineQueue> open({String? path, DatabaseFactory? factory}) async {
    final f = factory ?? databaseFactory;
    final dbPath = path ?? p.join(await f.getDatabasesPath(), 'p4p_field_queue.db');
    final db = await f.openDatabase(dbPath, options: OpenDatabaseOptions(version: 2, onCreate: (db, _) async {
      await db.execute('''CREATE TABLE items(client_uuid TEXT PRIMARY KEY, kind TEXT, label TEXT, payload TEXT, file_path TEXT,
        file_fields TEXT, status TEXT, attempts INTEGER, error TEXT, server_id TEXT, created_at TEXT, updated_at TEXT,
        owner TEXT, org TEXT, server TEXT)''');
    }, onUpgrade: (db, oldV, newV) async {
      if (oldV < 2) {
        // Version 1 rows had no owner. They stay on the device as "unclaimed" and are never sent until a user claims them.
        await db.execute('ALTER TABLE items ADD COLUMN updated_at TEXT');
        await db.execute('ALTER TABLE items ADD COLUMN owner TEXT');
        await db.execute('ALTER TABLE items ADD COLUMN org TEXT');
        await db.execute('ALTER TABLE items ADD COLUMN server TEXT');
      }
    }));
    return OfflineQueue(db);
  }

  static String newId() => _uuid.v4();

  /// Saves an item under the given scope. Refuses to save without a signed-in identity.
  Future<QueueItem> add(QueueItem item, QueueScope scope) async {
    item
      ..owner = scope.user
      ..org = scope.org
      ..server = scope.server;
    await db.insert('items', item.toRow(), conflictAlgorithm: ConflictAlgorithm.ignore);
    return item;
  }

  Future<List<QueueItem>> _query(String where, List<Object?> args) async =>
      (await db.query('items', where: where, whereArgs: args, orderBy: 'created_at')).map(QueueItem.fromRow).toList();

  Future<List<QueueItem>> all(QueueScope s) => _query('owner = ? AND org = ? AND server = ?', [s.user, s.org, s.server]);

  Future<List<QueueItem>> unsent(QueueScope s) =>
      _query("owner = ? AND org = ? AND server = ? AND status IN ('pending','error','syncing','blocked')", [s.user, s.org, s.server]);

  /// Items saved by an earlier app version, with no owner. Counted, never listed in detail or sent automatically.
  Future<int> unclaimedCount() async => Sqflite.firstIntValue(await db.rawQuery('SELECT COUNT(*) FROM items WHERE owner IS NULL')) ?? 0;

  /// Items saved under other identities or servers on this device (counted only, never shown or sent here).
  Future<int> heldForOthers(QueueScope s) async =>
      Sqflite.firstIntValue(await db.rawQuery("SELECT COUNT(*) FROM items WHERE owner IS NOT NULL AND status != 'synced' AND NOT (owner = ? AND org = ? AND server = ?)", [s.user, s.org, s.server])) ?? 0;

  /// Explicit, user-confirmed recovery of ownerless items from an earlier version.
  Future<int> claimUnowned(QueueScope s) =>
      db.rawUpdate("UPDATE items SET owner = ?, org = ?, server = ?, status = CASE status WHEN 'syncing' THEN 'pending' ELSE status END WHERE owner IS NULL", [s.user, s.org, s.server]);

  Future<void> update(QueueItem item) {
    item.updatedAt = DateTime.now();
    return db.update('items', item.toRow(), where: 'client_uuid = ?', whereArgs: [item.clientUuid]);
  }

  /// Items stuck in 'syncing' after the app was killed mid-request return to 'pending'; the server de-duplicates.
  Future<int> recoverInterrupted(QueueScope s, {DateTime? now}) async {
    final cutoff = (now ?? DateTime.now()).subtract(staleSyncing).toIso8601String();
    return db.rawUpdate("UPDATE items SET status = 'pending', error = 'Interrupted; will retry.' WHERE status = 'syncing' AND (updated_at IS NULL OR updated_at < ?) AND owner = ? AND org = ? AND server = ?",
        [cutoff, s.user, s.org, s.server]);
  }

  Future<int> clearSynced(QueueScope s) => db.delete('items', where: "status = 'synced' AND owner = ? AND org = ? AND server = ?", whereArgs: [s.user, s.org, s.server]);
}

/// Pushes one identity's queued items: photos first, then one /sync/ batch.
/// A record that references local photos is held until every photo has been acknowledged by the server.
class Syncer {
  Syncer(this.queue, this.api);
  final OfflineQueue queue;
  final Api api;
  bool _running = false;
  bool needsSignIn = false;

  Future<({int synced, int failed})> flush(QueueScope scope) async {
    if (_running) return (synced: 0, failed: 0);
    if (api.org != scope.org || api.baseUrl != scope.server) {
      // The API client must be talking to the same organization and server the items were saved under.
      return (synced: 0, failed: 0);
    }
    _running = true;
    needsSignIn = false;
    var synced = 0, failed = 0;
    try {
      await queue.recoverInterrupted(scope);
      final items = await queue.unsent(scope);
      for (final it in items.where((i) => i.kind == 'evidence' && i.status != 'syncing')) {
        it
          ..status = 'syncing'
          ..attempts += 1;
        await queue.update(it);
        try {
          final res = await api.upload('/evidence/', it.filePath!, {...it.fileFields, 'client_uuid': it.clientUuid, 'source': 'mobile'});
          it..status = 'synced'..serverId = '${res['id']}'..error = null;
          synced++;
          await queue.update(it);
        } on ApiException catch (e) {
          final stop = e.offline || e.status == 401;
          it..status = stop ? 'pending' : 'error'..error = e.message;
          await queue.update(it);
          failed++;
          if (stop) {
            needsSignIn = e.status == 401;
            return (synced: synced, failed: failed);
          }
        }
      }
      final byId = {for (final i in await queue.all(scope)) i.clientUuid: i};
      final ready = <QueueItem>[];
      final payloads = <String, Map<String, dynamic>>{};
      for (final i in items.where((x) => x.kind != 'evidence')) {
        final payload = Map<String, dynamic>.from(i.payload);
        final refs = (payload.remove('evidence_refs') as List?)?.cast<String>() ?? const <String>[];
        if (refs.isNotEmpty) {
          final photos = refs.map((r) => byId[r]).toList();
          if (photos.any((p) => p == null)) {
            i..status = 'blocked'..error = 'A photo for this record is missing on this phone.';
            await queue.update(i);
            failed++;
            continue;
          }
          final refused = photos.where((p) => p!.status == 'error' || p.status == 'conflict').toList();
          if (refused.isNotEmpty) {
            i..status = 'blocked'..error = 'Waiting for its photo, which the server refused: ${refused.first!.error}';
            await queue.update(i);
            failed++;
            continue;
          }
          if (photos.any((p) => p!.status != 'synced')) {
            i..status = 'pending'..error = 'Waiting for its photo to upload.';
            await queue.update(i);
            continue;
          }
          payload['evidence'] = photos.map((p) => int.parse(p!.serverId!)).toList();
        }
        payloads[i.clientUuid] = payload;
        ready.add(i);
      }
      if (ready.isEmpty) return (synced: synced, failed: failed);
      for (final i in ready) {
        i
          ..status = 'syncing'
          ..attempts += 1;
        await queue.update(i);
      }
      try {
        final res = await api.post('/sync/', {
          'items': [
            for (final i in ready)
              {'client_uuid': i.clientUuid, 'kind': i.kind, 'payload': payloads[i.clientUuid], if (i.payload['target_id'] != null) 'target_id': i.payload['target_id']}
          ]
        });
        final byUuid = {for (final i in ready) i.clientUuid: i};
        for (final r in (res['results'] as List)) {
          final it = byUuid[r['client_uuid']];
          if (it == null) continue;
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
        needsSignIn = e.status == 401;
        for (final it in ready) {
          it..status = e.offline || e.status == 401 ? 'pending' : 'error'..error = e.message;
          await queue.update(it);
        }
        failed += ready.length;
      }
    } finally {
      _running = false;
    }
    return (synced: synced, failed: failed);
  }
}
