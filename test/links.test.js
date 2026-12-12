import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstLink, withoutLinks } from '../public/lib/links.js';

const SEARCH = 'https://www.reddit.com/search/?q=subreddit%3Aexample%20author%3Asomeone&sort=new';

test('firstLink finds bare and Markdown links', () => {
  assert.equal(firstLink(''), null);
  assert.equal(firstLink(null), null);
  assert.equal(firstLink('no link here'), null);
  assert.equal(firstLink(`Check ${SEARCH}`), SEARCH);
  assert.equal(firstLink(`[${SEARCH}](${SEARCH})`), SEARCH); // Todoist's export
  assert.equal(firstLink('[my posts](https://a.example/x) and https://b.example'), 'https://a.example/x');
  assert.equal(firstLink('See https://a.example/x.'), 'https://a.example/x');
  assert.equal(firstLink('(https://a.example/x)'), 'https://a.example/x');
});

test('withoutLinks keeps the words for push bodies', () => {
  assert.equal(withoutLinks(`[${SEARCH}](${SEARCH})`), '');
  assert.equal(withoutLinks('Check [my posts](https://a.example/x) first'), 'Check my posts first');
  assert.equal(withoutLinks('Check https://a.example/x now'), 'Check now');
});

test('noteLinks lists every link once, with a short name', async () => {
  const { noteLinks, notesHtml } = await import('../public/lib/links.js');
  const notes = 'Form: https://forms.gle/abc.\nEmail: https://mail.google.com/mail/u/0/#all/x\n'
    + '[Sign-up](https://docs.google.com/spreadsheets/d/1) [https://www.example.org/a](https://www.example.org/a) https://forms.gle/abc';
  assert.deepEqual(noteLinks(notes), [
    { url: 'https://forms.gle/abc', label: 'Google Form' },
    { url: 'https://mail.google.com/mail/u/0/#all/x', label: 'Gmail' },
    { url: 'https://docs.google.com/spreadsheets/d/1', label: 'Sign-up' },
    { url: 'https://www.example.org/a', label: 'example.org' },
  ]);
  assert.deepEqual(noteLinks('no links'), []);
  assert.equal(notesHtml('See https://forms.gle/abc. [Sheet](https://x.test/s)', { short: true }),
    'See <a href="https://forms.gle/abc" target="_blank" rel="noopener">Google Form ↗</a>. <a href="https://x.test/s" target="_blank" rel="noopener">Sheet</a>');
});
