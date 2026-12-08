// Autolinking: the Android package class (iOS uses TringifyCheckoutKitReactNative.podspec).
module.exports = {
  dependency: {
    platforms: {
      android: {
        packageImportPath: "import com.tringify.checkoutkit.reactnative.TringifyCheckoutKitPackage;",
        packageInstance: "new TringifyCheckoutKitPackage()",
      },
    },
  },
};
