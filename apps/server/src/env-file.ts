import fs from 'node:fs';
import path from 'node:path';

/**
 * 极简 .env 加载器（发布包用）：
 * - 查找顺序：VW_ENV_FILE → <release>/.env（server/dist 上两级）→ <cwd>/.env
 * - 不覆盖已存在的环境变量（命令行/系统环境优先）
 * - 支持 `KEY=VALUE`、`#` 注释、值两侧引号、`\n` 转义
 */
export function loadEnvFile(explicitPath?: string): string | null {
  const candidates = [
    explicitPath,
    process.env.VW_ENV_FILE,
    path.resolve(__dirname, '..', '..', '.env'),
    path.resolve(process.cwd(), '.env'),
  ].filter(Boolean) as string[];

  for (const file of candidates) {
    try {
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
      const content = fs.readFileSync(file, 'utf8');
      for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const eq = line.indexOf('=');
        if (eq <= 0) continue;
        const key = line.slice(0, eq).trim();
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
        let value = line.slice(eq + 1).trim();
        if (
          (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
          (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
        ) {
          value = value.slice(1, -1);
        }
        value = value.replace(/\\n/g, '\n');
        if (process.env[key] === undefined) process.env[key] = value;
      }
      return file;
    } catch {
      /* 继续尝试下一个 */
    }
  }
  return null;
}
