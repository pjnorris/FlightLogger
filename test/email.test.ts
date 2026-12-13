import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderEmail } from '../src/emailTemplate.ts';

const base = { site: 'https://flight.example.test', reason: 'you were invited', recipient: 'pat@club.test' };

test('emails come as HTML with the logo, a button, the link written out and a disclaimer, plus a plain-text twin', () => {
  const { html, text } = renderEmail({ ...base, preheader: 'Set up your account', heading: 'You are invited', greeting: 'Hello Pat,', paragraphs: ['Welcome aboard.'],
    button: { label: 'Set up my account', url: 'https://flight.example.test/login?invite=abc_123' }, note: 'The link works for 7 days.' });
  assert.match(html, /^<!DOCTYPE html>/);
  assert.match(html, /FLIGHT&nbsp;LOG/);
  assert.equal(html.match(/href="https:\/\/flight\.example\.test\/login\?invite=abc_123"/g)?.length, 2, 'the button and the written-out link');
  assert.match(html, /intended only for pat@club\.test/);
  assert.match(html, /never ask for your password/);
  assert.match(html, /You are receiving this email because you were invited\./);
  assert.match(text, /^YOU ARE INVITED/);
  assert.match(text, /Set up my account:\nhttps:\/\/flight\.example\.test\/login\?invite=abc_123/);
  assert.match(text, /The link works for 7 days\./);
  assert.doesNotMatch(text, /<[a-z]/i);
});

test('names, titles and details are escaped; only the sanitised quote is passed through as HTML', () => {
  const { html, text } = renderEmail({ ...base, preheader: 'x', heading: 'Defect: <script>alert(1)</script>', paragraphs: ['Tom & "Jerry" <b>'],
    details: [['Title', '<img src=x onerror=alert(1)>']], alert: { tone: 'bad', text: 'Do not fly' }, quote: { title: 'Description', html: '<p>Oil <strong>leak</strong></p>', text: 'Oil leak' } });
  assert.doesNotMatch(html, /<script>|<img src=x/);
  assert.match(html, /Defect: &lt;script&gt;/);
  assert.match(html, /Tom &amp; &quot;Jerry&quot; &lt;b&gt;/);
  assert.match(html, /<p>Oil <strong>leak<\/strong><\/p>/);
  assert.match(html, /Do not fly/);
  assert.match(text, /!! Do not fly/);
  assert.match(text, /Title: <img src=x onerror=alert\(1\)>/, 'plain text is not HTML, so it stays as typed');
  assert.match(text, /Description:\nOil leak/);
});
