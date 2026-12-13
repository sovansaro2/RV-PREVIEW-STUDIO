import {test} from 'node:test';
import assert from 'node:assert/strict';
import {refreshSummary} from '../src/refresh.mjs';
test('no previews',()=>assert.equal(refreshSummary(false,0),'No open preview to refresh'));
test('native and web requests',()=>assert.match(refreshSummary(true,3),/web preview \+ 3 native/));
test('no false load success',()=>assert.match(refreshSummary(false,1),/page not verified/));
