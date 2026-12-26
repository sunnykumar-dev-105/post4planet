import 'dart:async';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/material.dart';

import 'api.dart';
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

  Future<void> start() async {
    await api.load();
    if (api.token != null) {
      try {
        me = await api.get('/auth/me/') as Map<String, dynamic>?;
      } on ApiException catch (e) {
        if (!e.offline) await api.setToken(null);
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
    final ms = data['memberships'] as List;
    if (ms.isNotEmpty) await api.save(newOrg: ms.first['organization']['slug'] as String);
    notifyListeners();
  }

  Future<void> signOut() async {
    try {
      await api.post('/auth/logout/');
    } catch (_) {}
    await api.setToken(null);
    me = null;
    notifyListeners();
  }

  Future<void> refreshCount() async {
    unsent = (await queue.unsent()).length;
    notifyListeners();
  }

  Future<String> sync() async {
    if (me == null) return 'Sign in to sync.';
    final r = await syncer.flush();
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
  final state = AppState(Api(), await OfflineQueue.open());
  await state.start();
  runApp(IitfApp(state: state));
}

class IitfApp extends StatelessWidget {
  const IitfApp({super.key, required this.state});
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
