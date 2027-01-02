// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const reviewer = { key: 'wp-1', author: 'Reviewer', at: '2026-01-01T10:00:00Z' };
const note = {
    ...reviewer, id: 1, rev: 1, stateBy: reviewer, state: 'open', text: 'Klopt dit?',
    anchor: { quote: 'passage', pre: '', post: '' }, votes: {}, replies: [],
};
const response = data => Response.json({ success: true, data });
const settle = () => vi.advanceTimersByTimeAsync(0);
let ajax;

beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    document.body.innerHTML = '<main>Een passage.</main>';
    vi.stubGlobal('avpvhComments', {
        page: 1, actor: reviewer.key, me: reviewer.author, style: '/notes.css', ajax: '/ajax',
        states: { open: 'Open', done: 'Verwerkt' }, votes: { agree: 'Akkoord' },
    });
    ajax = vi.fn().mockImplementation(async () => response({ notes: [note] }));
    vi.stubGlobal('fetch', ajax);
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

async function start() {
    await import('../assets/notes.js');
    await settle();
    const root = document.querySelector('#avpvh-cmnt-shared-notes').shadowRoot;
    return selector => root.querySelector(selector);
}

it('reports failed initial and manual loads but keeps the last list on a failed poll', async () => {
    ajax.mockRejectedValueOnce(new Error('Offline'));
    const ui = await start();
    expect(ui('.message').textContent).toBe('Offline');
    ui('.toggle').click();
    await settle();
    expect(ui('.card .body').textContent).toBe(note.text);

    ajax.mockRejectedValueOnce(new Error('Poll failed'));
    await vi.advanceTimersByTimeAsync(30000);
    expect(ajax).toHaveBeenCalledTimes(3);
    expect(ui('.message').hidden).toBe(true);
    expect(ui('.card .body').textContent).toBe(note.text);

    ajax.mockRejectedValueOnce(new Error('Vernieuwen mislukt'));
    ui('[aria-label="Opnieuw laden"]').click();
    await settle();
    expect(ui('.message').textContent).toBe('Vernieuwen mislukt');
});

it('ignores a stale list after a successful write and restores the controls after failure', async () => {
    const ui = await start();
    const oldList = Promise.withResolvers();
    ajax.mockReturnValueOnce(oldList.promise);
    ui('.toggle').click();
    const done = { ...note, rev: 2, state: 'done' };
    ajax.mockResolvedValueOnce(response({ notes: [done], id: 1 }));
    const change = value => {
        const state = ui('[aria-label="Behandelstatus"]');
        state.value = value;
        state.dispatchEvent(new Event('change'));
    };
    change('done');
    expect(ui('.panel').inert).toBe(true);
    await settle();
    oldList.resolve(response({ notes: [note] }));
    await settle();
    expect(ui('[aria-label="Behandelstatus"]').value).toBe('done');

    ajax.mockResolvedValueOnce(Response.json({ success: false, data: 'Conflict' }, {status: 409}))
        .mockResolvedValueOnce(response({ notes: [done] }));
    change('open');
    await settle();
    expect(ui('.panel').inert).toBe(false);
    expect(ui('.message').textContent).toBe('Conflict');
    expect(ui('[aria-label="Behandelstatus"]').value).toBe('done');
    const operations = ajax.mock.calls.map(([, options]) => JSON.parse(options.body.get('payload')).op);
    expect(operations).toEqual(['list', 'list', 'state', 'state', 'list']);
});

it('keeps the draft on a failed reply and retries against the refreshed revision', async () => {
    const ui = await start();
    ui('.toggle').click();
    await settle();
    ui('.card .links button').click();
    await settle();
    const text = 'Zie de bijgewerkte versie.';
    ui('textarea').value = text;
    const updated = { ...note, rev: 2, text: 'Nieuwe vraag' };
    ajax.mockRejectedValueOnce(new Error('Offline'))
        .mockResolvedValueOnce(response({ notes: [updated] }));
    ui('form').requestSubmit();
    await settle();
    expect(ui('textarea').value).toBe(text);
    expect(ui('.card .body').textContent).toBe(updated.text);

    const replied = { ...updated, rev: 3, replies: [{ ...reviewer, text }] };
    ajax.mockResolvedValueOnce(response({ notes: [replied], id: 1 }));
    ui('form').requestSubmit();
    await settle();
    expect(JSON.parse(ajax.mock.lastCall[1].body.get('payload'))).toEqual({
        op: 'reply', id: 1, rev: 2, text,
    });
    expect(ui('.reply .body').textContent).toBe(text);
    expect(ui('form').hidden).toBe(true);
});

it('sends the selected passage when relinking and requires confirmation before deletion', async () => {
    vi.stubGlobal('confirm', vi.fn().mockReturnValue(true));
    const ui = await start();
    ui('.toggle').click();
    await settle();
    ui('.links').querySelectorAll('button')[1].click();
    const range = document.createRange();
    range.selectNodeContents(document.querySelector('main'));
    range.getBoundingClientRect = () => ({ top: 0, bottom: 20, left: 10 });
    vi.stubGlobal('getSelection', () => ({
        rangeCount: 1, isCollapsed: false, getRangeAt: () => range, removeAllRanges: vi.fn(),
    }));
    document.dispatchEvent(new Event('selectionchange'));
    await vi.advanceTimersByTimeAsync(200);
    expect(ui('.add').textContent).toBe('Passage koppelen');
    const linked = {
        ...note, rev: 2, original: note.anchor.quote, linkedBy: reviewer,
        anchor: { ...note.anchor, quote: 'Een passage.' },
    };
    ajax.mockResolvedValueOnce(response({ notes: [note] }))
        .mockResolvedValueOnce(response({ notes: [linked], id: 1 }));
    ui('.add').click();
    await settle();
    expect(JSON.parse(ajax.mock.lastCall[1].body.get('payload'))).toMatchObject({
        op: 'link', id: 1, rev: 1, quote: 'Een passage.',
    });
    expect(ui('details .body').textContent).toBe(note.anchor.quote);

    const sent = ajax.mock.calls.length;
    confirm.mockReturnValueOnce(false);
    ui('.danger').click();
    expect(ajax).toHaveBeenCalledTimes(sent);
    ajax.mockResolvedValueOnce(response({ notes: [], id: 1 }));
    ui('.danger').click();
    await settle();
    expect(JSON.parse(ajax.mock.lastCall[1].body.get('payload'))).toEqual({
        op: 'remove', id: 1, rev: 2,
    });
    expect(ui('.card')).toBeNull();
});

it('sorts comments with Tekst/Datum buttons and filters by Status, Oordeel and Wie', async () => {
    document.body.innerHTML = '<main>Eerste zin. Tweede zin.</main>';
    const ai = { key: 'ai-Claude', author: 'Claude', via: reviewer.author, at: reviewer.at };
    const first = { ...note, id: 10, state: 'open', text: 'Op eerste', anchor: { quote: 'Eerste zin', pre: '', post: '' }, votes: { 'ai-Claude': { ...ai, vote: 'discuss' } } };
    const firstDup = { ...note, id: 12, state: 'done', text: 'Ook eerste', anchor: { quote: 'Eerste zin', pre: '', post: '' }, replies: [{ ...ai, text: 'Ok' }] };
    const second = { ...note, id: 5, state: 'open', text: 'Op tweede', anchor: { quote: 'Tweede zin', pre: '', post: '' }, votes: { 'wp-1': { ...reviewer, vote: 'agree' } } };
    const missingA = { ...note, id: 2, state: 'done', text: 'Los oud', anchor: { quote: 'Onvindbaar A', pre: '', post: '' } };
    const missingB = { ...note, id: 8, state: 'open', text: 'Los nieuw', anchor: { quote: 'Onvindbaar B', pre: '', post: '' } };
    ajax.mockImplementation(async () => response({ notes: [missingB, second, firstDup, missingA, first] }));
    vi.stubGlobal('avpvhComments', {
        page: 1, actor: reviewer.key, me: reviewer.author, style: '/notes.css', ajax: '/ajax',
        states: { open: 'Open', done: 'Verwerkt' }, votes: { agree: 'Akkoord', discuss: 'Bespreken' },
    });

    const ui = await start();
    ui('.toggle').click();
    await settle();

    const root = document.querySelector('#avpvh-cmnt-shared-notes').shadowRoot;
    const ids = () => [...root.querySelectorAll('.card')].map(el => Number(el.dataset.id));
    const pick = label => ui(`[aria-label^="${label}:"]`).click();

    // Default: Tekst ↑ (tie-break by date descending: 12 before 10, 8 before 2)
    expect(ids()).toEqual([12, 10, 5, 8, 2]);
    ui('[title="Sorteer op tekstvolgorde"]').click();
    expect(ids()).toEqual([5, 12, 10, 8, 2]);
    ui('[title="Sorteer op datum"]').click();
    expect(ids()).toEqual([12, 10, 8, 5, 2]);
    ui('[title="Sorteer op datum"]').click();
    expect(ids()).toEqual([2, 5, 8, 10, 12]);

    // Tri-state Status: empty -> ✓ (include) -> ✕ (exclude) -> empty
    ui('[aria-label="Filter"]').click();
    pick('Status Verwerkt');
    expect(ids()).toEqual([2, 12]);
    pick('Status Verwerkt');
    expect(ids()).toEqual([5, 8, 10]);
    pick('Status Verwerkt');
    expect(ids()).toEqual([2, 5, 8, 10, 12]);

    // Combine Status (✕ Passage gewijzigd) + Oordeel (✓ Bespreken) + Wie (✓ Claude) -> compact label
    pick('Status Passage gewijzigd');
    pick('Status Passage gewijzigd');
    expect(ids()).toEqual([5, 10, 12]);
    pick('Oordeel Bespreken');
    expect(ids()).toEqual([10]);
    pick('Wie Claude');
    expect(ui('[aria-label="Filter"]').textContent).toBe('Filter · 3 ▾');
    expect(ids()).toEqual([10]);

    // Exclude Oordeel Bespreken -> only 12 remains, then turn off -> 10 and 12
    pick('Oordeel Bespreken');
    expect(ids()).toEqual([12]);
    pick('Oordeel Bespreken');
    expect(ids()).toEqual([10, 12]);

    ui('.filter-clear').click();
    expect(ids()).toEqual([2, 5, 8, 10, 12]);

    // Clicking inside the filter dropdown keeps it open; clicking outside collapses it.
    root.querySelector('.filter-menu').dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
    expect(root.querySelector('.filter-menu')).not.toBeNull();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
    expect(root.querySelector('.filter-menu')).toBeNull();
    expect(ui('[aria-label="Filter"]').getAttribute('aria-expanded')).toBe('false');
});
