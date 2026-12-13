import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeUrl} from '../src/url.mjs';
test('local shorthand',()=>{assert.equal(normalizeUrl(' localhost:5173 '),'http://localhost:5173/');assert.equal(normalizeUrl('127.0.0.1:1420'),'http://127.0.0.1:1420/');assert.equal(normalizeUrl('[::1]:8080'),'http://[::1]:8080/');});
test('external and explicit schemes',()=>{assert.equal(normalizeUrl('example.com'),'https://example.com/');assert.equal(normalizeUrl('http://example.com'),'http://example.com/');});
test('reject invalid or unsafe input',()=>{for(const s of ['', 'file:///tmp/a','javascript:alert(1)','https://u:p@example.com','ftp://example.com'])assert.throws(()=>normalizeUrl(s));});
test('malformed URL has actionable message',()=>{for(const s of ['http://','http://localhost:99999','http://[::1','https://exa mple.com'])assert.throws(()=>normalizeUrl(s),/Enter a valid HTTP or HTTPS URL/);});
test('corrected URL can be normalized after failure',()=>{assert.throws(()=>normalizeUrl('http://localhost:99999'));assert.equal(normalizeUrl('localhost:5173'),'http://localhost:5173/');});
