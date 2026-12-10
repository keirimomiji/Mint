import { bundledCore } from './installation.js';
import { writeJson } from './files.js';
import { checkCore } from './releases.js';

const core = await bundledCore();
const document = { schema: 1, ...core };
checkCore(document, core.version);
const output = process.argv[2];
if (output) await writeJson(output, document);
else process.stdout.write(`${JSON.stringify(document)}\n`);
