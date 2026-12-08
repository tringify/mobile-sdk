# The surface host calls this method from JavaScript.
-keepclassmembers class com.tringify.mobile.SurfaceBridge {
    @android.webkit.JavascriptInterface <methods>;
}
