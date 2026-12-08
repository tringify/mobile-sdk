require "json"

package = JSON.parse(File.read(File.join(__dir__, "package.json")))

Pod::Spec.new do |s|
  s.name         = "TringifyCheckoutKitReactNative"
  s.version      = package["version"]
  s.summary      = package["description"]
  s.license      = package["license"]
  s.homepage     = "https://github.com/tringify/mobile-sdk"
  s.authors      = "Tringify"
  s.platforms    = { :ios => "15.0" }
  s.source       = { :git => "https://github.com/tringify/mobile-sdk.git" }
  s.source_files = "ios/**/*.{h,m,swift}"
  s.swift_version = "5.9"

  # The native sheet: add `pod 'TringifyCheckoutKit', :path => '<path to this repository>'` to the Podfile.
  s.dependency "TringifyCheckoutKit"

  if respond_to?(:install_modules_dependencies, true)
    install_modules_dependencies(s)
  else
    s.dependency "React-Core"
  end
end
