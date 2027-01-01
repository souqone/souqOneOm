import * as fs from 'fs';
import * as path from 'path';
import { buildOptionsContract } from '../src/common/options/options-contract.builder';

function main(): void {
  const contract = buildOptionsContract();
  const outputPath = path.resolve(
    __dirname,
    '../src/common/options/options-contract.json',
  );
  const content = `${JSON.stringify(contract, null, 2)}\n`;
  fs.writeFileSync(outputPath, content, 'utf8');
}

main();
