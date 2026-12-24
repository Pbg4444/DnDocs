import test from 'node:test';
import assert from 'node:assert/strict';
import { typeOf } from '../lib/images.js';

const type = (text) => typeOf(Buffer.from(text));
const NS = 'xmlns="http://www.w3.org/2000/svg"';

test('SVG files are recognised, whatever comes before the picture', () => {
  for (const text of [
    `<svg ${NS}/>`,
    `\uFEFF\n<svg\n${NS}></svg>`,
    `<?xml version="1.0"?>\n<!-- made by <svg> > --> <!-- twice --><svg ${NS}></svg>`,
    `<?xml version="1.0"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/x.dtd"><svg ${NS}/>`,
    `<!DOCTYPE svg [ <!ENTITY ns "http://www.w3.org/2000/svg"> ]>\n<svg xmlns="&ns;"/>`,
    `<svg:svg xmlns:svg="http://www.w3.org/2000/svg"/>`,
  ])
    assert.equal(type(text), 'svg', text);
});

test('other text is not an SVG', () => {
  for (const text of [
    '',
    '<svg/>', // browsers do not draw it without the namespace
    `<html><svg ${NS}/></html>`,
    `<!doctype html><svg ${NS}/>`,
    `<!-- <svg ${NS}/> -->`,
    `<!-- <svg ${NS}/>`,
    `text <svg ${NS}/>`,
    `<svgx ${NS}/>`,
  ])
    assert.equal(type(text), null, text);
});

test('files made to take long are not slow to check', () => {
  const start = Date.now();
  for (const part of ['<!---->', '<!--', '<?', '<!DOCTYPE[', ' ', '<!DOCTYPE a [] '])
    assert.equal(type(part.repeat(1e6 / part.length)), null);
  assert.ok(Date.now() - start < 2000, `${Date.now() - start} ms`);
});
