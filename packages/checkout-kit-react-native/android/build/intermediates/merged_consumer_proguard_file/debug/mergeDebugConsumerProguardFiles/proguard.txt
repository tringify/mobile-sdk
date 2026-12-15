# The checkout page calls this method from JavaScript (WebViews without the message listener feature).
-keepclassmembers class com.tringify.checkoutkit.CheckoutJsBridge {
    @android.webkit.JavascriptInterface <methods>;
}
