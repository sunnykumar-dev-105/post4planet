import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import 'api.dart';
import 'main.dart';
import 'queue.dart';

void toast(BuildContext c, String msg) => ScaffoldMessenger.of(c).showSnackBar(SnackBar(content: Text(msg), behavior: SnackBarBehavior.floating));

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});
  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final email = TextEditingController();
  final password = TextEditingController();
  final server = TextEditingController();
  bool busy = false;
  String? error;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    server.text = AppScope.of(context).api.baseUrl;
  }

  Future<void> _run(Future<dynamic> Function(Api api) call) async {
    final s = AppScope.of(context);
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await s.api.save(newBase: server.text.trim());
      await s.signedIn(await call(s.api) as Map<String, dynamic>);
    } on ApiException catch (e) {
      setState(() => error = e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.all(24), children: [
          const SizedBox(height: 24),
          Icon(Icons.markunread_mailbox_outlined, size: 48, color: Theme.of(context).colorScheme.secondary),
          const SizedBox(height: 12),
          Text('Postal Field', style: Theme.of(context).textTheme.headlineMedium),
          const Text('Server edition: monthly readings, fuel logs, bills, inspections and field issues from a self-hosted Post4Planet server, even without a signal.'),
          const SizedBox(height: 24),
          if (AppScope.of(context).sessionExpired) const Card(child: ListTile(leading: Icon(Icons.lock_clock), title: Text('Your session expired. Sign in again; items saved on this phone are kept and sent only for your account.'))),
          TextField(controller: email, keyboardType: TextInputType.emailAddress, decoration: const InputDecoration(labelText: 'Email')),
          const SizedBox(height: 12),
          TextField(controller: password, obscureText: true, decoration: const InputDecoration(labelText: 'Password')),
          const SizedBox(height: 12),
          ExpansionTile(title: const Text('Server'), children: [TextField(controller: server, decoration: const InputDecoration(labelText: 'Server address'))]),
          if (error != null) Padding(padding: const EdgeInsets.only(top: 8), child: Text(error!, style: TextStyle(color: Theme.of(context).colorScheme.error))),
          const SizedBox(height: 16),
          FilledButton(onPressed: busy ? null : () => _run((api) => api.post('/auth/login/', {'email': email.text.trim(), 'password': password.text, 'mode': 'token', 'device': 'android'})), child: Text(busy ? 'Signing in…' : 'Sign in')),
          const SizedBox(height: 28),
          const Text('Try the fictional sample network as:'),
          const SizedBox(height: 8),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final r in const [['field_staff', 'Field staff'], ['office_manager', 'Office manager'], ['maintenance', 'Maintenance'], ['divisional_officer', 'Divisional officer']])
              OutlinedButton(onPressed: busy ? null : () => _run((api) => api.post('/auth/demo/', {'role': r[0], 'mode': 'token'})), child: Text(r[1])),
          ]),
          if (AppScope.of(context).onCloudEdition != null) ...[
            const SizedBox(height: 24),
            TextButton(onPressed: AppScope.of(context).onCloudEdition, child: const Text('Use a cloud workspace instead')),
          ],
        ]),
      ),
    );
  }
}

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});
  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  int tab = 0;

  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    final tabs = <(String, IconData, Widget)>[
      ('Home', Icons.home_outlined, const TodayTab()),
      ('Report', Icons.build_outlined, const ReportIssueScreen()),
      if (s.can('fleet.log')) ('Fuel', Icons.local_gas_station_outlined, const FuelLogScreen()),
      if (s.can('care.resolve')) ('Work', Icons.assignment_outlined, const WorkOrdersTab()),
      if (s.can('evidence.submit')) ('Capture', Icons.document_scanner_outlined, const CaptureScreen()),
      ('Sync', Icons.sync, const QueueTab()),
    ];
    final i = tab.clamp(0, tabs.length - 1);
    return Scaffold(
      appBar: AppBar(
        title: Text(tabs[i].$1),
        actions: [
          if (!s.online) const Padding(padding: EdgeInsets.only(right: 8), child: Chip(avatar: Icon(Icons.cloud_off, size: 16), label: Text('Offline'))),
          if (s.unsent > 0) Badge(label: Text('${s.unsent}'), child: IconButton(tooltip: 'Items waiting to sync', icon: const Icon(Icons.sync), onPressed: () => setState(() => tab = tabs.length - 1))),
          if (s.can('assets.view')) IconButton(tooltip: 'Scan asset QR code', icon: const Icon(Icons.qr_code_scanner), onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const ScanScreen()))),
          PopupMenuButton<String>(onSelected: (_) => s.signOut(), itemBuilder: (_) => const [PopupMenuItem(value: 'out', child: Text('Sign out'))]),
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

class TodayTab extends StatefulWidget {
  const TodayTab({super.key});
  @override
  State<TodayTab> createState() => _TodayTabState();
}

class _TodayTabState extends State<TodayTab> {
  Future<dynamic>? data;
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    data ??= AppScope.of(context).api.get('/command-centre/');
  }

  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    return RefreshIndicator(
      onRefresh: () async => setState(() => data = s.api.get('/command-centre/')),
      child: FutureBuilder(
        future: data,
        builder: (c, snap) {
          if (snap.hasError) return ListView(children: [ErrorCard(snap.error.toString())]);
          if (!snap.hasData) return const Center(child: CircularProgressIndicator());
          final d = snap.data as Map;
          final actions = d['actions'] as List;
          final reports = d['my_reports'] as List;
          return ListView(padding: const EdgeInsets.all(16), children: [
            Text('Hello, ${(s.me!['display_name'] as String).split(' ').first}', style: Theme.of(context).textTheme.headlineSmall),
            if (d['is_demo'] == true) const Text('Sample workspace · fictional data · not India Post'),
            if (d['cards']['monthly'] != null && (d['cards']['monthly']['total'] as int) > 0) MonthlyCard(m: d['cards']['monthly'] as Map),
            const SizedBox(height: 16),
            if (actions.isEmpty) const Card(child: ListTile(leading: Icon(Icons.check_circle_outline), title: Text('Nothing needs you right now'))),
            for (final a in actions.take(6)) Card(child: ListTile(leading: Icon(a['urgency'] == 3 ? Icons.priority_high : Icons.schedule), title: Text(a['title']), subtitle: Text(a['why']))),
            if (reports.isNotEmpty) ...[
              const SizedBox(height: 16),
              Text('My reports', style: Theme.of(context).textTheme.titleMedium),
              for (final r in reports) Card(child: ListTile(title: Text(r['title']), subtitle: Text('${r['reference']} · ${r['status']}'))),
            ],
          ]);
        },
      ),
    );
  }
}

/// Photo-based problem report. Saved locally first if the phone is offline.
class ReportIssueScreen extends StatefulWidget {
  const ReportIssueScreen({super.key});
  @override
  State<ReportIssueScreen> createState() => _ReportIssueScreenState();
}

class _ReportIssueScreenState extends State<ReportIssueScreen> {
  static const cats = {'power_outage': 'Power outage', 'connectivity': 'Connectivity', 'vehicle': 'Vehicle', 'counter_service': 'Counter service', 'water_leak': 'Water leak', 'energy_waste': 'Energy waste', 'accessibility': 'Access barrier', 'unsafe': 'Unsafe'};
  String category = 'power_outage';
  int? site;
  final title = TextEditingController();
  final details = TextEditingController();
  XFile? photo;
  List<dynamic> sites = [];
  bool busy = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (sites.isEmpty) {
      final s = AppScope.of(context);
      s.cachedSites().then((cached) {
        if (mounted && sites.isEmpty && cached.isNotEmpty) setState(() => sites = cached);
        return s.refreshSites();
      }).then((fresh) {
        if (mounted && fresh.isNotEmpty) setState(() => sites = fresh);
      });
    }
  }

  Future<void> submit() async {
    final s = AppScope.of(context);
    if (site == null || title.text.trim().isEmpty) return toast(context, 'Choose the office and add a short title.');
    setState(() => busy = true);
    final photoId = OfflineQueue.newId();
    final payload = {'category': category, 'site': site, 'title': title.text.trim(), 'description': details.text.trim(), 'evidence_refs': photo != null ? [photoId] : []};
    if (photo != null) {
      await s.enqueue(QueueItem(clientUuid: photoId, kind: 'evidence', label: 'Photo: ${title.text}', payload: const {}, filePath: photo!.path, fileFields: {'kind': 'issue_photo', 'site': '$site'}));
    }
    await s.enqueue(QueueItem(clientUuid: OfflineQueue.newId(), kind: 'issue', label: 'Issue: ${title.text}', payload: payload));
    final msg = await s.sync();
    if (!mounted) return;
    setState(() {
      busy = false;
      title.clear();
      details.clear();
      photo = null;
    });
    toast(context, s.unsent == 0 ? 'Reported. You will get updates as it is fixed.' : 'Saved on this phone. $msg');
  }

  @override
  Widget build(BuildContext context) {
    return ListView(padding: const EdgeInsets.all(16), children: [
      Wrap(spacing: 8, runSpacing: 8, children: [for (final e in cats.entries) ChoiceChip(label: Text(e.value), selected: category == e.key, onSelected: (_) => setState(() => category = e.key))]),
      if (category == 'unsafe') const Padding(padding: EdgeInsets.only(top: 12), child: Text('If someone is in danger, contact emergency services first.')),
      const SizedBox(height: 16),
      DropdownButtonFormField<int>(value: site, isExpanded: true, decoration: const InputDecoration(labelText: 'Office'), items: [for (final s in sites) DropdownMenuItem(value: s['id'] as int, child: Text('${'· ' * (s['depth'] as int)}${s['name']}'))], onChanged: (v) => setState(() => site = v)),
      const SizedBox(height: 12),
      TextField(controller: title, decoration: const InputDecoration(labelText: 'Short title')),
      const SizedBox(height: 12),
      TextField(controller: details, maxLines: 3, decoration: const InputDecoration(labelText: 'Details (optional)')),
      const SizedBox(height: 12),
      PhotoPicker(photo: photo, onChanged: (p) => setState(() => photo = p)),
      const SizedBox(height: 16),
      FilledButton.icon(onPressed: busy ? null : submit, icon: const Icon(Icons.send), label: const Text('Send report')),
    ]);
  }
}

class PhotoPicker extends StatelessWidget {
  const PhotoPicker({super.key, required this.photo, required this.onChanged});
  final XFile? photo;
  final ValueChanged<XFile?> onChanged;
  @override
  Widget build(BuildContext context) {
    if (photo != null) {
      return ListTile(leading: const Icon(Icons.image), title: Text(photo!.name), trailing: IconButton(icon: const Icon(Icons.close), tooltip: 'Remove photo', onPressed: () => onChanged(null)));
    }
    return Row(children: [
      Expanded(child: OutlinedButton.icon(icon: const Icon(Icons.photo_camera), label: const Text('Take photo'), onPressed: () async => onChanged(await ImagePicker().pickImage(source: ImageSource.camera, imageQuality: 85, maxWidth: 2200)))),
      const SizedBox(width: 8),
      Expanded(child: OutlinedButton.icon(icon: const Icon(Icons.photo_library), label: const Text('Gallery'), onPressed: () async => onChanged(await ImagePicker().pickImage(source: ImageSource.gallery, imageQuality: 85, maxWidth: 2200)))),
    ]);
  }
}

/// Evidence capture: bills, receipts and meter photos are read on the server with OCR; staff confirm values on the web.
class CaptureScreen extends StatefulWidget {
  const CaptureScreen({super.key});
  @override
  State<CaptureScreen> createState() => _CaptureScreenState();
}

class _CaptureScreenState extends State<CaptureScreen> {
  static const kinds = {'electricity_bill': 'Electricity bill', 'meter_photo': 'Meter reading', 'fuel_receipt': 'Fuel receipt', 'water_bill': 'Water bill', 'inspection_photo': 'Branch inspection photo', 'before_photo': 'Before photo', 'after_photo': 'After photo'};
  String kind = 'electricity_bill';
  XFile? photo;
  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    return ListView(padding: const EdgeInsets.all(16), children: [
      Wrap(spacing: 8, runSpacing: 8, children: [for (final e in kinds.entries) ChoiceChip(label: Text(e.value), selected: kind == e.key, onSelected: (_) => setState(() => kind = e.key))]),
      const SizedBox(height: 16),
      const Text('Keep the document flat and well lit, with the whole page in frame.'),
      const SizedBox(height: 12),
      PhotoPicker(photo: photo, onChanged: (p) => setState(() => photo = p)),
      const SizedBox(height: 16),
      FilledButton.icon(
        icon: const Icon(Icons.cloud_upload_outlined),
        label: const Text('Save and upload'),
        onPressed: photo == null
            ? null
            : () async {
                await s.enqueue(QueueItem(clientUuid: OfflineQueue.newId(), kind: 'evidence', label: kinds[kind]!, payload: const {}, filePath: photo!.path, fileFields: {'kind': kind}));
                final msg = await s.sync();
                if (!context.mounted) return;
                setState(() => photo = null);
                toast(context, '$msg The numbers will be read automatically; check them in the Evidence Hub.');
              },
      ),
    ]);
  }
}

/// Monthly reporting in plain words: what this office still needs to send.
class MonthlyCard extends StatelessWidget {
  const MonthlyCard({super.key, required this.m});
  final Map m;
  @override
  Widget build(BuildContext context) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('This month · ${m['done']} of ${m['total']} done', style: Theme.of(context).textTheme.titleMedium),
          Text('Please send by ${m['due_by']}'),
          for (final i in (m['items'] as List))
            ListTile(dense: true, contentPadding: EdgeInsets.zero, leading: Icon(i['done'] == true ? Icons.check_circle : Icons.radio_button_unchecked), title: Text(i['label'])),
        ]),
      ),
    );
  }
}

/// Fuel logging for office vehicles. Works offline; the receipt photo is optional.
class FuelLogScreen extends StatefulWidget {
  const FuelLogScreen({super.key});
  @override
  State<FuelLogScreen> createState() => _FuelLogScreenState();
}

class _FuelLogScreenState extends State<FuelLogScreen> {
  List<dynamic> vehicles = [];
  int? vehicle;
  final litres = TextEditingController();
  final odometer = TextEditingController();
  final amount = TextEditingController();
  DateTime day = DateTime.now();
  XFile? receipt;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (vehicles.isEmpty) {
      AppScope.of(context).api.get('/vehicles/').then((d) => setState(() => vehicles = Api.results(d).where((v) => v['fuel'] != 'electric').toList())).catchError((_) {});
    }
  }

  Future<void> save() async {
    final s = AppScope.of(context);
    final l = double.tryParse(litres.text.trim());
    if (vehicle == null || l == null || l <= 0) return toast(context, 'Choose the vehicle and enter the litres.');
    final iso = day.toIso8601String().substring(0, 10);
    String? photoId;
    if (receipt != null) {
      photoId = OfflineQueue.newId();
      await s.enqueue(QueueItem(clientUuid: photoId, kind: 'evidence', label: 'Fuel receipt $iso', payload: const {}, filePath: receipt!.path, fileFields: const {'kind': 'fuel_receipt'}));
    }
    await s.enqueue(QueueItem(clientUuid: OfflineQueue.newId(), kind: 'fuel_log', label: 'Fuel ${litres.text} L · $iso', payload: {
      'vehicle': vehicle, 'date': iso, 'litres': litres.text.trim(),
      if (odometer.text.trim().isNotEmpty) 'odometer_km': int.tryParse(odometer.text.trim()),
      if (amount.text.trim().isNotEmpty) 'cost': amount.text.trim(),
    }));
    final msg = await s.sync();
    if (!mounted) return;
    setState(() {
      litres.clear();
      odometer.clear();
      amount.clear();
      receipt = null;
    });
    toast(context, s.unsent == 0 ? 'Fuel log sent.' : 'Saved on this phone. $msg');
  }

  @override
  Widget build(BuildContext context) {
    return ListView(padding: const EdgeInsets.all(16), children: [
      const Text('Copy the numbers from the pump receipt and the odometer.'),
      const SizedBox(height: 12),
      DropdownButtonFormField<int>(value: vehicle, isExpanded: true, decoration: const InputDecoration(labelText: 'Vehicle'),
          items: [for (final v in vehicles) DropdownMenuItem(value: v['id'] as int, child: Text('${v['registration']} · ${v['office_name']}'))], onChanged: (v) => setState(() => vehicle = v)),
      const SizedBox(height: 12),
      TextField(controller: litres, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: const InputDecoration(labelText: 'Litres')),
      const SizedBox(height: 12),
      TextField(controller: odometer, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Odometer reading (km)')),
      const SizedBox(height: 12),
      TextField(controller: amount, keyboardType: const TextInputType.numberWithOptions(decimal: true), decoration: const InputDecoration(labelText: 'Amount paid (₹, optional)')),
      const SizedBox(height: 12),
      ListTile(contentPadding: EdgeInsets.zero, title: const Text('Date'), subtitle: Text(day.toIso8601String().substring(0, 10)), trailing: const Icon(Icons.edit_calendar),
          onTap: () async {
            final d = await showDatePicker(context: context, initialDate: day, firstDate: DateTime.now().subtract(const Duration(days: 90)), lastDate: DateTime.now());
            if (d != null) setState(() => day = d);
          }),
      PhotoPicker(photo: receipt, onChanged: (p) => setState(() => receipt = p)),
      const SizedBox(height: 16),
      FilledButton.icon(onPressed: save, icon: const Icon(Icons.save_outlined), label: const Text('Save fuel log')),
    ]);
  }
}

class WorkOrdersTab extends StatefulWidget {
  const WorkOrdersTab({super.key});
  @override
  State<WorkOrdersTab> createState() => _WorkOrdersTabState();
}

class _WorkOrdersTabState extends State<WorkOrdersTab> {
  Future<dynamic>? orders;
  void load() => orders = AppScope.of(context).api.get('/issues/?mine=1&open=1');
  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (orders == null) load();
  }

  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    return RefreshIndicator(
      onRefresh: () async => setState(load),
      child: FutureBuilder(
        future: orders,
        builder: (c, snap) {
          if (snap.hasError) return ListView(children: [ErrorCard(snap.error.toString())]);
          if (!snap.hasData) return const Center(child: CircularProgressIndicator());
          final items = Api.results(snap.data).where((i) => i['assignee'] == s.me!['id']).toList();
          if (items.isEmpty) return ListView(children: const [Padding(padding: EdgeInsets.all(32), child: Text('No open work orders assigned to you.'))]);
          return ListView(padding: const EdgeInsets.all(16), children: [
            for (final i in items)
              Card(child: ListTile(
                title: Text(i['title']),
                subtitle: Text('${i['reference']} · ${i['site_name']} · ${i['priority']}${i['overdue'] == true ? ' · OVERDUE' : ''}'),
                trailing: Chip(label: Text(i['status'])),
                onTap: () async {
                  await Navigator.push(context, MaterialPageRoute(builder: (_) => WorkOrderScreen(issue: i as Map)));
                  setState(load);
                },
              )),
          ]);
        },
      ),
    );
  }
}

class WorkOrderScreen extends StatefulWidget {
  const WorkOrderScreen({super.key, required this.issue});
  final Map issue;
  @override
  State<WorkOrderScreen> createState() => _WorkOrderScreenState();
}

class _WorkOrderScreenState extends State<WorkOrderScreen> {
  final note = TextEditingController();
  XFile? after;
  bool busy = false;
  Future<void> act(Future<void> Function() fn) async {
    setState(() => busy = true);
    try {
      await fn();
      if (mounted) Navigator.pop(context);
    } on ApiException catch (e) {
      if (mounted) toast(context, e.offline ? 'Resolving needs a connection so the reviewer sees your photo. Try again when online.' : e.message);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    final i = widget.issue;
    return Scaffold(
      appBar: AppBar(title: Text(i['reference'])),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Text(i['title'], style: Theme.of(context).textTheme.titleLarge),
        Text('${i['site_name']} · ${i['category']} · respond by ${i['due_at']}'),
        if ((i['description'] ?? '').toString().isNotEmpty) Padding(padding: const EdgeInsets.only(top: 8), child: Text(i['description'])),
        if ((i['interim_measure'] ?? '').toString().isNotEmpty) Card(child: ListTile(leading: const Icon(Icons.info_outline), title: Text('Interim: ${i['interim_measure']}'))),
        const SizedBox(height: 16),
        if (i['status'] == 'assigned' || i['status'] == 'reopened')
          FilledButton(onPressed: busy ? null : () => act(() async => s.api.post('/issues/${i['id']}/start/')), child: const Text('Start work')),
        if (i['status'] == 'in_progress' || i['status'] == 'assigned') ...[
          const SizedBox(height: 16),
          TextField(controller: note, maxLines: 3, decoration: const InputDecoration(labelText: 'What did you fix?')),
          const SizedBox(height: 12),
          PhotoPicker(photo: after, onChanged: (p) => setState(() => after = p)),
          const SizedBox(height: 12),
          FilledButton(
            onPressed: busy ? null : () => act(() async {
              if (note.text.trim().isEmpty || after == null) throw ApiException(400, 'Add a note and an after photo.');
              final ev = await s.api.upload('/evidence/', after!.path, {'kind': 'after_photo', 'purpose': 'care.issue', 'linked_id': '${i['id']}', 'client_uuid': OfflineQueue.newId()});
              await s.api.post('/issues/${i['id']}/resolve/', {'note': note.text.trim(), 'evidence': [ev['id']]});
            }),
            child: const Text('Submit repair for verification'),
          ),
        ],
      ]),
    );
  }
}

/// QR codes carry only an opaque tag. The server resolves it; links inside codes are never opened.
class ScanScreen extends StatefulWidget {
  const ScanScreen({super.key});
  @override
  State<ScanScreen> createState() => _ScanScreenState();
}

class _ScanScreenState extends State<ScanScreen> {
  bool handled = false;
  final manual = TextEditingController();
  Future<void> lookup(String code) async {
    if (handled) return;
    handled = true;
    try {
      final a = await AppScope.of(context).api.get('/assets/lookup/?code=${Uri.encodeQueryComponent(code)}');
      if (!mounted) return;
      await Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => AssetScreen(asset: a as Map)));
    } on ApiException catch (e) {
      handled = false;
      if (mounted) toast(context, e.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Scan asset')),
      body: Column(children: [
        Expanded(child: MobileScanner(onDetect: (cap) {
          final v = cap.barcodes.firstOrNull?.rawValue;
          if (v != null) lookup(v);
        })),
        Padding(
          padding: const EdgeInsets.all(16),
          child: Row(children: [
            Expanded(child: TextField(controller: manual, decoration: const InputDecoration(labelText: 'Or type the tag'))),
            const SizedBox(width: 8),
            FilledButton(onPressed: () => lookup(manual.text.trim()), child: const Text('Find')),
          ]),
        ),
      ]),
    );
  }
}

class AssetScreen extends StatelessWidget {
  const AssetScreen({super.key, required this.asset});
  final Map asset;
  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    final note = TextEditingController();
    return Scaffold(
      appBar: AppBar(title: Text(asset['tag'])),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Text(asset['name'], style: Theme.of(context).textTheme.titleLarge),
        Text('${asset['site_name']} · ${asset['category']} · ${asset['status']}'),
        if (asset['replacement_due'] != null) Text('Replacement due ${asset['replacement_due']}'),
        const SizedBox(height: 16),
        Text('Maintenance history', style: Theme.of(context).textTheme.titleMedium),
        for (final m in (asset['maintenance'] as List)) ListTile(dense: true, title: Text('${m['kind']} · ${m['date']}'), subtitle: Text(m['description'])),
        if (s.can('assets.manage')) ...[
          const SizedBox(height: 16),
          TextField(controller: note, decoration: const InputDecoration(labelText: 'Log maintenance done today')),
          const SizedBox(height: 8),
          FilledButton(onPressed: () async {
            if (note.text.trim().isEmpty) return;
            await s.enqueue(QueueItem(clientUuid: OfflineQueue.newId(), kind: 'maintenance', label: 'Maintenance: ${asset['name']}',
                payload: {'asset': asset['id'], 'date': DateTime.now().toIso8601String().substring(0, 10), 'kind': 'preventive', 'description': note.text.trim()}));
            final msg = await s.sync();
            if (context.mounted) toast(context, msg);
          }, child: const Text('Save')),
        ],
      ]),
    );
  }
}

class QueueTab extends StatefulWidget {
  const QueueTab({super.key});
  @override
  State<QueueTab> createState() => _QueueTabState();
}

class _QueueTabState extends State<QueueTab> {
  @override
  Widget build(BuildContext context) {
    final s = AppScope.of(context);
    final sc = s.scope;
    if (sc == null) return const Center(child: Text('Sign in to see items saved on this phone.'));
    return FutureBuilder<(List<QueueItem>, int, int)>(
      future: (() async => (await s.queue.all(sc), await s.queue.heldForOthers(sc), await s.queue.unclaimedCount()))(),
      builder: (c, snap) {
        final items = snap.data?.$1 ?? [];
        final held = snap.data?.$2 ?? 0;
        final legacy = snap.data?.$3 ?? 0;
        return ListView(padding: const EdgeInsets.all(16), children: [
          Text(s.online ? 'Items are sent automatically. Retrying never creates duplicates.' : 'You are offline. Everything below is safe on this phone.'),
          const SizedBox(height: 12),
          Row(children: [
            FilledButton.icon(onPressed: () async {
              final m = await s.sync();
              if (!context.mounted) return;
              toast(context, m);
              setState(() {});
            }, icon: const Icon(Icons.sync), label: const Text('Sync now')),
            const SizedBox(width: 8),
            TextButton(onPressed: () async {
              await s.queue.clearSynced(sc);
              setState(() {});
            }, child: const Text('Clear sent')),
          ]),
          if (held > 0) Padding(padding: const EdgeInsets.only(top: 12), child: Text('$held item(s) saved by another account or for another server are kept on this phone. They are sent only when that account signs in.')),
          if (legacy > 0)
            Card(child: ListTile(
              title: Text('$legacy item(s) from an earlier version have no owner'),
              subtitle: const Text('They are not sent unless you confirm they are yours.'),
              trailing: TextButton(onPressed: () async {
                await s.queue.claimUnowned(sc);
                await s.refreshCount();
                setState(() {});
              }, child: const Text('Mine')),
            )),
          const SizedBox(height: 12),
          if (items.isEmpty) const Text('Nothing saved on this phone for this account.'),
          for (final i in items.reversed)
            Card(child: ListTile(
              leading: Icon(i.status == 'synced' ? Icons.cloud_done_outlined : i.status == 'error' || i.status == 'conflict' || i.status == 'blocked' ? Icons.error_outline : Icons.schedule),
              title: Text(i.label),
              subtitle: Text('${i.status}${i.error != null ? ' · ${i.error}' : ''} · tries ${i.attempts}'),
            )),
        ]);
      },
    );
  }
}

class ErrorCard extends StatelessWidget {
  const ErrorCard(this.message, {super.key});
  final String message;
  @override
  Widget build(BuildContext context) => Card(child: ListTile(leading: const Icon(Icons.error_outline), title: Text(message)));
}
