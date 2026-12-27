import { useState } from 'react';
import { api, ApiError } from '../api/client';
import type { UserSettings } from '../api/types';
import { formatHourLabel } from '../utils/dates';
import {
  getSoundEnabled,
  playPenCrossOutSound,
  setSoundEnabled,
} from '../utils/sound';

interface SettingsModalProps {
  displayName: string;
  settings: UserSettings;
  onUpdateSettings: (next: Partial<UserSettings>) => Promise<void>;
  onLogout: () => Promise<void>;
  onClose: () => void;
}

export function SettingsModal({
  displayName,
  settings,
  onUpdateSettings,
  onLogout,
  onClose,
}: SettingsModalProps) {
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [pinMsg, setPinMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [busyPin, setBusyPin] = useState(false);
  const [soundOn, setSoundOn] = useState<boolean>(() => getSoundEnabled());

  async function handleChangePin(e: React.FormEvent) {
    e.preventDefault();
    setPinMsg(null);
    setBusyPin(true);
    try {
      await api.changePin(currentPin, newPin);
      setCurrentPin('');
      setNewPin('');
      setPinMsg({ kind: 'ok', text: 'PIN updated!' });
    } catch (err) {
      setPinMsg({
        kind: 'err',
        text: err instanceof ApiError ? err.message : 'Could not update PIN',
      });
    } finally {
      setBusyPin(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card">
        <div className="modal-header">
          <h2>Settings</h2>
          <button type="button" className="icon-btn" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="field">
          <label htmlFor="set-theme">Appearance</label>
          <select
            id="set-theme"
            className="select-input"
            value={settings.theme}
            onChange={(e) =>
              onUpdateSettings({
                theme: e.target.value as UserSettings['theme'],
              })
            }
          >
            <option value="system">Match system</option>
            <option value="light">Warm Paper (Light)</option>
            <option value="dark">Cozy Evening (Dark)</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="set-reset-hour">New day starts at (Night-owl reset)</label>
          <select
            id="set-reset-hour"
            className="select-input"
            value={settings.dayResetHour}
            onChange={(e) =>
              onUpdateSettings({ dayResetHour: Number(e.target.value) })
            }
          >
            {[0, 1, 2, 3, 4, 5, 6].map((h) => (
              <option key={h} value={h}>
                {formatHourLabel(h)}
                {h === 4 ? ' (Recommended)' : ''}
              </option>
            ))}
          </select>
          <span style={{ fontSize: '0.8rem', color: 'var(--ink-muted)' }}>
            {settings.dayResetHour === 0
              ? 'Days reset right at midnight.'
              : `Tasks ticked before ${settings.dayResetHour}:00 AM still count toward yesterday.`}
          </span>
        </div>

        <div className="field">
          <label>Pen cross-out sound</label>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`toggle-pill ${soundOn ? 'active' : ''}`}
              aria-pressed={soundOn}
              onClick={() => {
                const next = !soundOn;
                setSoundOn(next);
                setSoundEnabled(next);
                if (next) playPenCrossOutSound(true);
              }}
            >
              <span className="toggle-dot" aria-hidden="true" />
              <span>{soundOn ? 'Sound ON when ticking tasks' : 'Sound muted'}</span>
            </button>
            <button
              type="button"
              className="secondary-btn"
              onClick={() => playPenCrossOutSound(true)}
            >
              Preview
            </button>
          </div>
        </div>

        <div className="field">
          <label>Default for new one-off tasks</label>
          <button
            type="button"
            className={`toggle-pill ${settings.defaultOneOffRollover ? 'active' : ''}`}
            style={{ width: 'fit-content' }}
            aria-pressed={settings.defaultOneOffRollover}
            onClick={() =>
              onUpdateSettings({
                defaultOneOffRollover: !settings.defaultOneOffRollover,
              })
            }
          >
            <span className="toggle-dot" aria-hidden="true" />
            <span>
              {settings.defaultOneOffRollover
                ? 'Carry over if missed (ON by default)'
                : 'No rollover (OFF by default)'}
            </span>
          </button>
          <span style={{ fontSize: '0.8rem', color: 'var(--ink-muted)' }}>
            You can always toggle carry-over per task when adding it.
          </span>
        </div>

        <hr style={{ border: 'none', borderTop: '1px solid var(--border)', margin: '20px 0' }} />

        <div style={{ marginBottom: 14 }}>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>
            Signed in as {displayName}
          </div>
          <span style={{ fontSize: '0.82rem', color: 'var(--ink-muted)' }}>
            Change your PIN anytime below.
          </span>
        </div>

        {pinMsg && (
          <div className={pinMsg.kind === 'ok' ? 'success-banner' : 'error-banner'}>
            {pinMsg.text}
          </div>
        )}

        <form onSubmit={handleChangePin}>
          <div className="field">
            <label htmlFor="pin-current">Current PIN</label>
            <input
              id="pin-current"
              type="password"
              inputMode="numeric"
              className="text-input"
              value={currentPin}
              onChange={(e) => setCurrentPin(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="pin-new">New PIN</label>
            <input
              id="pin-new"
              type="password"
              inputMode="numeric"
              className="text-input"
              value={newPin}
              onChange={(e) => setNewPin(e.target.value)}
              minLength={4}
              maxLength={32}
              required
            />
          </div>
          <button type="submit" className="secondary-btn" disabled={busyPin}>
            {busyPin ? 'Updating…' : 'Update PIN'}
          </button>
        </form>

        <div className="modal-footer">
          <button type="button" className="danger-btn" onClick={onLogout}>
            Sign Out
          </button>
          <button type="button" className="primary-btn" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
