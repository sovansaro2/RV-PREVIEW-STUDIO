import {test} from 'node:test';
import assert from 'node:assert/strict';
import {connectionMessage,connectionError} from '../src/connection.mjs';
test('busy states',()=>{assert.match(connectionMessage('checking'),/Checking/);assert.match(connectionMessage('opening'),/Opening/)});
test('no false page success',()=>{for(const s of ['reachable','unchecked','native'])assert.match(connectionMessage(s),/not verified/)});
test('retry guidance',()=>assert.match(connectionError('Local server is not reachable on port 5173.'),/Retry/));
test('other errors preserved',()=>assert.equal(connectionError(new Error('Invalid URL')),'Invalid URL'));
