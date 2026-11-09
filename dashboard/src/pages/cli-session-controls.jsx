import React from "react";
import { Menu } from "@base-ui/react/menu";
import { Dialog } from "@base-ui/react/dialog";
import { MoreHorizontal, X } from "lucide-react";
import { copy } from "../lib/copy";

export function SessionMenu({
  label = copy("clisessions.details"),
  items,
  children,
}) {
  return (
    <Menu.Root>
      <Menu.Trigger className="cs-icon" aria-label={label} title={label}>
        {children || <MoreHorizontal size={16} />}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner sideOffset={4} align="end" className="z-[110]">
          <Menu.Popup className="cli-sessions cs-menu">
            {items.map((item, index) => {
              return item.separator ? (
                <Menu.Separator key={index} className="cs-menu-separator" />
              ) : (
                <Menu.Item
                  key={item.label || index}
                  disabled={item.disabled}
                  onClick={item.onClick}
                  className={`cs-menu-item ${item.danger ? "cs-danger-text" : ""}`}
                >
                  {item.icon}
                  {item.label}
                  {item.checked != null ? (
                    <span className="ml-auto">{item.checked ? "✓" : ""}</span>
                  ) : null}
                </Menu.Item>
              );
            })}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

export function SessionDialog({
  open,
  title,
  description,
  children,
  onClose,
  footer,
  busy,
  wide = false,
}) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="cs-dialog-backdrop" />
        <Dialog.Viewport className="cs-dialog-viewport">
          <Dialog.Popup
            className={`cli-sessions cs-dialog ${wide ? "cs-dialog-wide" : ""}`}
          >
            <div className="flex items-center justify-between gap-3">
              <Dialog.Title className="text-base font-semibold">
                {title}
              </Dialog.Title>
              <button
                type="button"
                className="cs-icon"
                onClick={onClose}
                disabled={busy}
                aria-label={copy("clisessions.close")}
              >
                <X size={16} />
              </button>
            </div>
            <Dialog.Description
              className={description ? "cs-muted mt-2 text-sm" : "sr-only"}
            >
              {description || title}
            </Dialog.Description>
            <div className="mt-3 min-h-0 overflow-y-auto">{children}</div>
            {footer ? (
              <div className="mt-5 flex justify-end gap-2">{footer}</div>
            ) : null}
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
