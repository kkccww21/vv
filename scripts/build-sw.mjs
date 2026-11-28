import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const templatePath = join(projectRoot, 'scripts', 'sw-template.js');
const outputPath = join(projectRoot, 'public', 'sw.js');

// 每次构建都会生成不同的版本号，sw.js 内容随之变化，浏览器据此触发 SW 更新
const buildVersion = `${Date.now().toString(36)}-${process.env.CF_PAGES_COMMIT_SHA?.slice(0, 7) ?? 'local'}`;
const placeholder = '__KVIDEO_BUILD_VERSION__';
const template = readFileSync(templatePath, 'utf-8');

if (!template.includes(placeholder)) {
  throw new Error(`[sw] ${templatePath} 缺少 ${placeholder} 占位符`);
}

writeFileSync(outputPath, template.replaceAll(placeholder, buildVersion));
console.log(`[sw] generated public/sw.js (version: ${buildVersion})`);
