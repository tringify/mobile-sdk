#if canImport(SwiftUI) && canImport(UIKit) && canImport(WebKit)
import SwiftUI
import UIKit

public extension View {
    /// Presents hosted checkout in a native sheet while `isPresented` is true.
    /// `isPresented` goes back to false when the sheet closes.
    ///
    ///     .tringifyCheckoutSheet(isPresented: $showCheckout, checkoutURL: checkoutURL) { event in
    ///         if case .completed(let order) = event { lastOrder = order }
    ///     }
    func tringifyCheckoutSheet(isPresented: Binding<Bool>,
                               checkoutURL: URL?,
                               configuration: TringifyCheckoutConfiguration = TringifyCheckoutConfiguration(),
                               onEvent: @escaping (TringifyCheckoutEvent) -> Void = { _ in }) -> some View {
        background(
            CheckoutSheetPresenter(isPresented: isPresented, checkoutURL: checkoutURL,
                                   configuration: configuration, onEvent: onEvent)
                .frame(width: 0, height: 0)
                .accessibilityHidden(true)
        )
    }
}

private struct CheckoutSheetPresenter: UIViewControllerRepresentable {
    @Binding var isPresented: Bool
    let checkoutURL: URL?
    let configuration: TringifyCheckoutConfiguration
    let onEvent: (TringifyCheckoutEvent) -> Void

    @MainActor
    final class Coordinator {
        var parent: CheckoutSheetPresenter
        var sheet: TringifyCheckoutSheet?

        init(parent: CheckoutSheetPresenter) {
            self.parent = parent
        }
    }

    func makeCoordinator() -> Coordinator {
        Coordinator(parent: self)
    }

    func makeUIViewController(context: Context) -> UIViewController {
        let controller = UIViewController()
        controller.view.isUserInteractionEnabled = false
        return controller
    }

    func updateUIViewController(_ controller: UIViewController, context: Context) {
        let coordinator = context.coordinator
        coordinator.parent = self
        if isPresented, coordinator.sheet == nil, let checkoutURL {
            let sheet = TringifyCheckoutSheet(checkoutURL: checkoutURL, configuration: configuration)
            sheet.onEvent = { [weak coordinator] event in coordinator?.parent.onEvent(event) }
            sheet.didFinish = { [weak coordinator] in
                coordinator?.sheet = nil
                if coordinator?.parent.isPresented == true { coordinator?.parent.isPresented = false }
            }
            coordinator.sheet = sheet
            // Present after SwiftUI finishes this update.
            Task { @MainActor in
                guard coordinator.sheet === sheet else { return }
                sheet.present(from: controller)
            }
        } else if !isPresented, let sheet = coordinator.sheet {
            coordinator.sheet = nil
            sheet.dismiss()
        }
    }
}
#endif
