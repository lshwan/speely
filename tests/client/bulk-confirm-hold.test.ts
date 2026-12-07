import { describe, expect, it } from 'vitest';
import {
  activeHold,
  holdRows,
  holdToSave,
  settleHold,
  undoHold,
  type HeldConfirm,
} from '../../app/ledger/bulk-confirm-hold';

const ledger = 'account-1:ledger-1';
const otherLedger = 'account-1:ledger-2';

function waiting(ids: string[], scope = ledger): HeldConfirm {
  return { scope, ids: new Set(ids), phase: 'waiting' };
}

describe('bulk confirm hold', () => {
  it('belongs only to the ledger it was made on, so a switch drops it unsent', () => {
    const held = waiting(['a']);
    expect(activeHold(held, ledger)).toBe(held);
    expect(activeHold(held, otherLedger)).toBeNull();
    expect(holdToSave(held, { scope: otherLedger, busy: false })).toBeNull();
  });

  it('adds rows to a waiting hold, and starts fresh after a save began or on another ledger', () => {
    expect([...holdRows(waiting(['a']), { scope: ledger, ids: new Set(['b']) }).ids]).toEqual([
      'a',
      'b',
    ]);
    const saving: HeldConfirm = { ...waiting(['a']), phase: 'saving' };
    expect([...holdRows(saving, { scope: ledger, ids: new Set(['b']) }).ids]).toEqual(['b']);
    expect([...holdRows(waiting(['a']), { scope: otherLedger, ids: new Set(['b']) }).ids]).toEqual([
      'b',
    ]);
  });

  it('undoes only a hold that has not started saving', () => {
    expect(undoHold(waiting(['a']))).toBeNull();
    const saving: HeldConfirm = { ...waiting(['a']), phase: 'saving' };
    expect(undoHold(saving)).toBe(saving);
  });

  it('waits while another action runs, since only one runs at a time', () => {
    expect(holdToSave(waiting(['a']), { scope: ledger, busy: true })).toBeNull();
    expect(holdToSave(waiting(['a']), { scope: ledger, busy: false })).toMatchObject({
      phase: 'saving',
    });
    expect(holdToSave({ ...waiting(['a']), phase: 'saving' }, { scope: ledger, busy: false })).toBe(
      null,
    );
  });

  it('clears the saved hold when it settles, but never a newer one', () => {
    const saving: HeldConfirm = { ...waiting(['a']), phase: 'saving' };
    expect(settleHold(saving, saving)).toBeNull();
    const newer = waiting(['b']);
    expect(settleHold(newer, saving)).toBe(newer);
  });
});
