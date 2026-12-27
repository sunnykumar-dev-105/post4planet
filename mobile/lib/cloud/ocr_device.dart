import 'package:google_mlkit_text_recognition/google_mlkit_text_recognition.dart';

/// Reads printed text from a photo. On the phone this is ML Kit's on-device Latin model:
/// the image is not sent anywhere for recognition. Tests supply a fake.
abstract class TextReader {
  Future<String> read(String imagePath);
}

class DeviceTextReader implements TextReader {
  const DeviceTextReader();
  @override
  Future<String> read(String imagePath) async {
    final r = TextRecognizer(script: TextRecognitionScript.latin);
    try {
      return (await r.processImage(InputImage.fromFilePath(imagePath))).text;
    } finally {
      await r.close();
    }
  }
}
