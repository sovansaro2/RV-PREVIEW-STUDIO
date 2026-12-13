import test from 'node:test';
import assert from 'node:assert/strict';
import {projectName} from '../src/project.mjs';
test('Windows project path',()=>assert.equal(projectName('C:\\Users\\Project\\My App'),'My App'));
test('macOS project path',()=>assert.equal(projectName('/Users/me/Project/ភូមិធម៌/'),'ភូមិធម៌'));
test('root path',()=>assert.equal(projectName('/'),'/'));
