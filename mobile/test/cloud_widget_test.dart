import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:post4planet_field/cloud/cloud_api.dart';
import 'package:post4planet_field/cloud/cloud_app.dart';
import 'package:post4planet_field/cloud/cloud_screens.dart';
import 'package:post4planet_field/cloud/ocr_device.dart';
import 'package:post4planet_field/queue.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

import 'fake_supabase.dart';

class FakeReader implements TextReader {
  FakeReader(this.text);
  final String text;
  int calls = 0;
  @override
  Future<String> read(String imagePath) async {
    calls++;
    return text;
  }
}

const receipt = 'FUEL STATION (FICTIONAL)\nDate: 27-12-2026\nVolume: 32.50\nOdometer: 48,210\nTotal amount: 3,055.00';

class Harness {
  Harness(this.fake, this.queue, this.reader, this.photo, this.pending);
  final FakeSupabase fake;
  final OfflineQueue queue;
  final FakeReader reader;
  final String photo;
  final String pending;
}

/// Database and file work runs on real threads; let it finish between frames.
Future<void> settle(WidgetTester t, [int rounds = 12]) async {
  for (var i = 0; i < rounds; i++) {
    await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 25)));
    await t.pump(const Duration(milliseconds: 50));
  }
}

Future<Harness> boot(WidgetTester t, {Map<String, Object> prefs = const {'cloud_url': projectUrl, 'cloud_key': publishableKey}}) async {
  t.view.physicalSize = const Size(1080, 2400);
  t.view.devicePixelRatio = 3;
  addTearDown(t.view.reset);
  SharedPreferences.setMockInitialValues(prefs);
  final h = (await t.runAsync(() async {
    final dir = await Directory.systemTemp.createTemp('w');
    final q = await OfflineQueue.open(path: '${dir.path}/q.db', factory: databaseFactoryFfi);
    final img = File('${dir.path}/receipt.jpg')..writeAsBytesSync([0xff, 0xd8, 0xff, 0xe0, 7, 7]);
    return Harness(FakeSupabase(), q, FakeReader(receipt), img.path, '${dir.path}/pending');
  }))!;
  await t.pumpWidget(CloudRoot(
    queue: h.queue, pendingDir: h.pending, onServerEdition: () {}, reader: h.reader, pick: (_) async => h.photo, watchConnectivity: false,
    apiFactory: (u, k) => CloudApi(url: u, key: k, client: h.fake.client(), store: MemorySessionStore()),
  ));
  await settle(t);
  return h;
}

Future<void> signIn(WidgetTester t, String email) async {
  await t.enterText(find.widgetWithText(TextField, 'Email'), email);
  await t.enterText(find.widgetWithText(TextField, 'Password'), 'pw');
  await t.ensureVisible(find.widgetWithText(FilledButton, 'Sign in'));
  await t.pump();
  await t.tap(find.widgetWithText(FilledButton, 'Sign in'));
  await settle(t, 20);
}

Future<void> tapText(WidgetTester t, String text) async {
  final f = find.text(text);
  // Lists build lazily: scroll the visible list until the target exists.
  for (var i = 0; i < 20 && f.evaluate().isEmpty; i++) {
    await t.drag(find.byType(Scrollable).last, const Offset(0, -300));
    await t.pump();
  }
  // A snackbar from the previous step can cover buttons near the bottom.
  ScaffoldMessenger.maybeOf(t.element(f.first))?.removeCurrentSnackBar();
  await t.pump();
  await t.ensureVisible(f.first);
  await t.tap(f.first);
  await settle(t, 40);
}

void main() {
  sqfliteFfiInit();

  testWidgets('a postmaster sees only their office and sends a weekly report with missing values kept missing', (t) async {
    final h = await boot(t);
    await signIn(t, 'ramesh@example.test');
    expect(find.text('Kesar Branch Office (Branch office)'), findsOneWidget, reason: 'jurisdiction shown in the header');
    expect(find.text('Kesar Branch Office · R1'), findsOneWidget);
    expect(find.text('Riverside Head Office · U1'), findsNothing);
    expect(find.text('Fictional demo workspace. Not India Post data.'), findsOneWidget);
    for (final tab in ['Offices', 'Fleet', 'Capture', 'Sync']) {
      expect(find.widgetWithText(NavigationDestination, tab), findsOneWidget);
    }
    await tapText(t, 'Kesar Branch Office · R1');
    await tapText(t, 'Weekly service report');
    await t.enterText(find.widgetWithText(TextField, 'Hours the counter was open'), '40');
    await tapText(t, 'Send report');
    final rows = h.fake.rows['service_reports']!;
    expect(rows, hasLength(1));
    expect(rows.single['unit_id'], 'r1');
    expect(rows.single['available_hours'], 40);
    expect(rows.single.containsKey('on_time_pct'), isTrue);
    expect(rows.single['on_time_pct'], isNull, reason: 'not measured is stored as missing, never as zero');
  });

  testWidgets('offline, a disruption with a photo stays on the phone and is sent later in the right order', (t) async {
    final h = await boot(t);
    await signIn(t, 'ramesh@example.test');
    h.fake.offline = true;
    await tapText(t, 'Kesar Branch Office · R1');
    await tapText(t, 'Report a disruption');
    await t.enterText(find.widgetWithText(TextField, 'What happened, and what still works?'), 'Power cut since 9; counter on battery');
    await tapText(t, 'Take photo');
    expect(find.text('Photo attached'), findsOneWidget);
    await tapText(t, 'Report disruption');
    expect(h.fake.rows['disruptions'], isEmpty);
    await t.pageBack();
    await settle(t);
    await tapText(t, 'Sync');
    expect(find.textContaining('Power cut · Kesar Branch Office'), findsOneWidget);
    expect(find.textContaining('Photo · Kesar Branch Office'), findsOneWidget);
    h.fake.offline = false;
    await tapText(t, 'Send now');
    expect(h.fake.inserts.map((i) => i.split(':').first), ['evidence', 'disruptions']);
    expect(h.fake.rows['disruptions']!.single['photo_id'], h.fake.rows['evidence']!.single['id']);
  });

  testWidgets('a verifier gets no field-entry tabs or buttons; the database would refuse them anyway', (t) async {
    await boot(t);
    await signIn(t, 'lata@example.test');
    expect(find.text('North Region (Region)'), findsOneWidget);
    expect(find.widgetWithText(NavigationDestination, 'Fleet'), findsNothing);
    expect(find.widgetWithText(NavigationDestination, 'Capture'), findsNothing);
    expect(find.text('Hillcrest Sub Office · HC1'), findsOneWidget);
    await tapText(t, 'Hillcrest Sub Office · HC1');
    expect(find.text('Weekly service report'), findsNothing);
    expect(find.textContaining('Your role reviews and verifies'), findsOneWidget);
  });

  testWidgets('a secret key is refused before anything is sent', (t) async {
    final h = await boot(t, prefs: const {});
    await t.enterText(find.widgetWithText(TextField, 'Project address'), projectUrl);
    await t.enterText(find.widgetWithText(TextField, 'Publishable key'), 'sb_secret_do_not_ship');
    await signIn(t, 'ramesh@example.test');
    expect(find.textContaining('That is a secret key'), findsOneWidget);
    expect(h.fake.requests, 0);
  });

  testWidgets('fuel fill: receipt read on the phone, copied only on request, and confirmed by the person', (t) async {
    final h = await boot(t);
    await signIn(t, 'farah@example.test');
    await tapText(t, 'Fleet');
    expect(find.text('RV-E1'), findsOneWidget);
    expect(find.text('Electric'), findsOneWidget);
    expect(find.text('HC-01'), findsNothing, reason: 'another division');
    await tapText(t, 'RV-01');
    await tapText(t, 'Take receipt');
    await tapText(t, 'Read receipt');
    expect(h.reader.calls, 1);
    expect(find.text('Litres: 32.5'), findsOneWidget);
    expect(find.widgetWithText(TextField, '32.5'), findsNothing, reason: 'nothing is filled in until the person asks');
    await tapText(t, 'Copy into the form');
    expect(find.widgetWithText(TextField, '32.5'), findsOneWidget);
    await tapText(t, 'Save fuel fill');
    expect(find.text('Tick that you checked the numbers against the receipt.'), findsOneWidget);
    expect(h.fake.rows['fuel_logs'], isEmpty);
    await tapText(t, 'I checked these numbers against the receipt');
    await tapText(t, 'Save fuel fill');
    final fill = h.fake.rows['fuel_logs']!.single;
    expect(fill['litres'], 32.5);
    expect(fill['odometer_km'], 48210);
    expect(fill['cost_inr'], 3055);
    expect(fill['filled_on'], '2026-12-27');
    final ev = h.fake.rows['evidence']!.single;
    expect(fill['evidence_id'], ev['id']);
    expect(ev['kind'], 'fuel_receipt');
    expect((ev['ocr'] as Map)['engine'], 'ml-kit-latin-on-device');
    expect(ev['status'], 'uploaded', reason: 'confirmation and verification happen later, by other people');
  });

  testWidgets('without an account, the on-phone demo opens and a report syncs to it, never to a real workspace', (t) async {
    final h = await boot(t, prefs: const {});
    expect(find.text('Try the fictional demo'), findsOneWidget);
    await tapText(t, 'Ramesh · Postmaster');
    expect(find.text('Fictional demo workspace. Not India Post data.'), findsOneWidget);
    expect(find.text('Kesar Branch Office · R1'), findsOneWidget);
    await tapText(t, 'Kesar Branch Office · R1');
    await tapText(t, 'Weekly service report');
    await t.enterText(find.widgetWithText(TextField, 'Hours the counter was open'), '38');
    await tapText(t, 'Send report');
    final unsent = await t.runAsync(() => h.queue.unsent(const QueueScope(user: 'u-ramesh', org: org, server: demoUrl)));
    expect(unsent, isEmpty, reason: 'sent to the demo workspace on the phone');
    expect(h.fake.requests, 0, reason: 'the demo never uses the configured workspace client');
    final prefs = await SharedPreferences.getInstance();
    expect(prefs.getString('cloud_url'), isNull, reason: 'the demo is not remembered as a workspace');
  });

  testWidgets('a refused camera permission is explained, not silent', (t) async {
    String? got = 'unchanged';
    await t.pumpWidget(MaterialApp(home: Scaffold(body: Builder(builder: (context) => TextButton(
        onPressed: () async => got = await pickExplained(context, (_) async => throw PlatformException(code: 'camera_access_denied'), true),
        child: const Text('go'))))));
    await t.tap(find.text('go'));
    await t.pump();
    await t.pump(const Duration(milliseconds: 300));
    expect(got, isNull);
    expect(find.textContaining('Camera access is off for Postal Field'), findsOneWidget);
  });
}

