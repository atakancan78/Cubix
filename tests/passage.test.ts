import { expect, test } from 'vitest'
import { replacePassage } from '../src/main/core/passage.ts'

test('a passage is found despite other indentation or line ends', () => {
  expect(replacePassage('a {\n    b: 1,\n    c: 2\n}\n', ' b: 1,\n c: 2', ' b: 3,\n c: 4')).toBe('a {\n    b: 3,\n    c: 4\n}\n')
  expect(replacePassage('if x:\n    y()\n    z()\n', '        y()', '        if q:\n            y()')).toBe('if x:\n    if q:\n        y()\n    z()\n')
  expect(replacePassage('a\r\nb\r\nc', 'a\nb', 'x\ny')).toBe('x\r\ny\r\nc'); expect(replacePassage('a\nbb\nc', 'bb', '')).toBe('a\nc')
})
test('unclear passages are not touched', () => {
  expect(replacePassage('  x\n  x\n', 'x', 'y')).toEqual({ error: expect.stringContaining('2 times') as string })
  expect(replacePassage('if a:\n    b()\n  c()\n', 'if a:\n  b()\n  c()', 'z')).toEqual({ error: expect.stringContaining('not found') as string })
  expect(replacePassage('first line\nother\n', 'first line\nmissing', 'z')).toEqual({ error: expect.stringContaining('from line 1') as string }); expect(replacePassage('a', ' ', 'z')).toEqual({ error: 'The passage was not found.' })
})
