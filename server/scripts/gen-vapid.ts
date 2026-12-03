// VAPID 鍵を生成して、.env に貼る形で表示する。
// 秘密鍵はリポジトリにコミットしないこと（server/.env は .gitignore 済み）
import { generateVAPIDKeys } from 'web-push';

const { publicKey, privateKey } = generateVAPIDKeys();
console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${privateKey}`);
