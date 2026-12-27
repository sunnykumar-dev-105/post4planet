// Minimal Supabase client over plain HTTP (Auth, PostgREST, Storage).
// Holds only the publishable key; every permission is decided by the database.
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;

import '../api.dart' show ApiException;

/// Where the session is kept. The phone keystore in the app; memory in tests.
abstract class SessionStore {
  Future<String?> read();
  Future<void> write(String? value);
}

class SecureSessionStore implements SessionStore {
  const SecureSessionStore([this._s = const FlutterSecureStorage()]);
  final FlutterSecureStorage _s;
  static const _key = 'cloud_session';
  @override
  Future<String?> read() => _s.read(key: _key);
  @override
  Future<void> write(String? v) => v == null ? _s.delete(key: _key) : _s.write(key: _key, value: v);
}

class MemorySessionStore implements SessionStore {
  String? value;
  @override
  Future<String?> read() async => value;
  @override
  Future<void> write(String? v) async => value = v;
}

class CloudSession {
  CloudSession({required this.accessToken, required this.refreshToken, required this.expiresAt, required this.userId, required this.email});
  String accessToken;
  String refreshToken;
  DateTime expiresAt;
  final String userId;
  final String email;

  static CloudSession fromAuth(Map<String, dynamic> j, DateTime now) => CloudSession(
        accessToken: j['access_token'] as String, refreshToken: j['refresh_token'] as String,
        expiresAt: now.add(Duration(seconds: (j['expires_in'] as num?)?.toInt() ?? 3600)),
        userId: (j['user'] as Map)['id'] as String, email: ((j['user'] as Map)['email'] ?? '') as String,
      );
  Map<String, dynamic> toJson() => {'access_token': accessToken, 'refresh_token': refreshToken, 'expires_at': expiresAt.toIso8601String(), 'user_id': userId, 'email': email};
  static CloudSession fromJson(Map<String, dynamic> j) => CloudSession(
      accessToken: j['access_token'] as String, refreshToken: j['refresh_token'] as String, expiresAt: DateTime.parse(j['expires_at'] as String),
      userId: j['user_id'] as String, email: j['email'] as String);
}

class CloudApi {
  CloudApi({required this.url, required this.key, http.Client? client, SessionStore? store, DateTime Function()? clock})
      : _http = client ?? http.Client(),
        _store = store ?? const SecureSessionStore(),
        _now = clock ?? DateTime.now;

  final String url;
  final String key;
  final http.Client _http;
  final SessionStore _store;
  final DateTime Function() _now;
  CloudSession? session;

  Future<void> load() async {
    final raw = await _store.read();
    if (raw == null) return;
    try {
      final j = jsonDecode(raw) as Map<String, dynamic>;
      // A stored session for another project is never reused.
      if (j['url'] != url) return _store.write(null);
      session = CloudSession.fromJson(j);
    } catch (_) {
      await _store.write(null);
    }
  }

  Future<void> _save() => _store.write(session == null ? null : jsonEncode({...session!.toJson(), 'url': url}));

  Map<String, String> _headers({bool auth = true, Map<String, String> extra = const {}}) => {
        'apikey': key,
        'Authorization': 'Bearer ${auth && session != null ? session!.accessToken : key}',
        'Accept': 'application/json',
        ...extra,
      };

  Future<http.Response> _send(Future<http.Response> Function() call) async {
    try {
      return await call().timeout(const Duration(seconds: 45));
    } on SocketException {
      throw ApiException(0, 'No connection. Your work is kept on this phone.');
    } on TimeoutException {
      throw ApiException(0, 'The connection timed out. Your work is kept on this phone.');
    } on http.ClientException {
      throw ApiException(0, 'No connection. Your work is kept on this phone.');
    }
  }

  static String _message(http.Response r) {
    try {
      final j = jsonDecode(utf8.decode(r.bodyBytes));
      if (j is Map) {
        final m = j['message'] ?? j['msg'] ?? j['error_description'] ?? j['error'];
        if (m != null) return '$m';
      }
    } catch (_) {}
    return 'Request failed (${r.statusCode}).';
  }

  /// PostgREST error code (for example 23505 for a unique violation), when present.
  static String? errorCode(http.Response r) {
    try {
      final j = jsonDecode(utf8.decode(r.bodyBytes));
      return j is Map ? j['code'] as String? : null;
    } catch (_) {
      return null;
    }
  }

  Future<void> signIn(String email, String password) async {
    final r = await _send(() => _http.post(Uri.parse('$url/auth/v1/token?grant_type=password'),
        headers: _headers(auth: false, extra: {'Content-Type': 'application/json'}), body: jsonEncode({'email': email, 'password': password})));
    if (r.statusCode != 200) throw ApiException(r.statusCode == 400 ? 401 : r.statusCode, r.statusCode == 400 ? 'Email or password is not right, or the email is not confirmed yet.' : _message(r));
    session = CloudSession.fromAuth(jsonDecode(r.body) as Map<String, dynamic>, _now());
    await _save();
  }

  /// Refreshes the access token. Returns false if the session is no longer valid (sign in again).
  Future<bool> refresh() async {
    final s = session;
    if (s == null) return false;
    final r = await _send(() => _http.post(Uri.parse('$url/auth/v1/token?grant_type=refresh_token'),
        headers: _headers(auth: false, extra: {'Content-Type': 'application/json'}), body: jsonEncode({'refresh_token': s.refreshToken})));
    if (r.statusCode != 200) return false;
    session = CloudSession.fromAuth(jsonDecode(r.body) as Map<String, dynamic>, _now());
    await _save();
    return true;
  }

  Future<void> signOut() async {
    final s = session;
    session = null;
    await _save();
    if (s == null) return;
    try {
      await _http.post(Uri.parse('$url/auth/v1/logout'), headers: {'apikey': key, 'Authorization': 'Bearer ${s.accessToken}'}).timeout(const Duration(seconds: 10));
    } catch (_) {}
  }

  /// Sends a request with a fresh token; one refresh and retry on 401.
  Future<http.Response> _authed(Future<http.Response> Function(Map<String, String> h) call, {Map<String, String> extra = const {}}) async {
    if (session == null) throw ApiException(401, 'Sign in first.');
    if (session!.expiresAt.isBefore(_now().add(const Duration(seconds: 60)))) {
      if (!await refresh()) throw ApiException(401, 'Your session expired. Sign in again; your saved items are kept.');
    }
    var r = await _send(() => call(_headers(extra: extra)));
    if (r.statusCode == 401) {
      if (!await refresh()) throw ApiException(401, 'Your session expired. Sign in again; your saved items are kept.');
      r = await _send(() => call(_headers(extra: extra)));
    }
    return r;
  }

  Future<List<Map<String, dynamic>>> select(String table, String query) async {
    final r = await _authed((h) => _http.get(Uri.parse('$url/rest/v1/$table?$query'), headers: h));
    if (r.statusCode != 200) throw ApiException(r.statusCode, _message(r));
    return (jsonDecode(utf8.decode(r.bodyBytes)) as List).cast<Map<String, dynamic>>();
  }

  /// Insert that is safe to repeat: the row's client-made id makes a retry a no-op.
  Future<void> insertOnce(String table, Map<String, dynamic> row) async {
    final r = await _authed((h) => _http.post(Uri.parse('$url/rest/v1/$table?on_conflict=id'), headers: h, body: jsonEncode(row)),
        extra: {'Content-Type': 'application/json', 'Prefer': 'resolution=ignore-duplicates,return=minimal'});
    if (r.statusCode == 201 || r.statusCode == 200 || r.statusCode == 204) return;
    throw CloudRejection(r.statusCode, errorCode(r), _message(r));
  }

  Future<dynamic> rpc(String name, Map<String, dynamic> args) async {
    final r = await _authed((h) => _http.post(Uri.parse('$url/rest/v1/rpc/$name'), headers: h, body: jsonEncode(args)), extra: {'Content-Type': 'application/json'});
    if (r.statusCode >= 300) throw CloudRejection(r.statusCode, errorCode(r), _message(r));
    return r.body.isEmpty ? null : jsonDecode(r.body);
  }

  /// Uploads to the private evidence bucket. An object that already exists (an earlier, interrupted try) counts as uploaded.
  Future<void> upload(String path, Uint8List bytes, String mime) async {
    final r = await _authed((h) => _http.post(Uri.parse('$url/storage/v1/object/evidence/$path'), headers: h, body: bytes),
        extra: {'Content-Type': mime, 'x-upsert': 'false'});
    if (r.statusCode == 200 || r.statusCode == 201) return;
    final msg = _message(r);
    if (r.statusCode == 409 || RegExp('already exists|Duplicate', caseSensitive: false).hasMatch(msg)) return;
    throw CloudRejection(r.statusCode, null, msg);
  }
}

/// The server refused a write. Kept on the phone with its reason; never dropped.
class CloudRejection extends ApiException {
  CloudRejection(super.status, this.code, super.message);
  final String? code;
  bool get duplicateRecord => code == '23505';
}
