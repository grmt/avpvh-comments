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

it('opens a marked passage by caret and by line bounds in older browsers', async () => {
    const ui = await start();
    const main = document.querySelector('main');
    const click = (clientX, clientY) => main.dispatchEvent(new MouseEvent('click', { clientX, clientY }));
    const caret = Object.getOwnPropertyDescriptor(document, 'caretPositionFromPoint');
    const rects = Object.getOwnPropertyDescriptor(Range.prototype, 'getClientRects');
    try {
        document.caretPositionFromPoint = () => ({ offsetNode: main.firstChild, offset: 5 });
        click(5, 5);
        expect(ui('.card.active').textContent).toContain(note.text);
        ui('.toggle').click();

        document.caretPositionFromPoint = undefined;
        Range.prototype.getClientRects = () => [
            { left: 10, right: 30, top: 5, bottom: 10 },
            { left: 0, right: 12, top: 11, bottom: 16 },
        ];
        click(20, 15);
        expect(ui('.panel').hidden).toBe(true);
        click(8, 15);
        expect(ui('.panel').hidden).toBe(false);
        expect(ui('.card.active').textContent).toContain(note.text);
    } finally {
        if (caret) Object.defineProperty(document, 'caretPositionFromPoint', caret);
        else delete document.caretPositionFromPoint;
        if (rects) Object.defineProperty(Range.prototype, 'getClientRects', rects);
        else delete Range.prototype.getClientRects;
    }
});

it('distinguishes an empty filter from an empty page and refreshes the anchor after editing', async () => {
    const ui = await start();
    ui('.toggle').click();
    await settle();
    const select = value => {
        const filter = ui('[aria-label="Filter op status"]');
        filter.value = value;
        filter.dispatchEvent(new Event('change'));
    };
    select('missing');
    expect(ui('.empty').textContent).toBe('Geen opmerkingen in dit overzicht.');
    document.querySelector('main').textContent = 'Gewijzigd';
    await vi.advanceTimersByTimeAsync(300);
    select('missing');
    expect(ui('.warn').textContent).toContain('Passage gewijzigd');
    ajax.mockResolvedValueOnce(response({ notes: [] }));
    ui('[aria-label="Opnieuw laden"]').click();
    await settle();
    expect(ui('.empty').textContent).toContain('Selecteer tekst');
});
