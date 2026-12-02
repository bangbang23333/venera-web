import { hashPassword } from '../auth';

const password = process.argv[2];
if (!password) {
  console.error('用法: npm run hash-password -- "你的密码"');
  process.exit(1);
}
console.log(hashPassword(password));
