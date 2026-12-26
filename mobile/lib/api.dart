import 'dart:convert';
import 'dart:io';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

/// status == 0 means the device could not reach the server (offline).
class ApiException implements Exception {
  ApiException(this.status, this.message);
  final int status;
  final String message;
  bool get offline => status == 0;
  @override
  String toString() => message;
}

/// Thin client for the Post4Planet API. Bearer tokens are stored in the platform keystore.
class Api {
  Api({http.Client? client, FlutterSecureStorage? storage}) : _http = client ?? http.Client(), _storage = storage ?? const FlutterSecureStorage();

  final http.Client _http;
  final FlutterSecureStorage _storage;
  String baseUrl = 'http://10.0.2.2:8000';
  String? token;
  String? org;

  Future<void> load() async {
    final prefs = await SharedPreferences.getInstance();
    baseUrl = prefs.getString('baseUrl') ?? baseUrl;
    org = prefs.getString('org');
    token = await _storage.read(key: 'token');
  }

  Future<void> save({String? newBase, String? newOrg}) async {
    final prefs = await SharedPreferences.getInstance();
    if (newBase != null) {
      baseUrl = newBase.replaceAll(RegExp(r'/+$'), '');
      await prefs.setString('baseUrl', baseUrl);
    }
    if (newOrg != null) {
      org = newOrg;
      await prefs.setString('org', newOrg);
    }
  }

  Future<void> setToken(String? value) async {
    token = value;
    if (value == null) {
      await _storage.delete(key: 'token');
    } else {
      await _storage.write(key: 'token', value: value);
    }
  }

  Map<String, String> get _headers => {
        'Accept': 'application/json',
        if (token != null) 'Authorization': 'Bearer $token',
        if (org != null) 'X-Organization': org!,
      };

  Uri _uri(String path) => Uri.parse('$baseUrl/api$path');

  Future<dynamic> get(String path) => _send(() => _http.get(_uri(path), headers: _headers));

  Future<dynamic> post(String path, [Object? body]) => _send(() => _http.post(_uri(path),
      headers: {..._headers, 'Content-Type': 'application/json'}, body: jsonEncode(body ?? {})));

  Future<dynamic> upload(String path, String filePath, Map<String, String> fields) => _send(() async {
        final req = http.MultipartRequest('POST', _uri(path))
          ..headers.addAll(_headers)
          ..fields.addAll(fields)
          ..files.add(await http.MultipartFile.fromPath('file', filePath));
        return http.Response.fromStream(await _http.send(req));
      });

  Future<dynamic> _send(Future<http.Response> Function() call) async {
    http.Response res;
    try {
      res = await call().timeout(const Duration(seconds: 45));
    } on SocketException {
      throw ApiException(0, 'You are offline. Your work is saved on this phone.');
    } on http.ClientException {
      throw ApiException(0, 'Could not reach the server. Your work is saved on this phone.');
    } on HandshakeException {
      throw ApiException(0, 'Secure connection failed.');
    } catch (e) {
      if (e.toString().contains('TimeoutException')) throw ApiException(0, 'The server took too long to respond.');
      rethrow;
    }
    final text = utf8.decode(res.bodyBytes);
    final data = text.isEmpty ? null : jsonDecode(text);
    if (res.statusCode >= 400) throw ApiException(res.statusCode, _message(data) ?? 'Request failed (${res.statusCode})');
    return data;
  }

  static String? _message(dynamic data) {
    if (data is Map) {
      final errors = data['errors'];
      if (errors is Map && errors.isNotEmpty) {
        final first = errors.values.first;
        return first is List ? first.join(' ') : first.toString();
      }
      if (data['detail'] != null) return data['detail'].toString();
    }
    return null;
  }

  static List<dynamic> results(dynamic data) => data is Map && data['results'] is List ? data['results'] as List : (data as List? ?? []);
}
