/*
 * after-change-case.ts — the shared project for "retry: after_change survives a save/restore".
 *
 * A Check whose input is a non-terminating float (grit / 3.0 = 1/3) under
 * `retry: after_change`, behind a hub that loops back to it. Spec §5.6:
 * input and difficulty are unchanged when they PRINT identically (§10.6),
 * so a float that comes back from a save's JSON round trip an ulp away does
 * not re-roll. save.test.ts plays it here; examples.test.ts writes its pack
 * to godot/data/after_change.pack.json (path → file text) for the same test
 * in godot/tests/run_save_property.gd.
 */

import { end, n, opt, type TestProject } from './helpers'

export const AFTER_CHANGE_PROJECT: TestProject = {
  schema: { variables: { grit: { type: 'float', owner: 'game', mock: 1 } } },
  convs: { main: { nodes: [
    { uid: n('chk'), type: 'check', model: 'flip', input: 'grit / 3.0', difficulty: '0.25', retry: 'after_change', outcomes: { heads: n('hub'), tails: n('hub') } },
    { uid: n('hub'), type: 'choice', options: [opt('again', 'Again', 'chk'), opt('stop', 'Stop', 'e')] },
    end('e'),
  ] } },
}

/** The check node's uid (the save's `checks` key). */
export const AFTER_CHANGE_CHECK = n('chk')
