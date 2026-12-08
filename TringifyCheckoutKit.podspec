Pod::Spec.new do |s|
  s.name          = "TringifyCheckoutKit"
  s.version       = "0.1.0"
  s.summary       = "Hosted Tringify checkout in a native iOS sheet."
  s.license       = "MIT"
  s.homepage      = "https://github.com/tringify/mobile-sdk"
  s.authors       = "Tringify"
  s.platforms     = { :ios => "15.0" }
  s.source        = { :git => "https://github.com/tringify/mobile-sdk.git" }
  s.source_files  = "ios/Sources/TringifyCheckoutKit/**/*.swift"
  s.frameworks    = "UIKit", "WebKit", "SafariServices", "SwiftUI"
  s.swift_version = "5.9"
end
