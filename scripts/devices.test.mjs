import test from 'node:test';
import assert from 'node:assert/strict';
import {presets,viewport,fitScale} from '../src/devices.mjs';
test('all presets have positive integer CSS sizes and unique names',()=>{for(const list of Object.values(presets)){assert.equal(new Set(list.map(x=>x[0])).size,list.length);for(const [,w,h] of list) assert.ok(Number.isInteger(w)&&Number.isInteger(h)&&w>0&&h>0);}});
test('mobile and split use identical selected viewport',()=>{assert.deepEqual(viewport('Mobile',0),[393,852]);assert.deepEqual(viewport('Split',0),[393,852]);});
test('rotation swaps dimensions for each preset',()=>{for(const [mode,list] of Object.entries(presets))list.forEach(([,w,h],i)=>assert.deepEqual(viewport(mode,i,true),[h,w]));});
test('invalid index falls back within selected mode',()=>{assert.deepEqual(viewport('Tablet',99),[820,1180]);});
test('fit reserves frame space and never upscales',()=>{assert.equal(fitScale(1000,1000,393,852),1);assert.equal(fitScale(417,450,393,852),.5);});
test('zoom and tiny containers',()=>{assert.equal(fitScale(1000,1000,393,852,.75),.75);assert.equal(fitScale(10,10,393,852),0);});
