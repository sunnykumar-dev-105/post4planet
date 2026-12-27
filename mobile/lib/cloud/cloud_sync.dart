// Offline-first writes for the cloud edition, on the same scoped SQLite queue
// as the server edition. Items are only sent for the user, workspace and
// project they were saved under; every insert carries a client-made id, so a
// retry after a lost reply is a no-op; a record waits for the photo it needs.
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as p;

import '../api.dart' show ApiException;
import '../queue.dart';
import 'cloud_api.dart';
import 'field.dart';

const cloudTables = {'evidence', 'service_reports', 'disruptions', 'fuel_logs'};
const maxEvidenceBytes = 5 * 1024 * 1024;

/// Copies a picked file into the app's own folder (picker caches can be cleared), checks it and
/// builds the evidence row. The file is uploaded later by [CloudSyncer].
Future<QueueItem> prepareEvidence({required String sourcePath, required String pendingDir, required String orgId, required String kind, String? unitId,
    Map<String, dynamic> ocr = const {}, required String label}) async {
  final mime = mimeFor(sourcePath);
  if (mime == null) throw ApiException(400, 'Use a JPEG, PNG or WebP photo, or a PDF.');
  final bytes = await File(sourcePath).readAsBytes();
  if (bytes.isEmpty) throw ApiException(400, 'The file is empty.');
  if (bytes.length > maxEvidenceBytes) throw ApiException(400, 'Files must be 5 MB or smaller.');
  final id = OfflineQueue.newId();
  final name = safeFileName(p.basename(sourcePath), mime);
  await Directory(pendingDir).create(recursive: true);
  final copy = p.join(pendingDir, '$id-$name');
  await File(copy).writeAsBytes(bytes, flush: true);
  return QueueItem(
    clientUuid: id, kind: 'evidence', label: label, filePath: copy, fileFields: {'mime': mime},
    payload: {
      'id': id, 'org_id': orgId, 'unit_id': unitId, 'kind': kind, 'storage_path': '$orgId/$id/$name',
      'sha256': sha256.convert(bytes).toString(), 'bytes': bytes.length, 'mime': mime, 'ocr': ocr,
    },
  );
}

/// A record (report, disruption, fuel fill) to insert once; [needs] are evidence ids it refers to.
QueueItem recordItem(String table, Map<String, dynamic> row, String label, {List<String> needs = const []}) {
  assert(cloudTables.contains(table) && table != 'evidence');
  return QueueItem(clientUuid: row['id'] as String, kind: table, label: label, payload: {...row, if (needs.isNotEmpty) '_needs': needs});
}

class CloudSyncer {
  CloudSyncer(this.queue, this.api);
  final OfflineQueue queue;
  final CloudApi api;
  bool _running = false;
  bool needsSignIn = false;

  Future<({int synced, int failed})> flush(QueueScope scope) async {
    if (_running) return (synced: 0, failed: 0);
    final s = api.session;
    // Only send items saved under this signed-in person and this project.
    if (s == null || s.userId != scope.user || api.url != scope.server) return (synced: 0, failed: 0);
    _running = true;
    needsSignIn = false;
    var synced = 0, failed = 0;
    try {
      await queue.recoverInterrupted(scope);
      final items = (await queue.unsent(scope)).where((i) => cloudTables.contains(i.kind)).toList();
      for (final it in items.where((i) => i.kind == 'evidence')) {
        if (it.payload['org_id'] != scope.org) continue;
        _mark(it);
        await queue.update(it);
        try {
          final f = File(it.filePath ?? '');
          if (!await f.exists()) {
            it..status = 'blocked'..error = 'The photo file is missing on this phone.';
            await queue.update(it);
            failed++;
            continue;
          }
          final Uint8List bytes = await f.readAsBytes();
          await api.upload(it.payload['storage_path'] as String, bytes, it.fileFields['mime'] ?? 'image/jpeg');
          await api.insertOnce('evidence', it.payload);
          it..status = 'synced'..serverId = it.clientUuid..error = null;
          await queue.update(it);
          synced++;
          try {
            await f.delete();
          } catch (_) {}
        } on ApiException catch (e) {
          if (await _stop(it, e)) return (synced: synced, failed: failed + 1);
          failed++;
        }
      }
      final byId = {for (final i in await queue.all(scope)) i.clientUuid: i};
      for (final it in items.where((i) => i.kind != 'evidence')) {
        if (it.payload['org_id'] != scope.org) continue;
        final needs = ((it.payload['_needs'] as List?) ?? const []).cast<String>();
        final photos = needs.map((n) => byId[n]).toList();
        if (photos.any((x) => x == null)) {
          it..status = 'blocked'..error = 'A photo for this record is missing on this phone.';
          await queue.update(it);
          failed++;
          continue;
        }
        final refused = photos.where((x) => x!.status == 'error' || x.status == 'conflict' || x.status == 'blocked').toList();
        if (refused.isNotEmpty) {
          it..status = 'blocked'..error = 'Waiting for its photo, which was not accepted: ${refused.first!.error}';
          await queue.update(it);
          failed++;
          continue;
        }
        if (photos.any((x) => x!.status != 'synced')) {
          it..status = 'pending'..error = 'Waiting for its photo to upload.';
          await queue.update(it);
          continue;
        }
        _mark(it);
        await queue.update(it);
        try {
          final row = Map<String, dynamic>.from(it.payload)..remove('_needs');
          await api.insertOnce(it.kind, row);
          it..status = 'synced'..serverId = it.clientUuid..error = null;
          await queue.update(it);
          synced++;
        } on ApiException catch (e) {
          if (await _stop(it, e)) return (synced: synced, failed: failed + 1);
          failed++;
        }
      }
    } finally {
      _running = false;
    }
    return (synced: synced, failed: failed);
  }

  void _mark(QueueItem it) => it
    ..status = 'syncing'
    ..attempts += 1;

  /// Records the outcome of a failed send. Returns true when the whole flush should stop (offline or signed out).
  Future<bool> _stop(QueueItem it, ApiException e) async {
    if (e.offline || e.status == 401) {
      needsSignIn = e.status == 401;
      it..status = 'pending'..error = e.message;
      await queue.update(it);
      return true;
    }
    if (e is CloudRejection && e.duplicateRecord) {
      it
        ..status = 'conflict'
        ..error = it.kind == 'service_reports'
            ? 'This office already has a report for that week.'
            : it.kind == 'evidence'
                ? 'This exact file is already in the workspace.'
                : 'Already recorded: ${e.message}';
    } else if (e.status == 429 || e.status >= 500 || (e is CloudRejection && e.code == '54000')) {
      // Rate limits and server trouble: try again later.
      it..status = 'error'..error = '${e.message} Will retry.';
    } else {
      it..status = 'error'..error = e.message;
    }
    await queue.update(it);
    return false;
  }
}
