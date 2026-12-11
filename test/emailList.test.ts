import { beforeEach, describe, expect, it } from 'vitest';
import { cleanEmail, cleanName, listSubscribers, ONE_CLICK_PATH, oneClickUnsubscribe, ownerAdd, ownerPutBack, ownerRemove, resubscribe, signUp, SIGNUP_BURST, SignupProblem, subscriberByEmail, subscriberByToken, subscriberCount, subscribersCsv, unsubscribe } from '$lib/server/owner/subscribers';
import { db } from './helpers';

beforeEach(async () => {
  await db.batch([db.prepare('DELETE FROM blast_sends'), db.prepare('DELETE FROM blasts'), db.prepare('DELETE FROM subscribers')]);
});

describe('signing up for the email list', () => {
  it('never lets a shopper sign up as if the owner added them', async () => {
    await signUp(db, { email: 'sneaky@example.com', source: 'owner' });
    expect((await subscriberByEmail(db, 'sneaky@example.com'))!.source).toBe('website');
  });

  it('saves a lowercased email once, however many times they sign up', async () => {
    expect(await signUp(db, { email: '  Dana@Example.com ', name: ' Dana ', source: 'footer' })).toEqual({ joined: true });
    expect(await signUp(db, { email: 'dana@example.com', name: '', source: 'home' })).toEqual({ joined: true });
    expect(await subscriberCount(db)).toBe(1);
    const dana = (await subscriberByEmail(db, 'dana@example.com'))!;
    expect(dana).toMatchObject({ email: 'dana@example.com', name: 'Dana', status: 'subscribed', source: 'footer' });
    expect(dana.token).toMatch(/^[0-9a-f]{48}$/);
  });

  it('refuses things that are not an email address and drops junk names', async () => {
    for (const bad of ['', 'dana', 'dana@', 'dana@example', 'a b@example.com', 'dana@@example.com', 'dana@example..com', `${'x'.repeat(250)}@example.com`]) {
      await expect(signUp(db, { email: bad })).rejects.toThrow(SignupProblem);
    }
    expect(cleanEmail('MIXED@Example.COM')).toBe('mixed@example.com');
    expect(cleanName('Buy pills http://spam.example')).toBe('');
    expect(cleanName('<b>Bob</b>')).toBe('');
    expect(cleanName('  Mary   Ann ')).toBe('Mary Ann');
    expect(await subscriberCount(db)).toBe(0);
  });

  it('thanks a bot that fills the hidden field and saves nothing', async () => {
    expect(await signUp(db, { email: 'bot@example.com', website: 'https://spam.example' })).toEqual({ joined: false });
    expect(await subscriberCount(db)).toBe(0);
  });

  it('slows down a flood of new sign-ups but still lets someone already on the list through', async () => {
    await db.batch(Array.from({ length: SIGNUP_BURST }, (_, i) => db.prepare("INSERT INTO subscribers (email, token, source) VALUES (?, ?, 'website')").bind(`flood${i}@example.com`, `${i}`.padStart(48, '0'))));
    await expect(signUp(db, { email: 'late@example.com' })).rejects.toThrow('try again in a few minutes');
    expect(await signUp(db, { email: 'flood3@example.com' })).toEqual({ joined: true });
  });
});

describe('unsubscribing', () => {
  it('stops emails with the token from the email and lets them sign up again', async () => {
    await signUp(db, { email: 'dana@example.com', name: 'Dana' });
    const { token } = (await subscriberByEmail(db, 'dana@example.com'))!;
    expect(await unsubscribe(db, token)).toMatchObject({ status: 'unsubscribed', unsubscribed_by: 'shopper' });
    expect(await subscriberCount(db)).toBe(0);
    expect(await listSubscribers(db)).toEqual([]);
    expect((await unsubscribe(db, token))!.status).toBe('unsubscribed');
    await signUp(db, { email: 'DANA@example.com' });
    const back = (await subscriberByEmail(db, 'dana@example.com'))!;
    expect(back).toMatchObject({ status: 'subscribed', name: 'Dana', unsubscribed_at: null, unsubscribed_by: '', token });
    await unsubscribe(db, token);
    expect((await resubscribe(db, token))!.status).toBe('subscribed');
  });

  it('ignores a wrong, short or made-up token', async () => {
    await signUp(db, { email: 'dana@example.com' });
    expect(await unsubscribe(db, 'nope')).toBeNull();
    expect(await unsubscribe(db, 'f'.repeat(48))).toBeNull();
    expect(await subscriberByToken(db, "' OR 1=1 --")).toBeNull();
    expect(await resubscribe(db, 'preview')).toBeNull();
    expect(await subscriberCount(db)).toBe(1);
  });

  it('takes the one-click POST that mail apps send', async () => {
    await signUp(db, { email: 'dana@example.com' });
    const { token } = (await subscriberByEmail(db, 'dana@example.com'))!;
    const res = await oneClickUnsubscribe(db, new URL(`https://shop.example${ONE_CLICK_PATH}?t=${token}`));
    expect(res.status).toBe(200);
    expect((await subscriberByEmail(db, 'dana@example.com'))!.status).toBe('unsubscribed');
    expect((await oneClickUnsubscribe(db, new URL(`https://shop.example${ONE_CLICK_PATH}?t=bad`))).status).toBe(200);
  });
});

describe('the owner’s list', () => {
  it('adds by hand, removes and puts back, but never re-adds someone who unsubscribed themselves', async () => {
    const { subscriber, already } = await ownerAdd(db, 'Walkin@Example.com', 'Pat');
    expect(already).toBe(false);
    expect(subscriber).toMatchObject({ email: 'walkin@example.com', name: 'Pat', source: 'owner', status: 'subscribed' });
    expect((await ownerAdd(db, 'walkin@example.com', '')).already).toBe(true);
    await expect(ownerAdd(db, 'not an email', '')).rejects.toThrow('Type an email address');
    expect(await ownerRemove(db, subscriber.id)).toMatchObject({ status: 'unsubscribed', unsubscribed_by: 'owner' });
    expect((await ownerPutBack(db, subscriber.id)).status).toBe('subscribed');
    await unsubscribe(db, subscriber.token);
    await expect(ownerAdd(db, 'walkin@example.com', '')).rejects.toThrow('asked to stop getting emails');
    await expect(ownerPutBack(db, subscriber.id)).rejects.toThrow('asked to stop getting emails');
    await expect(ownerRemove(db, 999999)).rejects.toThrow('not on your list');
  });

  it('searches by email or name and downloads as a spreadsheet', async () => {
    await signUp(db, { email: 'dana@example.com', name: 'Dana' });
    await signUp(db, { email: 'lee@example.com', name: '=SUM(A1)' });
    await signUp(db, { email: 'gone@example.com' });
    await unsubscribe(db, (await subscriberByEmail(db, 'gone@example.com'))!.token);
    expect((await listSubscribers(db, 'DANA')).map((s) => s.email)).toEqual(['dana@example.com']);
    expect((await listSubscribers(db, '100%')).length).toBe(0);
    expect((await listSubscribers(db)).map((s) => s.email)).toEqual(['lee@example.com', 'dana@example.com']);
    const csv = await subscribersCsv(db);
    const lines = csv.trim().split('\r\n');
    expect(lines[0]).toBe('Email,First name,Signed up,Where');
    expect(lines[1]).toMatch(/^dana@example\.com,Dana,\d{4}-\d{2}-\d{2},website$/);
    expect(lines[2]).toContain("lee@example.com,'=SUM(A1)");
    expect(csv).not.toContain('gone@example.com');
  });
});
