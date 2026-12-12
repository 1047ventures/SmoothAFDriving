import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const auth = vi.hoisted(() => ({ in: true }));
vi.mock('../services/auth.js', async orig => ({
  ...(await orig()),
  isSignedIn: () => auth.in, refreshIfNeeded: async () => {}, authHeaders: () => ({ Authorization: 'Bearer t' }),
}));
const { createCrew, joinCrew, loadCrew, mostImproved, prettyCode, crewError } = await import('../services/crew.js');

const reply = (body, ok = true) => ({ ok, json: async () => body });
beforeEach(() => { auth.in = true; globalThis.fetch = vi.fn(async () => reply({ ok: true, crew: null })); });
afterEach(() => vi.restoreAllMocks());

describe('asking the server', () => {
  it('sends only the name and code typed, nothing about the account or drives', async () => {
    await joinCrew('ABCDE-FGHJK', 'Sam');
    const [url, init] = fetch.mock.calls[0];
    expect(url).toMatch(/\/rpc\/crew_join$/);
    expect(JSON.parse(init.body)).toEqual({ p_code: 'ABCDE-FGHJK', p_display: 'Sam' });
  });
  it('asks nothing when signed out', async () => {
    auth.in = false;
    expect(await createCrew('Cups', 'Sam')).toEqual({ ok: false, error: 'signed_out' });
    expect(fetch).not.toHaveBeenCalled();
  });
  it('turns a failed request, a missing function or junk into one plain error', async () => {
    for (const f of [async () => { throw new Error('x'); }, async () => reply({ message: 'no' }, false), async () => reply('hm')]){
      globalThis.fetch = vi.fn(f);
      expect(await loadCrew()).toEqual({ ok: false, error: 'offline' });
    }
  });
  it('asks again while drives are still being counted, but not forever', async () => {
    globalThis.fetch = vi.fn(async () => reply({ ok: true, crew: { catching_up: true, members: [] } }));
    await loadCrew();
    expect(fetch).toHaveBeenCalledTimes(5);
  });
});

describe('on screen', () => {
  it('most improved is the biggest gain, and nobody when nobody gained', () => {
    expect(mostImproved([{ name: 'a', better: 3 }, { name: 'b', better: 9 }, { name: 'c', better: null }]).name).toBe('b');
    expect(mostImproved([{ name: 'a', better: null }])).toBe(null);
    expect(mostImproved(undefined)).toBe(null);
  });
  it('splits the code so it can be read out', () => expect(prettyCode('ABCDEFGHJK')).toBe('ABCDE-FGHJK'));
  it('has words for every refusal, known or not', () => {
    for (const e of ['offline', 'full', 'slow_down', 'whatever']) expect(crewError(e)).toMatch(/\.$/);
  });
});
