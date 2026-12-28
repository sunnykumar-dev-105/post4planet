import 'dart:async';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../queue.dart';
import 'cloud_api.dart';
import 'cloud_screens.dart';
import 'cloud_state.dart';
import 'demo_workspace.dart';
import 'ocr_device.dart';

/// The cloud edition: sign in to a Supabase workspace, then office-first field work.
class CloudRoot extends StatefulWidget {
  const CloudRoot({super.key, required this.queue, required this.pendingDir, required this.onServerEdition, this.reader = const DeviceTextReader(), this.pick = pickWithCamera, this.apiFactory, this.watchConnectivity = true});
  final OfflineQueue queue;
  final String pendingDir;
  final VoidCallback onServerEdition;
  final TextReader reader;
  final PickImage pick;
  final CloudApi Function(String url, String key)? apiFactory;
  final bool watchConnectivity;
  @override
  State<CloudRoot> createState() => _CloudRootState();
}

class _CloudRootState extends State<CloudRoot> {
  CloudState? state;
  String url = defaultCloudUrl;
  String key = defaultCloudKey;
  bool loading = true;
  bool expired = false;
  DemoWorkspace? demo; // set while the on-phone fictional demo is open
  StreamSubscription? _net;
  Timer? _timer;

  CloudApi _api(String u, String k) => widget.apiFactory?.call(u, k) ?? CloudApi(url: u, key: k);

  @override
  void initState() {
    super.initState();
    _boot();
  }

  Future<void> _boot() async {
    final prefs = await SharedPreferences.getInstance();
    url = prefs.getString('cloud_url') ?? url;
    key = prefs.getString('cloud_key') ?? key;
    if (url.isNotEmpty && key.isNotEmpty) {
      final s = CloudState(api: _api(url, key), queue: widget.queue, pendingDir: widget.pendingDir);
      await s.start();
      if (s.api.session != null && s.membership != null) _attach(s);
    }
    if (mounted) setState(() => loading = false);
  }

  void _attach(CloudState s) {
    state?.removeListener(_changed);
    state = s..addListener(_changed);
    if (widget.watchConnectivity) {
      _net ??= Connectivity().onConnectivityChanged.listen((r) {
        final st = state;
        if (st == null) return;
        st.online = !r.contains(ConnectivityResult.none);
        demo?.offline = !st.online; // the demo honours the real signal, so offline saving behaves as it would
        if (st.online) {
          st.sync();
        } else {
          st.refreshCount();
        }
      });
      _timer ??= Timer.periodic(const Duration(minutes: 3), (_) => state?.sync());
    }
    unawaited(s.sync());
  }

  void _changed() {
    final s = state;
    if (s != null && !s.signedIn) {
      // Signed out or session expired: back to sign-in. Saved items stay on the phone for this account.
      expired = s.sessionExpired;
      s.removeListener(_changed);
      state = null;
      demo = null;
    }
    if (mounted) setState(() {});
  }

  Future<void> connect(String u, String k, String email, String password) async {
    final s = CloudState(api: _api(u, k), queue: widget.queue, pendingDir: widget.pendingDir);
    await s.signIn(email, password);
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('cloud_url', u);
    await prefs.setString('cloud_key', k);
    url = u;
    key = k;
    expired = false;
    demo = null;
    _attach(s);
    setState(() {});
  }

  /// Opens the fictional demo: an in-memory workspace on this phone (no account, no network).
  /// Its session is kept in memory only, so it never replaces a real workspace session.
  Future<void> openDemo(String email) async {
    final d = DemoWorkspace();
    final s = CloudState(api: CloudApi(url: demoUrl, key: demoKey, client: d.client(), store: MemorySessionStore()), queue: widget.queue, pendingDir: widget.pendingDir);
    // Signing in to the on-phone demo needs no signal. Only then does it follow the real
    // connection, so saving without a signal and sending later behave as in a real workspace.
    await s.signIn(email, demoPassword);
    if (widget.watchConnectivity) {
      d.offline = (await Connectivity().checkConnectivity()).contains(ConnectivityResult.none);
      s.online = !d.offline;
    }
    demo = d;
    expired = false;
    _attach(s);
    setState(() {});
  }

  @override
  void dispose() {
    _net?.cancel();
    _timer?.cancel();
    state?.removeListener(_changed);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = state;
    Widget home;
    if (loading) {
      home = const Scaffold(body: Center(child: CircularProgressIndicator()));
    } else if (s == null) {
      home = Builder(builder: (context) => Column(children: [
            if (expired) const MaterialBanner(content: Text('Your session expired. Sign in again; items saved on this phone are kept and sent only for your account.'), actions: [SizedBox.shrink()]),
            Expanded(child: CloudSignInScreen(key: ValueKey('$url|$key'), url: url, key_: key, onConnect: connect, onDemo: openDemo, onServerEdition: widget.onServerEdition)),
          ]));
    } else {
      home = const CloudHome();
    }
    return MaterialApp(
      title: 'Postal Field',
      debugShowCheckedModeBanner: false,
      theme: fieldTheme(Brightness.light),
      darkTheme: fieldTheme(Brightness.dark),
      // The scope wraps the navigator, so pushed screens see it too.
      builder: (context, child) => s == null ? child! : CloudScope(state: s, reader: widget.reader, pick: widget.pick, scanner: widget.watchConnectivity, child: child!),
      home: home,
    );
  }
}
