// 把可发布的 tarball 打进 docs/pkg/，由 GitHub Pages 直接提供。
//
// 市场索引默认走 git 安装，需要能访问 github.com。网络受限的用户可以改用
// 同一版本的 tgz 直链，所以每次发版都留一个包在 docs/pkg/ 里。
import { execFileSync } from 'node:child_process';
import { mkdir, readdir, rename, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const target = join(root, 'docs', 'pkg');
await mkdir(target, { recursive: true });
// 旧版本的包要留着：索引里保留了每个版本的下载链接，删掉就会变 404。

execFileSync('pnpm', ['pack', '--pack-destination', target], { cwd: root, stdio: 'inherit' });

// pnpm pack 按包名命名输出，这里按精确文件名找，避免误拿旧包改名覆盖新包。
const files = await readdir(target);
const wanted = `dsh-server-monitor-${manifest.version}.tgz`;
const produced = files.find((name) => name.endsWith('.tgz') && name !== wanted && name.includes(manifest.version))
  ?? files.find((name) => name.endsWith('.tgz'));
if (!produced) throw new Error('pnpm pack 没有产出 tarball');
if (produced !== wanted) await rename(join(target, produced), join(target, wanted));
console.log(`Wrote docs/pkg/${wanted}`);
console.log(`https://xdlg93.github.io/dsh-server-monitor/pkg/${wanted}`);
