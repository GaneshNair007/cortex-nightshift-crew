// Verify packaged receipts in a temporary directory; never extract into historical runs/.
import { mkdtempSync, copyFileSync, rmSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { inflateRawSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
export function hashes(root) {
 const result={};
 function walk(dir) { for(const name of readdirSync(dir)) {const path=join(dir,name);if(statSync(path).isDirectory())walk(path);else result[path.slice(root.length+1).replaceAll('\\','/')]=createHash('sha256').update(readFileSync(path)).digest('hex');} }
 walk(root);return result;
}
// Minimal bounded ZIP reader for the repository's verification bundle (stored/deflate only).
export function unpack(bytes, destination) {
 let end=bytes.length-22;
 while(end>=Math.max(0,bytes.length-65557) && bytes.readUInt32LE(end)!==0x06054b50)end--;
 if(end<0 || bytes.readUInt32LE(end)!==0x06054b50)throw Error('Missing ZIP directory');
 const count=bytes.readUInt16LE(end+10);let offset=bytes.readUInt32LE(end+16),total=0;
 if(count>2000)throw Error('Too many receipt entries');
 for(let i=0;i<count;i++) {
  if(bytes.readUInt32LE(offset)!==0x02014b50)throw Error('Invalid ZIP directory');
  const flags=bytes.readUInt16LE(offset+8),method=bytes.readUInt16LE(offset+10),size=bytes.readUInt32LE(offset+20),expanded=bytes.readUInt32LE(offset+24),len=bytes.readUInt16LE(offset+28),extra=bytes.readUInt16LE(offset+30),comment=bytes.readUInt16LE(offset+32),local=bytes.readUInt32LE(offset+42);
  const name=bytes.subarray(offset+46,offset+46+len).toString('utf8');offset+=46+len+extra+comment;
  if(flags&1 || !/^(slot-\d+\/)?[\w.-]+\/?$/.test(name) || name.includes('..') || ![0,8].includes(method) || expanded>10000000 || (total+=expanded)>100000000)throw Error('Unsafe receipt ZIP entry');
  if(bytes.readUInt32LE(local)!==0x04034b50)throw Error('Invalid ZIP local entry');
  const start=local+30+bytes.readUInt16LE(local+26)+bytes.readUInt16LE(local+28);
  const compressed=bytes.subarray(start,start+size),data=method===0?compressed:inflateRawSync(compressed,{maxOutputLength:10000000});
  if(data.length!==expanded)throw Error('Receipt ZIP size mismatch');
  const target=join(destination,name);if(name.endsWith('/'))mkdirSync(target,{recursive:true});else {mkdirSync(resolve(target,'..'),{recursive:true});writeFileSync(target,data,{flag:'wx'});}
 }
}
export function verifyArchive(source='runs/omega-shift-2') {
 source=resolve(source);const before=hashes(source),work=mkdtempSync(join(tmpdir(),'cortex-receipts-')),temp=join(work,'runs','archive');
 mkdirSync(temp,{recursive:true});
 try {
  copyFileSync(join(source,'shift.jsonl'),join(temp,'shift.jsonl'));copyFileSync(join(source,'MORNING_REPORT.md'),join(temp,'MORNING_REPORT.md'));
  unpack(readFileSync(join(source,'receipts.zip')),temp);
  const result=spawnSync(process.execPath,[resolve('verify-shift.mjs'),'runs/archive','--require-live'],{cwd:work,stdio:'inherit',shell:false});
  if(result.error || result.status!==0)throw Error('Strict packaged receipt verification failed');
  if(JSON.stringify(hashes(source))!==JSON.stringify(before))throw Error('Historical evidence changed');
  console.log('Packaged receipts verified in temporary storage; historical files unchanged.');
 } finally {rmSync(work,{recursive:true,force:true});}
}
if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url)verifyArchive(process.argv[2]);
