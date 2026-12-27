import 'dart:convert';
import 'dart:async';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/material.dart';
import 'package:path/path.dart' as p;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sqflite/sqflite.dart' show getDatabasesPath;

import 'api.dart';
import 'cloud/cloud_app.dart';
import 'queue.dart';
import 'screens.dart';

const navy = Color(0xFF14284A);
const copper = Color(0xFFB5652B);

ThemeData buildTheme(Brightness b) {
  final scheme = ColorScheme.fromSeed(seedColor: navy, secondary: copper, brightness: b, surface: b == Brightness.light ? const Color(0xFFF3F5F9) : const Color(0xFF0B1220));
  return ThemeData(
    colorScheme: scheme,
    useMaterial3: true,
    inputDecorationTheme: InputDecorationTheme(border: OutlineInputBorder(borderRadius: BorderRadius.circular(14)), filled: true),
    filledButtonTheme: FilledButtonThemeData(style: FilledButton.styleFrom(minimumSize: const Size(48, 52), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)))),
    cardTheme: CardTheme(elevation: 0, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12), side: BorderSide(color: scheme.outlineVariant))),
  );
}

/// Session, offline queue and connectivity for the whole app.
class AppState extends ChangeNotifier {
  AppState(this.api, this.queue) : syncer = Syncer(queue, api);
  final Api api;
  final OfflineQueue queue;
  final Syncer syncer;
  Map<String, dynamic>? me;
  bool online = true;
  int unsent = 0;
  StreamSubscription? _sub;
  Timer? _timer;

  Map<String, dynamic>? get membership {
    final ms = (me?['memberships'] as List?) ?? [];
    if (ms.isEmpty) return null;
    return ms.firstWhere((m) => m['organization']['slug'] == api.org, orElse: () => ms.first) as Map<String, dynamic>;
  }

  List<String> get roles => ((membership?['roles'] as List?) ?? []).cast<String>();
  bool can(String cap) => ((membership?['capabilities'] as List?) ?? []).contains(cap);
  bool sessionExpired = false;

  /// Switches to the cloud edition (set by the root widget).
  VoidCallback? onCloudEdition;

  /// Offline items are bound to this user, organization and server; null when signed out.
  QueueScope? get scope => me == null || api.org == null ? null : QueueScope(user: '${me!['id']}', org: api.org!, server: api.baseUrl);

  Future<QueueItem> enqueue(QueueItem item) {
    final sc = scope;
    if (sc == null) throw StateError('Sign in before saving offline work.');
    return queue.add(item, sc);
  }

  Future<void> start() async {
    await api.load();
    if (api.token != null) {
      try {
        me = await api.get('/auth/me/') as Map<String, dynamic>?;
        await _rememberProfile();
        unawaited(refreshSites());
      } on ApiException catch (e) {
        if (e.offline) {
          // Opening the app without signal keeps the signed-in person, so offline work can still be saved for them.
          me = await _cachedProfile();
        } else {
          await api.setToken(null);
          await _forgetProfile();
        }
      }
    }
    _sub = Connectivity().onConnectivityChanged.listen((r) {
      online = !r.contains(ConnectivityResult.none);
      notifyListeners();
      if (online) sync();
    });
    _timer = Timer.periodic(const Duration(minutes: 2), (_) => sync());
    await refreshCount();
    notifyListeners();
  }

  Future<void> signedIn(Map<String, dynamic> data) async {
    await api.setToken(data['token'] as String);
    me = data;
    sessionExpired = false;
    await _rememberProfile();
    final ms = data['memberships'] as List;
    if (ms.isNotEmpty) {
      final keep = ms.any((m) => m['organization']['slug'] == api.org);
      await api.save(newOrg: keep ? api.org : ms.first['organization']['slug'] as String);
    }
    await refreshCount();
    notifyListeners();
    unawaited(refreshSites());
  }

  /// Places for the report form, cached per server, organisation and user so reporting works offline.
  String? get _sitesKey => scope == null ? null : 'sites|${scope!.server}|${scope!.org}|${scope!.user}';

  Future<List<dynamic>> cachedSites() async {
    final key = _sitesKey;
    if (key == null) return [];
    final raw = (await SharedPreferences.getInstance()).getString(key);
    return raw == null ? [] : jsonDecode(raw) as List<dynamic>;
  }

  Future<List<dynamic>> refreshSites() async {
    final key = _sitesKey;
    if (key == null) return [];
    try {
      final list = Api.results(await api.get('/sites/?page_size=500'));
      await (await SharedPreferences.getInstance()).setString(key, jsonEncode(list));
      return list;
    } catch (_) {
      return cachedSites();
    }
  }

  String get _profileKey => 'profile|${api.baseUrl}';

  Future<void> _rememberProfile() async {
    if (me == null) return;
    await (await SharedPreferences.getInstance()).setString(_profileKey, jsonEncode(me));
  }

  Future<Map<String, dynamic>?> _cachedProfile() async {
    final raw = (await SharedPreferences.getInstance()).getString(_profileKey);
    return raw == null ? null : jsonDecode(raw) as Map<String, dynamic>;
  }

  Future<void> _forgetProfile() async => (await SharedPreferences.getInstance()).remove(_profileKey);

  Future<void> signOut() async {
    try {
      await api.post('/auth/logout/');
    } catch (_) {}
    await api.setToken(null);
    await _forgetProfile();
    me = null;
    notifyListeners();
  }

  Future<void> refreshCount() async {
    final sc = scope;
    unsent = sc == null ? 0 : (await queue.unsent(sc)).length;
    notifyListeners();
  }

  Future<String> sync() async {
    final sc = scope;
    if (sc == null) return 'Sign in to sync.';
    final r = await syncer.flush(sc);
    if (syncer.needsSignIn) {
      // Token expired: keep every item and ask the same user to sign in again; nothing is reassigned.
      sessionExpired = true;
      await api.setToken(null);
      await _forgetProfile();
      me = null;
      notifyListeners();
      return 'Your session expired. Sign in again; your saved items are kept.';
    }
    await refreshCount();
    return r.failed == 0 ? (r.synced == 0 ? 'Nothing to sync.' : 'Synced ${r.synced} item(s).') : 'Synced ${r.synced}, ${r.failed} still waiting.';
  }

  @override
  void dispose() {
    _sub?.cancel();
    _timer?.cancel();
    super.dispose();
  }
}

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final queue = await OfflineQueue.open();
  final edition = (await SharedPreferences.getInstance()).getString('edition') ?? 'cloud';
  final pendingDir = p.join(await getDatabasesPath(), 'pending-evidence');
  runApp(PostalField(queue: queue, pendingDir: pendingDir, edition: edition));
}

/// Two editions share one offline queue (items are scoped per account, workspace and server):
/// cloud (Supabase workspace, the default) and server (self-hosted Django API).
class PostalField extends StatefulWidget {
  const PostalField({super.key, required this.queue, required this.pendingDir, required this.edition});
  final OfflineQueue queue;
  final String pendingDir;
  final String edition;
  @override
  State<PostalField> createState() => _PostalFieldState();
}

class _PostalFieldState extends State<PostalField> {
  late String edition = widget.edition;
  AppState? server;

  Future<void> choose(String e) async {
    await (await SharedPreferences.getInstance()).setString('edition', e);
    if (e == 'server' && server == null) {
      final s = AppState(Api(), widget.queue)..onCloudEdition = () => choose('cloud');
      await s.start();
      server = s;
    }
    if (mounted) setState(() => edition = e);
  }

  @override
  void initState() {
    super.initState();
    if (edition == 'server') choose('server');
  }

  @override
  Widget build(BuildContext context) {
    if (edition == 'server') {
      final s = server;
      return s == null ? const MaterialApp(home: Scaffold(body: Center(child: CircularProgressIndicator()))) : ServerEditionApp(state: s);
    }
    return CloudRoot(queue: widget.queue, pendingDir: widget.pendingDir, onServerEdition: () => choose('server'));
  }
}

class ServerEditionApp extends StatelessWidget {
  const ServerEditionApp({super.key, required this.state});
  final AppState state;

  @override
  Widget build(BuildContext context) {
    return AppScope(
      state: state,
      child: AnimatedBuilder(
        animation: state,
        builder: (_, __) => MaterialApp(
          title: 'Postal Field',
          debugShowCheckedModeBanner: false,
          theme: buildTheme(Brightness.light),
          darkTheme: buildTheme(Brightness.dark),
          home: state.me == null ? const LoginScreen() : const HomeScreen(),
        ),
      ),
    );
  }
}

class AppScope extends InheritedWidget {
  const AppScope({super.key, required this.state, required super.child});
  final AppState state;
  static AppState of(BuildContext c) => c.dependOnInheritedWidgetOfExactType<AppScope>()!.state;
  @override
  bool updateShouldNotify(AppScope oldWidget) => oldWidget.state != state;
}
