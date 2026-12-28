import { it, describe } from 'node:test';
import assert from 'node:assert/strict';
import { formatTreeAsUrlMap } from '../src/utils.js';

const tree = {
  url: '/public/',
  children: [
    { name: 'info.json', extension: '.json', url: '/public/info.json' },
    { name: 'nested', children: [
      { name: 'sound.wav', extension: '.wav', url: '/public/nested/sound.wav' },
      { name: 'README', extension: '', url: '/public/nested/README' },
    ] },
  ],
};

describe('# utils', () => {
  it('includes every file when the extension filter is omitted or null', () => {
    for (const filter of [undefined, null]) {
      assert.deepEqual(formatTreeAsUrlMap(tree, filter, false), {
        info: '/public/info.json',
        sound: '/public/nested/sound.wav',
        README: '/public/nested/README',
      });
    }
  });

  it('can keep extensions with or without a filter', () => {
    assert.equal(formatTreeAsUrlMap(tree, undefined, true)['info.json'], '/public/info.json');
    assert.deepEqual(formatTreeAsUrlMap(tree, 'wav', true), {
      'sound.wav': '/public/nested/sound.wav',
    });
  });

  it('treats extensions as literal text when removing them from unfiltered keys', () => {
    const files = {
      url: '/public/',
      children: [{ name: 'sample.[', extension: '.[', url: '/public/sample.[' }],
    };
    assert.deepEqual(formatTreeAsUrlMap(files, null, false), { sample: '/public/sample.[' });
  });
});
