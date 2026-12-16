const assert=require('node:assert/strict'),{deletionSet}=require('../app/src/main/assets/milanote-core.js');
const nest=boardId=>({id:'card-'+boardId,kind:'nested',boardId}),board=(id,...children)=>({id,cards:children.map(nest)});
const boards=[board('original','theory','own-a'),board('copy','theory','own-b'),board('theory','deep'),board('deep'),board('own-a'),board('own-b')];
const ids=(roots,recursive=true)=>[...deletionSet(boards,roots,recursive)].sort();
assert.deepEqual(ids('copy'),['copy','own-b'],'a Board shared with the original survives, with its subtree');
assert.deepEqual(ids(['original','copy']),['copy','deep','original','own-a','own-b','theory'],'deleting every owner deletes the shared Board');
assert.deepEqual(ids('theory'),['deep','theory'],'a Board chosen directly is deleted even if referenced');
assert.deepEqual(ids('original',false),['original']);
console.log('shared nested delete: ok');
