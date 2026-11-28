// The page Kizuna fetches Cloudflare-protected sites through on iOS (the WKWebView counterpart
// of the desktop app's hidden WebView2 window). The site talks to a real WebKit page with its
// own cookies; when Cloudflare wants a human check, the page is shown as a sheet and the user
// completes it themselves. Nothing here clicks, solves or hides a check.
//
// The page uses the default website data store, so a pass earned here also covers the main UI
// (covers from that site load there too), as on desktop.

import SwiftRs
import Tauri
import UIKit
import WebKit

class UrlArgs: Decodable {
  let url: String
}

class JsArgs: Decodable {
  let js: String
}

class CookieArgs: Decodable {
  let url: String
  let name: String
}

/// The sheet's content: hosts the page, reports when the user closes it.
class SheetController: UIViewController, UIAdaptivePresentationControllerDelegate {
  var onUserClose: (() -> Void)?

  @objc func closeTapped() {
    dismiss(animated: true) { [weak self] in self?.onUserClose?() }
  }

  // Swipe-down dismissal.
  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    onUserClose?()
  }
}

class BrowserPlugin: Plugin {
  private var page: WKWebView?
  private var sheet: UINavigationController?
  private var closedByUser = false

  private func keyWindow() -> UIWindow? {
    let windows = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap { $0.windows }
    return windows.first { $0.isKeyWindow } ?? windows.first
  }

  private func topController() -> UIViewController? {
    var top = keyWindow()?.rootViewController
    while let presented = top?.presentedViewController { top = presented }
    return top
  }

  /// Keeps the page in the window (so it keeps loading and running scripts) but behind the app.
  private func park(_ p: WKWebView) {
    guard let w = keyWindow() else { return }
    p.removeFromSuperview()
    p.isUserInteractionEnabled = false
    p.frame = w.bounds
    p.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    w.insertSubview(p, at: 0)
  }

  private func ensurePage() -> WKWebView {
    if let p = page { return p }
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .default()
    let p = WKWebView(frame: keyWindow()?.bounds ?? UIScreen.main.bounds, configuration: config)
    page = p
    park(p)
    return p
  }

  private func userClosed() {
    closedByUser = true
    sheet = nil
    if let p = page { park(p) }
  }

  @objc public func navigate(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(UrlArgs.self)
    guard let url = URL(string: args.url) else {
      invoke.reject("bad url \(args.url)")
      return
    }
    DispatchQueue.main.async { [self] in
      ensurePage().load(URLRequest(url: url))
      invoke.resolve()
    }
  }

  @objc public func eval(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(JsArgs.self)
    DispatchQueue.main.async { [self] in
      ensurePage().evaluateJavaScript(args.js) { result, error in
        if let error = error {
          invoke.reject(error.localizedDescription)
        } else if let text = result as? String {
          invoke.resolve(["result": text])
        } else {
          invoke.resolve([String: Any]())
        }
      }
    }
  }

  @objc public func show(_ invoke: Invoke) {
    DispatchQueue.main.async { [self] in
      if sheet != nil {
        invoke.resolve()
        return
      }
      let p = ensurePage()
      closedByUser = false

      let content = SheetController()
      content.title = "Verify you're human"
      content.navigationItem.rightBarButtonItem = UIBarButtonItem(
        barButtonSystemItem: .close, target: content, action: #selector(SheetController.closeTapped))
      content.onUserClose = { [weak self] in self?.userClosed() }

      p.removeFromSuperview()
      p.isUserInteractionEnabled = true
      p.frame = content.view.bounds
      p.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      content.view.addSubview(p)

      let nav = UINavigationController(rootViewController: content)
      nav.presentationController?.delegate = content
      sheet = nav
      topController()?.present(nav, animated: true)
      invoke.resolve()
    }
  }

  @objc public func hide(_ invoke: Invoke) {
    DispatchQueue.main.async { [self] in
      guard let s = sheet else {
        invoke.resolve()
        return
      }
      sheet = nil
      s.dismiss(animated: true) { [weak self] in
        if let p = self?.page { self?.park(p) }
      }
      invoke.resolve()
    }
  }

  @objc public func status(_ invoke: Invoke) {
    DispatchQueue.main.async { [self] in
      invoke.resolve(["open": sheet != nil, "closedByUser": closedByUser])
    }
  }

  @objc public func cookie(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(CookieArgs.self)
    let host = URL(string: args.url)?.host ?? ""
    DispatchQueue.main.async {
      WKWebsiteDataStore.default().httpCookieStore.getAllCookies { cookies in
        let match = cookies.first { c in
          let domain = c.domain.hasPrefix(".") ? String(c.domain.dropFirst()) : c.domain
          return c.name == args.name && (host == domain || host.hasSuffix("." + domain))
        }
        if let m = match {
          invoke.resolve(["value": m.value])
        } else {
          invoke.resolve([String: Any]())
        }
      }
    }
  }
}

@_cdecl("init_plugin_kizuna_browser")
public func initPlugin() -> Plugin {
  return BrowserPlugin()
}
