// The list of keyboard shortcuts, drawn from the same table that handles the keys.

import { Fragment } from 'react';
import { SHORTCUTS, keyLabel } from '../../app/shortcuts';
import { Dialog } from '../../ui/components';

export function ShortcutList() {
  return (
    <dl className="shortcut-list">
      {SHORTCUTS.map((shortcut) => (
        <div key={shortcut.keys.join(' ')} className="shortcut-row">
          <dt className="shortcut-keys">
            {shortcut.keys.map((key, index) => (
              <Fragment key={index}>
                {index > 0 ? <span className="faint">{shortcut.keys[0] === 'Mod' ? ' + ' : ' then '}</span> : null}
                <kbd className="kbd">{keyLabel(key)}</kbd>
              </Fragment>
            ))}
          </dt>
          <dd className="shortcut-label">{shortcut.label}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="Keyboard shortcuts" onClose={onClose}>
      <ShortcutList />
      <p className="faint shortcut-note">Single keys do nothing while you are typing in a field or a dialog is open. {keyLabel('Mod')}+K works from a field too.</p>
    </Dialog>
  );
}
