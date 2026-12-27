// Runs the Khronos glTF validator over every model. Exits 1 on any error or warning.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import validator from 'gltf-validator';

const root = fileURLToPath(new URL('../../assets/models/', import.meta.url));
let bad = 0, count = 0;
for (const f of readdirSync(root, { recursive: true }).filter(f => f.endsWith('.glb'))) {
  const { issues } = await validator.validateBytes(new Uint8Array(readFileSync(join(root, f))));
  count++;
  if (issues.numErrors + issues.numWarnings) {
    bad++;
    console.log(f, issues.numErrors, 'errors', issues.numWarnings, 'warnings', issues.messages.slice(0, 4));
  }
}
console.log(`${count} models checked, ${bad} with problems`);
process.exit(bad ? 1 : 0);
