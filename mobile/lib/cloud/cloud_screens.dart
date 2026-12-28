// Postal Field, cloud edition: office-first field work inside a jurisdiction.
// Offices -> office -> weekly service report / disruption; Fleet -> vehicle (QR) -> fuel fill with receipt OCR;
// Capture -> bills and meter photos; Sync -> what is still on this phone.
import 'package:flutter/material.dart';
import 'package:flutter/services.dart' show PlatformException;
import 'package:image_picker/image_picker.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import '../api.dart' show ApiException;
import '../queue.dart';
import 'cloud_state.dart';
import 'cloud_sync.dart';
import 'demo_workspace.dart';
import 'field.dart';
import 'ocr_device.dart';

const navy = Color(0xFF13263D);
const copper = Color(0xFFB5652B);
const _stateColor = {OfficeState.disrupted: Color(0xFFB42318), OfficeState.due: Color(0xFFB5652B), OfficeState.reported: Color(0xFF2E7D4F)};
const _stateText = {OfficeState.disrupted: 'Disrupted', OfficeState.due: 'Report due', OfficeState.reported: 'Reported'};

typedef PickImage = Future<String?> Function(bool camera);

Future<String?> pickWithCamera(bool camera) async =>
    (await ImagePicker().pickImage(source: camera ? ImageSource.camera : ImageSource.gallery, imageQuality: 82, maxWidth: 1600, maxHeight: 1600))?.path;

/// Runs the picker and explains a refused permission instead of failing silently.
Future<String?> pickExplained(BuildContext context, PickImage pick, bool camera) async {
  try {
    return await pick(camera);
  } on PlatformException catch (e) {
    if (!context.mounted) return null;
    final denied = e.code.contains('denied') || e.code.contains('access');
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      duration: const Duration(seconds: 8),
      content: Text(denied
          ? (camera
              ? 'Camera access is off for Postal Field. Allow it in Settings › Apps › Postal Field › Permissions, or choose a photo from the Gallery.'
              : 'Photo access is off for Postal Field. Allow it in Settings › Apps › Postal Field › Permissions, or take a photo instead.')
          : 'Could not open the ${camera ? 'camera' : 'gallery'}. Try again, or use the ${camera ? 'Gallery' : 'camera'}.'),
    ));
    return null;
  }
}

/// Dependencies for the cloud screens (replaced in tests).
class CloudScope extends InheritedNotifier<CloudState> {
  const CloudScope({super.key, required CloudState state, required this.reader, required this.pick, this.scanner = true, required super.child}) : super(notifier: state);
  final TextReader reader;
  final PickImage pick;
  final bool scanner;
  CloudState get state => notifier!;
  static CloudScope of(BuildContext c) => c.dependOnInheritedWidgetOfExactType<CloudScope>()!;
}

void say(BuildContext c, String msg) => ScaffoldMessenger.of(c).showSnackBar(SnackBar(content: Text(msg), behavior: SnackBarBehavior.floating));

ThemeData fieldTheme(Brightness b) {
  final scheme = ColorScheme.fromSeed(seedColor: navy, primary: b == Brightness.light ? navy : const Color(0xFFB9C8E0), secondary: copper, brightness: b);
  return ThemeData(
    colorScheme: scheme,
    useMaterial3: true,
    appBarTheme: AppBarTheme(backgroundColor: b == Brightness.light ? navy : const Color(0xFF0B1626), foregroundColor: Colors.white),
    navigationBarTheme: NavigationBarThemeData(backgroundColor: b == Brightness.light ? navy : const Color(0xFF0B1626), indicatorColor: copper,
        labelTextStyle: WidgetStateProperty.all(const TextStyle(color: Colors.white, fontSize: 12)), iconTheme: WidgetStateProperty.all(const IconThemeData(color: Colors.white))),
    inputDecorationTheme: InputDecorationTheme(border: OutlineInputBorder(borderRadius: BorderRadius.circular(6)), filled: true),
    filledButtonTheme: FilledButtonThemeData(style: FilledButton.styleFrom(minimumSize: const Size(48, 52), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(6)))),
    outlinedButtonTheme: OutlinedButtonThemeData(style: OutlinedButton.styleFrom(minimumSize: const Size(48, 48), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(6)))),
    cardTheme: CardTheme(elevation: 0, margin: const EdgeInsets.symmetric(vertical: 4), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(6), side: BorderSide(color: scheme.outlineVariant))),
  );
}

// ---------------------------------------------------------------------------
// Sign-in
// ---------------------------------------------------------------------------

class CloudSignInScreen extends StatefulWidget {
  const CloudSignInScreen({super.key, required this.onConnect, required this.onServerEdition, this.onDemo, this.url = '', this.key_ = ''});
  final Future<void> Function(String url, String key, String email, String password) onConnect;
  final Future<void> Function(String email)? onDemo;
  final VoidCallback onServerEdition;
  final String url;
  final String key_;
  @override
  State<CloudSignInScreen> createState() => _CloudSignInScreenState();
}

class _CloudSignInScreenState extends State<CloudSignInScreen> {
  late final url = TextEditingController(text: widget.url);
  late final key = TextEditingController(text: widget.key_);
  final email = TextEditingController();
  final password = TextEditingController();
  bool busy = false;
  String? error;

  Future<void> go() async {
    final e = checkCloudUrl(url.text) ?? checkPublishableKey(key.text);
    if (e != null) return setState(() => error = e);
    if (email.text.trim().isEmpty || password.text.isEmpty) return setState(() => error = 'Enter your email and password.');
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await widget.onConnect(url.text.trim().replaceAll(RegExp(r'/+$'), ''), key.text.trim(), email.text.trim(), password.text);
    } on ApiException catch (x) {
      if (mounted) setState(() => error = x.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> demo(String who) async {
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await widget.onDemo!(who);
    } on ApiException catch (x) {
      if (mounted) setState(() => error = x.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Widget demoCard(BuildContext context) => Card(
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('Try the fictional demo', style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 4),
            const Text('No account needed. It runs on this phone with made-up data, sends nothing anywhere and resets when the app restarts. Camera, text reading, QR codes and offline saving work as in a real workspace.'),
            const SizedBox(height: 12),
            Wrap(spacing: 8, runSpacing: 8, children: [
              for (final (who, label) in demoPeople) OutlinedButton(onPressed: busy ? null : () => demo(who), child: Text(label)),
            ]),
          ]),
        ),
      );

  @override
  Widget build(BuildContext context) {
    final preset = widget.url.isNotEmpty && widget.key_.isNotEmpty;
    return Scaffold(
      body: SafeArea(
        // Built eagerly (a short form), so every field exists even on small screens.
        child: SingleChildScrollView(padding: const EdgeInsets.all(24), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          const SizedBox(height: 16),
          Row(children: [
            Container(width: 44, height: 44, decoration: BoxDecoration(color: navy, borderRadius: BorderRadius.circular(6)), child: const Icon(Icons.local_post_office_outlined, color: copper)),
            const SizedBox(width: 12),
            Expanded(child: Text('Postal Field', style: Theme.of(context).textTheme.headlineSmall)),
          ]),
          const SizedBox(height: 8),
          const Text('Weekly service reports, disruptions and fuel fills for the offices in your jurisdiction. Works without a signal; sends when you are back online.'),
          const SizedBox(height: 20),
          if (widget.onDemo != null) ...[demoCard(context), const SizedBox(height: 20), Text('Sign in to your workspace', style: Theme.of(context).textTheme.titleMedium)],
          ExpansionTile(
            initiallyExpanded: !preset,
            tilePadding: EdgeInsets.zero,
            title: const Text('Cloud workspace'),
            subtitle: Text(preset ? 'Set by your administrator' : 'Project address and publishable key'),
            children: [
              TextField(controller: url, keyboardType: TextInputType.url, decoration: const InputDecoration(labelText: 'Project address')),
              const SizedBox(height: 8),
              TextField(controller: key, decoration: const InputDecoration(labelText: 'Publishable key', helperText: 'Public key only. Never a secret or service-role key.')),
              const SizedBox(height: 8),
            ],
          ),
          TextField(controller: email, keyboardType: TextInputType.emailAddress, autofillHints: const [AutofillHints.email], decoration: const InputDecoration(labelText: 'Email')),
          const SizedBox(height: 12),
          TextField(controller: password, obscureText: true, autofillHints: const [AutofillHints.password], decoration: const InputDecoration(labelText: 'Password'), onSubmitted: (_) => go()),
          if (error != null) Padding(padding: const EdgeInsets.only(top: 10), child: Text(error!, style: TextStyle(color: Theme.of(context).colorScheme.error))),
          const SizedBox(height: 16),
          FilledButton(onPressed: busy ? null : go, child: Text(busy ? 'Signing in…' : 'Sign in')),
          const SizedBox(height: 8),
          const Text('Accounts are created by invitation from the web console at post4planet.pages.dev/app/.', style: TextStyle(fontSize: 13)),
          const SizedBox(height: 24),
          TextButton(onPressed: widget.onServerEdition, child: const Text('Use a self-hosted server instead')),
        ])),
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Home with role navigation
// ---------------------------------------------------------------------------

class CloudHome extends StatefulWidget {
  const CloudHome({super.key});
  @override
  State<CloudHome> createState() => _CloudHomeState();
}

class _CloudHomeState extends State<CloudHome> {
  int tab = 0;

  @override
  Widget build(BuildContext context) {
    final s = CloudScope.of(context).state;
    final tabs = <(String, IconData, Widget)>[
      ('Offices', Icons.account_tree_outlined, const OfficesTab()),
      if (s.can('fuel.log')) ('Fleet', Icons.local_shipping_outlined, const FleetTab()),
      if (s.can('evidence.upload')) ('Capture', Icons.document_scanner_outlined, const CaptureTab()),
      ('Sync', Icons.sync, const SyncTab()),
    ];
    final i = tab.clamp(0, tabs.length - 1);
    return Scaffold(
      appBar: AppBar(
        title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(tabs[i].$1),
          Text(s.jurisdiction, style: const TextStyle(fontSize: 12, color: Color(0xFFE8C6A8)), semanticsLabel: 'Your jurisdiction: ${s.jurisdiction}'),
        ]),
        actions: [
          if (!s.online) const Padding(padding: EdgeInsets.only(right: 4), child: Chip(avatar: Icon(Icons.cloud_off, size: 16), label: Text('Offline'))),
          if (s.unsent > 0)
            IconButton(tooltip: '${s.unsent} item(s) waiting to send', onPressed: () => setState(() => tab = tabs.length - 1), icon: Badge(label: Text('${s.unsent}'), child: const Icon(Icons.outbox_outlined))),
          PopupMenuButton<String>(
            tooltip: 'Account',
            onSelected: (v) async {
              if (v == 'out') {
                await s.signOut();
              } else {
                await s.chooseWorkspace(v);
              }
            },
            itemBuilder: (_) => [
              for (final m in s.memberships) CheckedPopupMenuItem(value: m.orgId, checked: m.orgId == s.membership?.orgId, child: Text(m.orgName)),
              const PopupMenuDivider(),
              const PopupMenuItem(value: 'out', child: Text('Sign out')),
            ],
          ),
        ],
      ),
      body: tabs[i].$3,
      bottomNavigationBar: NavigationBar(
        selectedIndex: i,
        onDestinationSelected: (v) => setState(() => tab = v),
        destinations: [for (final t in tabs) NavigationDestination(icon: Icon(t.$2), label: t.$1)],
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Offices
// ---------------------------------------------------------------------------

class OfficesTab extends StatefulWidget {
  const OfficesTab({super.key});
  @override
  State<OfficesTab> createState() => _OfficesTabState();
}

class _OfficesTabState extends State<OfficesTab> {
  String filter = '';
  @override
  Widget build(BuildContext context) {
    final s = CloudScope.of(context).state;
    final week = lastWeek(DateTime.now());
    return RefreshIndicator(
      onRefresh: s.reload,
      child: FutureBuilder<Set<String>>(
        future: s.queuedReportOffices(week),
        builder: (context, snap) {
          final weeks = officeWeeks(s.offices, week, s.reports, s.disruptions, queuedReports: snap.data ?? const {});
          final shown = filter.isEmpty ? weeks : weeks.where((w) => '${w.office.name} ${w.office.code}'.toLowerCase().contains(filter.toLowerCase())).toList();
          final due = weeks.where((w) => w.state == OfficeState.due).length;
          final disrupted = weeks.where((w) => w.state == OfficeState.disrupted).length;
          return ListView(padding: const EdgeInsets.all(16), children: [
            if (s.membership!.isDemo) const _Banner(Icons.science_outlined, 'Fictional demo workspace. Not India Post data.'),
            if (s.loadError != null) _Banner(Icons.error_outline, s.loadError!),
            if (!s.online && s.refreshedAt != null) _Banner(Icons.cloud_off, 'Offline. Showing what was loaded ${_ago(s.refreshedAt!)}.'),
            Text('Week of $week', style: Theme.of(context).textTheme.titleMedium),
            Text('${weeks.length} office(s) · $due report(s) due · $disrupted disrupted'),
            const SizedBox(height: 12),
            if (weeks.length > 8) TextField(decoration: const InputDecoration(prefixIcon: Icon(Icons.search), labelText: 'Find an office'), onChanged: (v) => setState(() => filter = v)),
            const SizedBox(height: 8),
            if (weeks.isEmpty)
              const _Empty(Icons.account_tree_outlined, 'No offices in your jurisdiction yet', 'An administrator adds offices in the web console. Pull down to refresh.'),
            for (final w in shown) OfficeCard(w: w, path: ancestry(s.units, w.office)),
          ]);
        },
      ),
    );
  }
}

String _ago(DateTime t) {
  final m = DateTime.now().difference(t).inMinutes;
  if (m < 2) return 'just now';
  if (m < 120) return '$m minutes ago';
  return '${m ~/ 60} hours ago';
}

class OfficeCard extends StatelessWidget {
  const OfficeCard({super.key, required this.w, required this.path});
  final OfficeWeek w;
  final String path;
  @override
  Widget build(BuildContext context) {
    final c = _stateColor[w.state]!;
    final label = '${_stateText[w.state]}${w.openDisruptions > 1 ? ' (${w.openDisruptions})' : ''}${w.queued ? ' · on this phone' : ''}';
    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => OfficeScreen(office: w.office))),
        child: IntrinsicHeight(
          child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Container(width: 6, color: c),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(12, 10, 8, 10),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('${w.office.name} · ${w.office.code}', style: Theme.of(context).textTheme.titleSmall),
                  Text('${kindLabel[w.office.kind]}${w.office.rural ? ' · rural' : ''}${path.isEmpty ? '' : ' · $path'}', style: Theme.of(context).textTheme.bodySmall),
                ]),
              ),
            ),
            Center(child: Padding(padding: const EdgeInsets.only(right: 12), child: Text(label, style: TextStyle(color: c, fontWeight: FontWeight.w600)))),
          ]),
        ),
      ),
    );
  }
}

class OfficeScreen extends StatelessWidget {
  const OfficeScreen({super.key, required this.office});
  final Unit office;
  @override
  Widget build(BuildContext context) {
    final s = CloudScope.of(context).state;
    return AnimatedBuilder(
      animation: s,
      builder: (context, _) {
        final open = s.disruptions.where((d) => d['unit_id'] == office.id).toList();
        final recent = s.reports.where((r) => r['unit_id'] == office.id).toList()..sort((a, b) => '${b['week_start']}'.compareTo('${a['week_start']}'));
        return Scaffold(
          appBar: AppBar(title: Text(office.name)),
          body: ListView(padding: const EdgeInsets.all(16), children: [
            Text(ancestry(s.units, office), style: Theme.of(context).textTheme.bodySmall),
            Text('${kindLabel[office.kind]} · code ${office.code}${office.rural ? ' · rural' : ''}'),
            const SizedBox(height: 16),
            if (s.can('service.report'))
              FilledButton.icon(icon: const Icon(Icons.fact_check_outlined), label: const Text('Weekly service report'),
                  onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => ServiceReportScreen(office: office)))),
            const SizedBox(height: 8),
            if (s.can('disruption.report'))
              OutlinedButton.icon(icon: const Icon(Icons.report_outlined), label: const Text('Report a disruption'),
                  onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => DisruptionScreen(office: office)))),
            if (!s.can('service.report') && !s.can('disruption.report'))
              const _Banner(Icons.info_outline, 'Your role reviews and verifies this office in the web console. Field reports are made by postmasters and field staff.'),
            const SizedBox(height: 20),
            Text('Open disruptions', style: Theme.of(context).textTheme.titleMedium),
            if (open.isEmpty) const Text('None reported.'),
            for (final d in open)
              Card(child: ListTile(leading: const Icon(Icons.warning_amber_outlined), title: Text('${d['kind']} · ${d['severity']}'), subtitle: Text('${d['description']}\nSince ${'${d['started_at']}'.substring(0, 16).replaceFirst('T', ' ')}'))),
            const SizedBox(height: 20),
            Text('Recent weekly reports', style: Theme.of(context).textTheme.titleMedium),
            if (recent.isEmpty) const Text('None in the last five weeks.'),
            for (final r in recent.take(5)) ListTile(dense: true, contentPadding: EdgeInsets.zero, title: Text('Week of ${r['week_start']}'), trailing: Text('${r['status']}')),
          ]),
        );
      },
    );
  }
}

// ---------------------------------------------------------------------------
// Weekly service report
// ---------------------------------------------------------------------------

class ServiceReportScreen extends StatefulWidget {
  const ServiceReportScreen({super.key, required this.office});
  final Unit office;
  @override
  State<ServiceReportScreen> createState() => _ServiceReportScreenState();
}

class _ServiceReportScreenState extends State<ServiceReportScreen> {
  late final weeks = [for (var i = 0; i < 3; i++) mondayOf(DateTime.now().subtract(Duration(days: 7 * i)))];
  late String week = weeks[1];
  final hours = TextEditingController();
  final onTime = TextEditingController();
  final days = TextEditingController();
  final note = TextEditingController();
  bool? accessible;
  String? error;

  /// Empty means "not measured" (stored as missing, never as zero).
  static (double?, String?) _field(String raw, String name, double max, {bool whole = false}) {
    final t = raw.trim();
    if (t.isEmpty) return (null, null);
    final v = double.tryParse(t);
    if (v == null || v < 0 || v > max || (whole && v != v.roundToDouble())) return (null, '$name must be ${whole ? 'a whole number' : 'a number'} from 0 to ${max.toStringAsFixed(0)}.');
    return (v, null);
  }

  Future<void> save() async {
    final s = CloudScope.of(context).state;
    final h = _field(hours.text, 'Open hours', 168), o = _field(onTime.text, 'On-time delivery', 100), d = _field(days.text, 'Counter days', 7, whole: true);
    final problem = h.$2 ?? o.$2 ?? d.$2;
    if (problem != null) return setState(() => error = problem);
    if (h.$1 == null && o.$1 == null && d.$1 == null && accessible == null) return setState(() => error = 'Fill at least one measure. Leave a field empty if it was not measured.');
    final id = OfflineQueue.newId();
    await s.enqueue(recordItem('service_reports', {
      'id': id, 'org_id': s.membership!.orgId, 'unit_id': widget.office.id, 'week_start': week,
      'available_hours': h.$1, 'on_time_pct': o.$1, 'counter_days': d.$1?.toInt(), 'accessible': accessible, 'note': note.text.trim(),
    }, 'Week of $week · ${widget.office.name}'));
    final msg = await s.sync();
    if (!mounted) return;
    say(context, s.unsent == 0 ? 'Report sent.' : 'Saved on this phone. $msg');
    Navigator.pop(context);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text('Weekly report · ${widget.office.code}')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Text(widget.office.name, style: Theme.of(context).textTheme.titleMedium),
        const SizedBox(height: 8),
        Wrap(spacing: 8, children: [
          for (final w in weeks) ChoiceChip(label: Text(w == weeks[0] ? 'This week' : 'Week of $w'), selected: week == w, onSelected: (_) => setState(() => week = w)),
        ]),
        const SizedBox(height: 16),
        TextField(controller: hours, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: const InputDecoration(labelText: 'Hours the counter was open', suffixText: 'h')),
        const SizedBox(height: 12),
        TextField(controller: onTime, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: const InputDecoration(labelText: 'Mail delivered on time', suffixText: '%')),
        const SizedBox(height: 12),
        TextField(controller: days, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Days the counter opened', suffixText: 'of 7')),
        const SizedBox(height: 12),
        const Text('Step-free access available all week?'),
        Wrap(spacing: 8, children: [
          for (final o in const [(true, 'Yes'), (false, 'No'), (null, 'Not checked')]) ChoiceChip(label: Text(o.$2), selected: accessible == o.$1, onSelected: (_) => setState(() => accessible = o.$1)),
        ]),
        const SizedBox(height: 12),
        TextField(controller: note, maxLines: 3, maxLength: 1000, decoration: const InputDecoration(labelText: 'Note (optional)')),
        const Text('Leave a field empty if it was not measured. Empty is recorded as missing, not zero.', style: TextStyle(fontSize: 13)),
        if (error != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(error!, style: TextStyle(color: Theme.of(context).colorScheme.error))),
        const SizedBox(height: 16),
        FilledButton.icon(onPressed: save, icon: const Icon(Icons.send_outlined), label: const Text('Send report')),
      ]),
    );
  }
}

// ---------------------------------------------------------------------------
// Disruption
// ---------------------------------------------------------------------------

class DisruptionScreen extends StatefulWidget {
  const DisruptionScreen({super.key, required this.office});
  final Unit office;
  @override
  State<DisruptionScreen> createState() => _DisruptionScreenState();
}

class _DisruptionScreenState extends State<DisruptionScreen> {
  static const kinds = {'power': 'Power cut', 'flood': 'Flooding', 'heat': 'Heat', 'staff': 'Staff absence', 'connectivity': 'Network down', 'vehicle': 'Vehicle breakdown', 'building': 'Building', 'other': 'Other'};
  static const severities = {'minor': 'Minor', 'partial': 'Partial service', 'closed': 'Office closed'};
  String kind = 'power';
  String severity = 'partial';
  DateTime started = DateTime.now();
  final description = TextEditingController();
  String? photo;
  bool busy = false;

  Future<void> save() async {
    final scope = CloudScope.of(context);
    final s = scope.state;
    if (description.text.trim().length < 5) return say(context, 'Describe what happened in a few words.');
    setState(() => busy = true);
    try {
      String? photoId;
      if (photo != null) {
        final ev = await prepareEvidence(sourcePath: photo!, pendingDir: s.pendingDir, orgId: s.membership!.orgId, kind: 'photo', unitId: widget.office.id, label: 'Photo · ${widget.office.name}');
        await s.enqueue(ev);
        photoId = ev.clientUuid;
      }
      await s.enqueue(recordItem('disruptions', {
        'id': OfflineQueue.newId(), 'org_id': s.membership!.orgId, 'unit_id': widget.office.id, 'kind': kind, 'severity': severity,
        'started_at': started.toUtc().toIso8601String(), 'description': description.text.trim(), 'photo_id': photoId,
      }, '${kinds[kind]} · ${widget.office.name}', needs: [if (photoId != null) photoId]));
      final msg = await s.sync();
      if (!mounted) return;
      say(context, s.unsent == 0 ? 'Disruption reported. The division is notified in the web console.' : 'Saved on this phone. $msg');
      Navigator.pop(context);
    } on ApiException catch (e) {
      if (mounted) say(context, e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text('Disruption · ${widget.office.code}')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Wrap(spacing: 8, runSpacing: 8, children: [for (final e in kinds.entries) ChoiceChip(label: Text(e.value), selected: kind == e.key, onSelected: (_) => setState(() => kind = e.key))]),
        const SizedBox(height: 12),
        SegmentedButton<String>(segments: [for (final e in severities.entries) ButtonSegment(value: e.key, label: Text(e.value))], selected: {severity}, onSelectionChanged: (v) => setState(() => severity = v.first)),
        const SizedBox(height: 12),
        ListTile(contentPadding: EdgeInsets.zero, title: const Text('Started'), subtitle: Text('${isoDate(started)} ${started.hour.toString().padLeft(2, '0')}:${started.minute.toString().padLeft(2, '0')}'),
            trailing: const Icon(Icons.schedule), onTap: () async {
          final d = await showDatePicker(context: context, initialDate: started, firstDate: DateTime.now().subtract(const Duration(days: 30)), lastDate: DateTime.now());
          if (d == null || !context.mounted) return;
          final t = await showTimePicker(context: context, initialTime: TimeOfDay.fromDateTime(started));
          final next = DateTime(d.year, d.month, d.day, t?.hour ?? 9, t?.minute ?? 0);
          setState(() => started = next.isAfter(DateTime.now()) ? DateTime.now() : next);
        }),
        TextField(controller: description, maxLines: 3, maxLength: 2000, decoration: const InputDecoration(labelText: 'What happened, and what still works?')),
        PhotoField(path: photo, onChanged: (p) => setState(() => photo = p)),
        const SizedBox(height: 16),
        FilledButton.icon(onPressed: busy ? null : save, icon: const Icon(Icons.send_outlined), label: const Text('Report disruption')),
      ]),
    );
  }
}

class PhotoField extends StatelessWidget {
  const PhotoField({super.key, required this.path, required this.onChanged, this.label = 'photo'});
  final String? path;
  final ValueChanged<String?> onChanged;
  final String label;
  @override
  Widget build(BuildContext context) {
    final pick = CloudScope.of(context).pick;
    if (path != null) {
      return ListTile(contentPadding: EdgeInsets.zero, leading: const Icon(Icons.image_outlined), title: Text('${label[0].toUpperCase()}${label.substring(1)} attached'),
          trailing: IconButton(tooltip: 'Remove $label', icon: const Icon(Icons.close), onPressed: () => onChanged(null)));
    }
    return Row(children: [
      Expanded(child: OutlinedButton.icon(icon: const Icon(Icons.photo_camera_outlined), label: Text('Take $label'), onPressed: () async => onChanged(await pickExplained(context, pick, true)))),
      const SizedBox(width: 8),
      Expanded(child: OutlinedButton.icon(icon: const Icon(Icons.photo_library_outlined), label: const Text('Gallery'), onPressed: () async => onChanged(await pickExplained(context, pick, false)))),
    ]);
  }
}

// ---------------------------------------------------------------------------
// Fleet and fuel
// ---------------------------------------------------------------------------

class FleetTab extends StatelessWidget {
  const FleetTab({super.key});
  @override
  Widget build(BuildContext context) {
    final scope = CloudScope.of(context);
    final s = scope.state;
    final mine = s.vehicles.where((v) => s.units.any((u) => u.id == v.unitId && inScope(s.membership?.scopePath, u.path))).toList();
    String office(Vehicle v) => s.units.where((u) => u.id == v.unitId).map((u) => u.name).firstOrNull ?? '';
    return ListView(padding: const EdgeInsets.all(16), children: [
      if (scope.scanner)
        FilledButton.icon(icon: const Icon(Icons.qr_code_scanner), label: const Text('Scan vehicle tag'), onPressed: () async {
          final v = await Navigator.push<Vehicle>(context, MaterialPageRoute(builder: (_) => const TagScanScreen()));
          if (v != null && context.mounted) await Navigator.push(context, MaterialPageRoute(builder: (_) => FuelFillScreen(vehicle: v)));
        }),
      const SizedBox(height: 12),
      if (mine.isEmpty) const _Empty(Icons.local_shipping_outlined, 'No vehicles in your jurisdiction', 'A fleet manager adds vehicles in the web console.'),
      for (final v in mine)
        Card(child: ListTile(
          leading: Icon(v.electric ? Icons.electric_bolt : Icons.local_gas_station_outlined),
          title: Text(v.label),
          subtitle: Text('${v.kind.replaceAll('_', ' ')} · ${v.fuel} · ${office(v)}'),
          trailing: v.electric ? const Text('Electric') : const Icon(Icons.chevron_right),
          onTap: v.electric ? () => say(context, 'Electric vehicles are logged as electricity on the web, not as fuel.') : () => Navigator.push(context, MaterialPageRoute(builder: (_) => FuelFillScreen(vehicle: v))),
        )),
    ]);
  }
}

/// Matches a scanned tag to a vehicle this person can see. Codes are plain text; links are never opened.
class TagScanScreen extends StatefulWidget {
  const TagScanScreen({super.key});
  @override
  State<TagScanScreen> createState() => _TagScanScreenState();
}

class _TagScanScreenState extends State<TagScanScreen> {
  final manual = TextEditingController();
  bool done = false;
  void handle(String raw) {
    if (done) return;
    final s = CloudScope.of(context).state;
    final hit = resolveTag(raw, s.vehicles, s.offices);
    if (hit.vehicle != null) {
      done = true;
      Navigator.pop(context, hit.vehicle);
    } else if (hit.office != null) {
      done = true;
      Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => OfficeScreen(office: hit.office!)));
    } else {
      say(context, 'No vehicle or office with that tag in your jurisdiction.');
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Scan tag')),
      body: Column(children: [
        Expanded(child: MobileScanner(onDetect: (cap) {
          final v = cap.barcodes.firstOrNull?.rawValue;
          if (v != null) handle(v);
        })),
        Padding(
          padding: const EdgeInsets.all(16),
          child: Row(children: [
            Expanded(child: TextField(controller: manual, decoration: const InputDecoration(labelText: 'Or type the tag (e.g. RV-02)'))),
            const SizedBox(width: 8),
            FilledButton(onPressed: () => handle(manual.text), child: const Text('Find')),
          ]),
        ),
      ]),
    );
  }
}

class FuelFillScreen extends StatefulWidget {
  const FuelFillScreen({super.key, required this.vehicle});
  final Vehicle vehicle;
  @override
  State<FuelFillScreen> createState() => _FuelFillScreenState();
}

class _FuelFillScreenState extends State<FuelFillScreen> {
  final litres = TextEditingController();
  final odometer = TextEditingController();
  final cost = TextEditingController();
  DateTime day = DateTime.now();
  String? receipt;
  Suggested? suggested;
  String? ocrText;
  bool reading = false;
  bool checked = false;
  bool busy = false;

  Future<void> read() async {
    final reader = CloudScope.of(context).reader;
    setState(() => reading = true);
    try {
      final text = await reader.read(receipt!);
      setState(() {
        ocrText = text;
        suggested = suggestFields(text);
        checked = false;
      });
    } catch (_) {
      if (mounted) say(context, 'Could not read the receipt. Type the numbers instead.');
    } finally {
      if (mounted) setState(() => reading = false);
    }
  }

  void use() {
    final g = suggested!;
    setState(() {
      if (g.litres != null) litres.text = _fmt(g.litres!);
      if (g.odometerKm != null) odometer.text = _fmt(g.odometerKm!);
      if (g.costInr != null) cost.text = _fmt(g.costInr!);
      if (g.filledOn != null) {
        final d = DateTime.parse(g.filledOn!);
        if (!d.isAfter(DateTime.now())) day = d;
      }
    });
  }

  Future<void> save() async {
    final s = CloudScope.of(context).state;
    final l = double.tryParse(litres.text.trim()), km = double.tryParse(odometer.text.trim());
    final c = cost.text.trim().isEmpty ? null : double.tryParse(cost.text.trim());
    if (l == null || l <= 0 || l > 400) return say(context, 'Enter the litres (more than 0, at most 400).');
    if (km == null || km < 0) return say(context, 'Enter the odometer reading in km.');
    if (cost.text.trim().isNotEmpty && (c == null || c < 0)) return say(context, 'The amount must be a number.');
    if (suggested != null && !checked) return say(context, 'Tick that you checked the numbers against the receipt.');
    setState(() => busy = true);
    try {
      String? evId;
      if (receipt != null) {
        final ev = await prepareEvidence(sourcePath: receipt!, pendingDir: s.pendingDir, orgId: s.membership!.orgId, kind: 'fuel_receipt', unitId: widget.vehicle.unitId,
            label: 'Receipt · ${widget.vehicle.label}',
            ocr: suggested == null ? const {} : {'engine': 'ml-kit-latin-on-device', 'text': (ocrText ?? '').length > 4000 ? ocrText!.substring(0, 4000) : ocrText, 'suggested': suggested!.toJson(), 'checked_by_submitter': checked});
        await s.enqueue(ev);
        evId = ev.clientUuid;
      }
      await s.enqueue(recordItem('fuel_logs', {
        'id': OfflineQueue.newId(), 'org_id': s.membership!.orgId, 'vehicle_id': widget.vehicle.id, 'filled_on': isoDate(day),
        'litres': l, 'odometer_km': km, 'cost_inr': c, 'evidence_id': evId,
      }, 'Fuel ${_fmt(l)} L · ${widget.vehicle.label}', needs: [if (evId != null) evId]));
      final msg = await s.sync();
      if (!mounted) return;
      say(context, s.unsent == 0 ? 'Fuel fill sent.' : 'Saved on this phone. $msg');
      Navigator.pop(context);
    } on ApiException catch (e) {
      if (mounted) say(context, e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final g = suggested;
    return Scaffold(
      appBar: AppBar(title: Text('Fuel · ${widget.vehicle.label}')),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        PhotoField(path: receipt, label: 'receipt', onChanged: (p) => setState(() {
              receipt = p;
              suggested = null;
              ocrText = null;
              checked = false;
            })),
        if (receipt != null && g == null)
          Padding(padding: const EdgeInsets.only(top: 8), child: OutlinedButton.icon(onPressed: reading ? null : read, icon: const Icon(Icons.document_scanner_outlined), label: Text(reading ? 'Reading on this phone…' : 'Read receipt'))),
        if (g != null)
          Card(
            color: Theme.of(context).colorScheme.secondaryContainer,
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                const Text('Read from the photo (check every number)', style: TextStyle(fontWeight: FontWeight.w600)),
                if (g.isEmpty) const Text('Nothing recognisable. Type the numbers from the receipt.'),
                if (g.litres != null) Text('Litres: ${_fmt(g.litres!)}'),
                if (g.odometerKm != null) Text('Odometer: ${_fmt(g.odometerKm!)} km'),
                if (g.costInr != null) Text('Amount: ₹${_fmt(g.costInr!)}'),
                if (g.filledOn != null) Text('Date: ${g.filledOn}'),
                if (!g.isEmpty) Align(alignment: Alignment.centerLeft, child: TextButton(onPressed: use, child: const Text('Copy into the form'))),
              ]),
            ),
          ),
        const SizedBox(height: 12),
        TextField(controller: litres, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: const InputDecoration(labelText: 'Litres', suffixText: 'L')),
        const SizedBox(height: 12),
        TextField(controller: odometer, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: const InputDecoration(labelText: 'Odometer', suffixText: 'km')),
        const SizedBox(height: 12),
        TextField(controller: cost, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: const InputDecoration(labelText: 'Amount paid (optional)', prefixText: '₹ ')),
        ListTile(contentPadding: EdgeInsets.zero, title: const Text('Date of fill'), subtitle: Text(isoDate(day)), trailing: const Icon(Icons.edit_calendar_outlined), onTap: () async {
          final d = await showDatePicker(context: context, initialDate: day, firstDate: DateTime.now().subtract(const Duration(days: 90)), lastDate: DateTime.now());
          if (d != null) setState(() => day = d);
        }),
        if (g != null) CheckboxListTile(contentPadding: EdgeInsets.zero, value: checked, onChanged: (v) => setState(() => checked = v ?? false), title: const Text('I checked these numbers against the receipt')),
        const Text('The server works out km per litre from the previous fill and flags unusual values for the fleet manager.', style: TextStyle(fontSize: 13)),
        const SizedBox(height: 16),
        FilledButton.icon(onPressed: busy ? null : save, icon: const Icon(Icons.save_outlined), label: const Text('Save fuel fill')),
      ]),
    );
  }
}

String _fmt(double v) => v == v.roundToDouble() ? v.toStringAsFixed(0) : v.toString();

// ---------------------------------------------------------------------------
// Evidence capture
// ---------------------------------------------------------------------------

class CaptureTab extends StatefulWidget {
  const CaptureTab({super.key});
  @override
  State<CaptureTab> createState() => _CaptureTabState();
}

class _CaptureTabState extends State<CaptureTab> {
  static const kinds = {'bill': 'Electricity or water bill', 'meter': 'Meter reading', 'photo': 'Site photo', 'document': 'Document'};
  String kind = 'bill';
  String? office;
  String? photo;
  Suggested? suggested;
  String? text;
  bool reading = false;
  bool busy = false;

  Future<void> read() async {
    setState(() => reading = true);
    try {
      final t = await CloudScope.of(context).reader.read(photo!);
      setState(() {
        text = t;
        suggested = suggestFields(t);
      });
    } catch (_) {
      if (mounted) say(context, 'Could not read this photo. It can still be uploaded; values are entered on the web.');
    } finally {
      if (mounted) setState(() => reading = false);
    }
  }

  Future<void> save() async {
    final s = CloudScope.of(context).state;
    if (photo == null) return;
    if (office == null) return say(context, 'Choose the office this belongs to.');
    setState(() => busy = true);
    try {
      final name = s.offices.where((o) => o.id == office).map((o) => o.name).firstOrNull ?? '';
      await s.enqueue(await prepareEvidence(sourcePath: photo!, pendingDir: s.pendingDir, orgId: s.membership!.orgId, kind: kind, unitId: office, label: '${kinds[kind]} · $name',
          ocr: suggested == null ? const {} : {'engine': 'ml-kit-latin-on-device', 'text': (text ?? '').length > 4000 ? text!.substring(0, 4000) : text, 'suggested': suggested!.toJson()}));
      final msg = await s.sync();
      if (!mounted) return;
      setState(() {
        photo = null;
        suggested = null;
        text = null;
      });
      say(context, s.unsent == 0 ? 'Uploaded. Someone with confirm rights checks the values on the web; a verifier then signs it off.' : 'Saved on this phone. $msg');
    } on ApiException catch (e) {
      if (mounted) say(context, e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = CloudScope.of(context).state;
    final g = suggested;
    return ListView(padding: const EdgeInsets.all(16), children: [
      Wrap(spacing: 8, runSpacing: 8, children: [for (final e in kinds.entries) ChoiceChip(label: Text(e.value), selected: kind == e.key, onSelected: (_) => setState(() => kind = e.key))]),
      const SizedBox(height: 12),
      DropdownButtonFormField<String>(value: office, isExpanded: true, decoration: const InputDecoration(labelText: 'Office'),
          items: [for (final o in s.offices) DropdownMenuItem(value: o.id, child: Text('${o.name} · ${o.code}', overflow: TextOverflow.ellipsis))], onChanged: (v) => setState(() => office = v)),
      const SizedBox(height: 12),
      const Text('Lay the page flat in good light with the whole page in frame. Do not photograph customer details.'),
      const SizedBox(height: 8),
      PhotoField(path: photo, onChanged: (p) => setState(() {
            photo = p;
            suggested = null;
            text = null;
          })),
      if (photo != null && g == null && kind != 'photo')
        Padding(padding: const EdgeInsets.only(top: 8), child: OutlinedButton.icon(onPressed: reading ? null : read, icon: const Icon(Icons.document_scanner_outlined), label: Text(reading ? 'Reading on this phone…' : 'Read text (optional)'))),
      if (g != null)
        Card(child: Padding(
          padding: const EdgeInsets.all(12),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text('Suggested values, sent as unconfirmed', style: TextStyle(fontWeight: FontWeight.w600)),
            if (g.isEmpty) const Text('Nothing recognisable; values will be entered on the web.'),
            if (g.value != null) Text('${g.resource == 'water_kl' ? 'Water' : 'Electricity'}: ${_fmt(g.value!)} ${g.resource == 'water_kl' ? 'kL' : 'kWh'}'),
            if (g.costInr != null) Text('Amount: ₹${_fmt(g.costInr!)}'),
            if (g.periodStart != null) Text('Period: ${g.periodStart} to ${g.periodEnd ?? '?'}'),
            if (g.meter != null) Text('Meter: ${g.meter}'),
          ]),
        )),
      const SizedBox(height: 16),
      FilledButton.icon(onPressed: photo == null || busy ? null : save, icon: const Icon(Icons.cloud_upload_outlined), label: const Text('Save evidence')),
    ]);
  }
}

// ---------------------------------------------------------------------------
// Sync
// ---------------------------------------------------------------------------

class SyncTab extends StatefulWidget {
  const SyncTab({super.key});
  @override
  State<SyncTab> createState() => _SyncTabState();
}

class _SyncTabState extends State<SyncTab> {
  @override
  Widget build(BuildContext context) {
    final s = CloudScope.of(context).state;
    final sc = s.scope;
    if (sc == null) return const SizedBox.shrink();
    return FutureBuilder<(List<QueueItem>, int)>(
      future: (() async => ((await s.queue.all(sc)).where((i) => cloudTables.contains(i.kind)).toList(), await s.queue.heldForOthers(sc)))(),
      builder: (context, snap) {
        final items = snap.data?.$1 ?? const <QueueItem>[];
        final held = snap.data?.$2 ?? 0;
        return ListView(padding: const EdgeInsets.all(16), children: [
          Text(s.online ? 'Items send automatically. Sending twice never creates duplicates.' : 'Offline. Everything below is kept on this phone.'),
          const SizedBox(height: 12),
          Wrap(spacing: 8, runSpacing: 8, children: [
            FilledButton.icon(onPressed: () async {
              final m = await s.sync();
              if (!context.mounted) return;
              say(context, m);
              setState(() {});
            }, icon: const Icon(Icons.sync), label: const Text('Send now')),
            TextButton(onPressed: () async {
              await s.queue.clearSynced(sc);
              setState(() {});
            }, child: const Text('Clear sent')),
          ]),
          if (held > 0) Padding(padding: const EdgeInsets.only(top: 12), child: Text('$held item(s) saved by another account or workspace are kept on this phone and sent only when that account signs in.')),
          const SizedBox(height: 12),
          if (items.isEmpty) const _Empty(Icons.inbox_outlined, 'Nothing saved on this phone', 'Reports made offline appear here until they are sent.'),
          for (final i in items.reversed)
            Card(child: ListTile(
              leading: Icon(i.status == 'synced' ? Icons.cloud_done_outlined : i.status == 'pending' || i.status == 'syncing' ? Icons.schedule : Icons.error_outline),
              title: Text(i.label),
              subtitle: Text('${_statusText[i.status] ?? i.status}${i.error != null && i.status != 'synced' ? ' · ${i.error}' : ''}'),
            )),
        ]);
      },
    );
  }
}

const _statusText = {'pending': 'Waiting', 'syncing': 'Sending', 'synced': 'Sent', 'error': 'Not accepted', 'conflict': 'Already recorded', 'blocked': 'Held'};

class _Banner extends StatelessWidget {
  const _Banner(this.icon, this.text);
  final IconData icon;
  final String text;
  @override
  Widget build(BuildContext context) => Card(color: Theme.of(context).colorScheme.surfaceContainerHighest, child: ListTile(leading: Icon(icon), title: Text(text)));
}

class _Empty extends StatelessWidget {
  const _Empty(this.icon, this.title, this.body);
  final IconData icon;
  final String title;
  final String body;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 32),
        child: Column(children: [Icon(icon, size: 40), const SizedBox(height: 8), Text(title, style: Theme.of(context).textTheme.titleMedium, textAlign: TextAlign.center), Text(body, textAlign: TextAlign.center)]),
      );
}
