# Keep @JavascriptInterface methods on the native bridge
-keepclassmembers class place.mize.app.bridge.MizeAndroidBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes *Annotation*

# Keep ML Kit GenAI Prompt API classes referenced dynamically or via reflection
-keep class com.google.mlkit.genai.** { *; }
-dontwarn com.google.mlkit.genai.**
