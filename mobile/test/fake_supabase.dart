// The tests use the shipped demo workspace as their stand-in server.
import 'package:post4planet_field/cloud/demo_workspace.dart';

export 'package:post4planet_field/cloud/demo_workspace.dart';

typedef FakeSupabase = DemoWorkspace;
const projectUrl = demoUrl;
const publishableKey = demoKey;
