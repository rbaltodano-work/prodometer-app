// The app's mark and name at the top of the sidebar, as a menu for changing workspace. The
// chevron after the name says it opens. The menu lists the workspaces that are not archived,
// with a check on the open one, and leads to Settings, where they are renamed, archived and
// removed.
//
// It is the ARIA menu-button pattern: the menu is a card of `menuitemradio` buttons and focus
// moves into it. Arrows, Home and End move; Esc closes and returns to the button; Tab closes.

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Settings } from 'lucide-react';
import { WORKSPACE_ICONS } from '../ui/icons';
import { Logo } from '../ui/Logo';
import { workspaceIconColor } from '../ui/WorkspaceIconPicker';
import { useAct, useLoad } from './client';
import { navigate } from './router';
import type { ProjectColor, WorkspaceIconName } from '../domain/types';

function WorkspaceGlyph({ icon, color }: { icon: WorkspaceIconName; color: ProjectColor | null }) {
  const Icon = WORKSPACE_ICONS[icon].icon;
  return <Icon className="select-option-icon" style={{ color: workspaceIconColor(color) }} aria-hidden="true" />;
}

const GAP = 4; // between the button and the menu
const MARGIN = 8; // between the menu and the window's edge

export function WorkspaceMenu() {
  const act = useAct();
  const workspaces = useLoad(['workspaces'], (c) => c.listWorkspaces());
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const activeId = workspaces.data?.activeId;
  const choices = (workspaces.data?.workspaces ?? []).filter((w) => !w.archivedAt);

  function close(returnFocus: boolean) {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  }

  function choose(id: string) {
    close(true);
    if (id !== activeId) void act.run((c) => c.switchWorkspace(id), () => navigate('/'));
  }

  const items = () => Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? []);

  // Under the button, lined up with its left edge and kept inside the window.
  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!open || !trigger || !menu) return;
    const r = trigger.getBoundingClientRect();
    menu.style.top = `${r.bottom + GAP}px`;
    menu.style.maxHeight = `${Math.max(window.innerHeight - r.bottom - GAP - MARGIN, 0)}px`;
    menu.style.left = `${Math.max(MARGIN, Math.min(r.left, window.innerWidth - menu.offsetWidth - MARGIN))}px`;
  }, [open, choices.length]);

  // Focus goes into the menu, on the open workspace.
  useEffect(() => {
    if (!open) return;
    const all = items();
    (all.find((item) => item.getAttribute('aria-checked') === 'true') ?? all[0])?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!triggerRef.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false);
    };
    const leave = () => setOpen(false);
    // Capture, so a control that stops its own pointer events still closes this menu.
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('resize', leave);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('resize', leave);
    };
  }, [open]);

  function onMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => all[(i + all.length) % all.length]?.focus();
    switch (event.key) {
      case 'ArrowDown':
        go(at + 1);
        break;
      case 'ArrowUp':
        go(at - 1);
        break;
      case 'Home':
        go(0);
        break;
      case 'End':
        go(all.length - 1);
        break;
      case 'Escape':
        close(true);
        break;
      case 'Tab':
        close(false);
        return;
      default:
        return;
    }
    // Keep the key from a surrounding dialog or the page.
    event.preventDefault();
    event.stopPropagation();
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="workspace-switch"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Change workspace"
        onClick={() => setOpen((was) => !was)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && !open) {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        <Logo className="brand-mark" />
        <span className="brand-name">Prodometer</span>
        <ChevronDown className="workspace-switch-chevron" aria-hidden="true" />
      </button>
      {open
        ? createPortal(
            <div ref={menuRef} className="select-menu workspace-menu" role="menu" aria-label="Workspaces" onKeyDown={onMenuKeyDown}>
              {choices.map((workspace) => (
                <button
                  key={workspace.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={workspace.id === activeId}
                  className="select-option"
                  onClick={() => choose(workspace.id)}
                >
                  <WorkspaceGlyph icon={workspace.icon} color={workspace.color} />
                  <span className="select-option-text">{workspace.name}</span>
                  {workspace.id === activeId ? <Check className="select-option-check" aria-hidden="true" /> : <span className="select-option-check" />}
                </button>
              ))}
              <div className="menu-divider" role="separator" />
              <button
                type="button"
                role="menuitem"
                className="select-option"
                onClick={() => {
                  close(false);
                  navigate('/settings');
                }}
              >
                <Settings className="select-option-icon" aria-hidden="true" />
                <span className="select-option-text">Manage workspaces</span>
                <span className="select-option-check" />
              </button>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
