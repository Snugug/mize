# Keep @JavascriptInterface methods on the native bridge
-keepclassmembers class place.mize.app.bridge.MizeAndroidBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes *Annotation*

# Keep ML Kit GenAI Prompt API classes referenced dynamically or via reflection
-keep class com.google.mlkit.genai.** { *; }
-dontwarn com.google.mlkit.genai.**

# Strip android.util.Log calls in release builds
-assumenosideeffects class android.util.Log {
    public static boolean isLoggable(java.lang.String, int);
    public static int v(...);
    public static int d(...);
    public static int i(...);
    public static int w(...);
    public static int e(...);
    public static int wtf(...);
}
