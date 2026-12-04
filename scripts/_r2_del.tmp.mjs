import 'dotenv/config';
import { getObject, deleteObject } from '../src/utils/r2Storage.js';
const key = 'zz-smoke-test/1c599c31-95ec-4930-8cc4-9d9be89a1dba-smoke-test-file.txt';
const o = await getObject(key); console.log('private GET', o.ContentType, o.ContentLength);
console.log('deleted', await deleteObject(key));
try { await getObject(key); console.log('STILL EXISTS'); } catch (e) { console.log('after delete:', e.name); }
