// Native page menus return the selection to the IPC caller. AppKit calls the target
// during menu tracking, so selection and cancellation need no global menu event.
use std::{cell::Cell, sync::atomic::Ordering};

use objc2::{define_class, msg_send, sel, DefinedClass, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{NSControlStateValueOn, NSMenu, NSMenuItem, NSView};
use objc2_foundation::{NSObject, NSPoint, NSString};
use serde::Deserialize;
use tauri::{Manager, Webview};

use crate::{after_event, is_own, page, url_of, State};

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = Cell<Option<usize>>]
    struct PageMenuTarget;

    impl PageMenuTarget {
        #[unsafe(method(reviewroomChooseItem:))]
        fn choose(&self, item: &NSMenuItem) {
            self.ivars().set(Some(item.tag() as usize));
        }
    }
);

#[derive(Deserialize)]
pub struct Row {
    label: String,
    checked: bool,
    enabled: bool,
}

#[tauri::command]
pub async fn popup_page_menu(
    webview: Webview,
    rows: Vec<Row>,
    x: f64,
    y: f64,
) -> Result<Option<usize>, String> {
    if rows.is_empty()
        || rows.len() > 4096
        || rows.iter().any(|row| row.label.len() > 4096)
        || !x.is_finite()
        || !y.is_finite()
    {
        return Err("Invalid page menu".into());
    }
    let (tx, mut rx) = tauri::async_runtime::channel(1);
    after_event(move || {
        let result = popup(&webview, rows, x, y);
        let _ = tx.try_send(result);
    });
    rx.recv()
        .await
        .ok_or_else(|| "Page menu closed".to_string())?
}

fn popup(webview: &Webview, rows: Vec<Row>, x: f64, y: f64) -> Result<Option<usize>, String> {
    let window = webview.window();
    let app = window.app_handle();
    let url = webview.url().map_err(|err| err.to_string())?;
    let registered = url_of(app, window.label())
        .is_some_and(|expected| url.origin() == expected.origin() && is_own(&url, &expected));
    if !registered || !page(app, window.label()).is_some_and(|p| p.label() == webview.label()) {
        return Err("Page menu caller is outside the active review".into());
    }
    if !window.is_focused().unwrap_or(false) {
        return Ok(None);
    }
    let state = app.state::<State>();
    let zoom = state
        .zoom
        .lock()
        .unwrap()
        .get(window.label())
        .copied()
        .unwrap_or(1.0);
    let raw_view = window.ns_view().map_err(|err| err.to_string())?;
    let mtm = MainThreadMarker::new().ok_or("Page menu requires the main thread")?;
    // Tauri owns the content view for this window. Use it only on the main thread
    // and keep a retained reference throughout AppKit's menu tracking.
    let view = unsafe { objc2::rc::Retained::retain(raw_view.cast::<NSView>()) }
        .ok_or("Page menu has no content view")?;
    let bounds = view.bounds();
    let x = (x * zoom).clamp(0.0, bounds.size.width);
    let y = (y * zoom).clamp(0.0, bounds.size.height);
    let y = if view.isFlipped() {
        y
    } else {
        bounds.size.height - y
    };
    let point = NSPoint::new(bounds.origin.x + x, bounds.origin.y + y);
    let menu = NSMenu::initWithTitle(mtm.alloc(), &NSString::from_str(""));
    let target = mtm.alloc::<PageMenuTarget>().set_ivars(Cell::new(None));
    let target: objc2::rc::Retained<PageMenuTarget> = unsafe { msg_send![super(target), init] };
    menu.setAutoenablesItems(false);
    for (index, row) in rows.into_iter().enumerate() {
        let selector = row.enabled.then(|| sel!(reviewroomChooseItem:));
        let label = row.label.split_whitespace().collect::<Vec<_>>().join(" ");
        // The only action is the selector defined on PageMenuTarget above.
        let item = unsafe {
            NSMenuItem::initWithTitle_action_keyEquivalent(
                mtm.alloc(),
                &NSString::from_str(&label),
                selector,
                &NSString::from_str(""),
            )
        };
        item.setEnabled(row.enabled);
        item.setTag(index as isize);
        if row.checked {
            item.setState(NSControlStateValueOn);
        }
        unsafe {
            item.setTarget(Some(&target));
        }
        menu.addItem(&item);
    }
    if state.page_menu_open.swap(true, Ordering::Relaxed) {
        return Ok(None);
    }
    menu.popUpMenuPositioningItem_atLocation_inView(None, point, Some(&view));
    state.page_menu_open.store(false, Ordering::Relaxed);
    Ok(target.ivars().get())
}
